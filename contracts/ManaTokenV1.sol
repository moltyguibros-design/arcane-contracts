// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/token/ERC1155/ERC1155.sol";
import "@openzeppelin/contracts/access/AccessControl.sol";
import "@openzeppelin/contracts/utils/Pausable.sol";

/**
 * @title ManaTokenV1
 * @author Arcane Rapture Team
 * @notice ERC-1155 token representing harvestable mana with rich metadata encoding
 * @dev Implements V1 token ID layout with expiration mechanics
 * 
 * =============================================================================
 * TOKEN ID LAYOUT (V1) - 256 bits total
 * =============================================================================
 * 
 * | Field    | Bits      | Size   | Description                              |
 * |----------|-----------|--------|------------------------------------------|
 * | color    | [0..7]    | 8 bit  | Mana type (fire=1, water=2, etc.)        |
 * | tier     | [8..11]   | 4 bit  | Rarity tier (0=common, 4=legendary)      |
 * | subtype  | [12..15]  | 4 bit  | Source type (reserved, always 0 in V1)   |
 * | biome    | [16..31]  | 16 bit | Harvest location/zone ID                 |
 * | expiry   | [32..63]  | 32 bit | Expiration timestamp (Unix seconds)      |
 * | flags    | [64..71]  | 8 bit  | Bitflags (expiring, soulbound, boosted)  |
 * | reserved | [72..247] | 176 bit| Reserved for future use                  |
 * | version  | [248..255]| 8 bit  | Layout version (always 1 for V1)         |
 * 
 * =============================================================================
 * CONSTRAINTS
 * =============================================================================
 * 
 * - Expiry field uses uint32 Unix timestamp, valid until year 2106
 * - Maximum expiry duration: 10 years (prevents overflow)
 * - Subtype is reserved and always 0 in V1 (for future expansion)
 * - Requires OpenZeppelin Contracts v5.0.0+
 * 
 * =============================================================================
 * FLAG DEFINITIONS
 * =============================================================================
 * 
 * | Bit | Name       | Description                                |
 * |-----|------------|--------------------------------------------|
 * | 0   | EXPIRING   | Token has expiration (standard mana)       |
 * | 1   | SOULBOUND  | Cannot be transferred (event rewards)      |
 * | 2   | BOOSTED    | Double power during events                 |
 * | 3-7 | RESERVED   | Reserved for future use                    |
 * 
 * =============================================================================
 * VERSION ENFORCEMENT POLICY
 * =============================================================================
 * 
 * - View functions: LENIENT (skip/ignore non-V1 tokens, never revert)
 * - State-changing functions: STRICT (revert on non-V1 tokens)
 * 
 * This allows clients to safely query mixed token sets while ensuring
 * only valid V1 tokens can be consumed or modified.
 * 
 * =============================================================================
 */
contract ManaTokenV1 is ERC1155, AccessControl, Pausable {
    
    // =========================================================================
    // CONSTANTS - ROLES
    // =========================================================================
    
    bytes32 public constant MINTER_ROLE = keccak256("MINTER_ROLE");
    bytes32 public constant GAME_MASTER_ROLE = keccak256("GAME_MASTER_ROLE");
    
    // =========================================================================
    // CONSTANTS - MANA TYPES (color field)
    // =========================================================================
    
    uint8 public constant MANA_RED = 1;
    uint8 public constant MANA_BLUE = 2;
    uint8 public constant MANA_GREEN = 3;
    uint8 public constant MANA_GRAY = 4;
    uint8 public constant MANA_WHITE = 5;
    uint8 public constant MANA_BLACK = 6;
    uint8 public constant MANA_PURPLE = 7;
    uint8 public constant MANA_ARCANE = 8;

    uint8 public constant MAX_MANA_TYPE = 8;

    // =========================================================================
    // CONSTANTS - TIER LEVELS
    // =========================================================================
    
    uint8 public constant TIER_COMMON = 0;
    uint8 public constant TIER_UNCOMMON = 1;
    uint8 public constant TIER_RARE = 2;
    uint8 public constant TIER_EPIC = 3;
    uint8 public constant TIER_LEGENDARY = 4;
    
    // =========================================================================
    // CONSTANTS - SUBTYPES
    // Reserved for future use. V1 always uses SUBTYPE_WILD (0).
    // Future versions may allow: refined, crystallized, corrupted mana.
    // =========================================================================
    
    uint8 private constant SUBTYPE_WILD = 0;
    // uint8 private constant SUBTYPE_REFINED = 1;      // Reserved
    // uint8 private constant SUBTYPE_CRYSTALLIZED = 2; // Reserved
    // uint8 private constant SUBTYPE_CORRUPTED = 3;    // Reserved
    
    // =========================================================================
    // CONSTANTS - FLAGS
    // =========================================================================
    
    uint8 public constant FLAG_EXPIRING = 1 << 0;   // 0x01
    uint8 public constant FLAG_SOULBOUND = 1 << 1;  // 0x02
    uint8 public constant FLAG_BOOSTED = 1 << 2;    // 0x04
    
    // =========================================================================
    // CONSTANTS - BIT LAYOUT (V1)
    // =========================================================================
    
    uint256 private constant SHIFT_COLOR = 0;
    uint256 private constant SHIFT_TIER = 8;
    uint256 private constant SHIFT_SUBTYPE = 12;
    uint256 private constant SHIFT_BIOME = 16;
    uint256 private constant SHIFT_EXPIRY = 32;
    uint256 private constant SHIFT_FLAGS = 64;
    uint256 private constant SHIFT_VERSION = 248;
    
    uint256 private constant MASK_U4 = 0x0F;
    uint256 private constant MASK_U8 = 0xFF;
    uint256 private constant MASK_U16 = 0xFFFF;
    uint256 private constant MASK_U32 = 0xFFFFFFFF;
    
    uint8 public constant TOKEN_VERSION_V1 = 1;
    
    // =========================================================================
    // CONSTANTS - EXPIRATION
    // Note: "0 means default" bypasses the max cap by design.
    // Default (7 days) is well under MAX_EXPIRY_DURATION.
    // =========================================================================
    
    uint32 public constant DEFAULT_EXPIRY_DURATION = 7 days;
    uint32 public constant MAX_EXPIRY_DURATION = 365 days * 10; // 10 years
    
    // =========================================================================
    // STATE VARIABLES
    // =========================================================================
    
    mapping(uint8 => uint32) public manaExpiryDuration;
    mapping(uint8 => uint256) public totalMintedByType;
    mapping(uint16 => uint256) public totalMintedByBiome;
    
    // =========================================================================
    // EVENTS
    // =========================================================================
    
    event ManaHarvested(
        address indexed player,
        uint256 indexed tokenId,
        uint256 amount,
        bytes32 locationProof
    );
    
    event ManaHarvestedBatch(
        address indexed player,
        uint256[] tokenIds,
        uint256[] amounts,
        bytes32 locationProof
    );
    
    event SpecialManaMinted(
        address indexed player,
        uint256 indexed tokenId,
        uint256 amount,
        uint8 flags
    );
    
    event ManaExpired(
        address indexed owner,
        uint256 indexed tokenId,
        uint256 amount
    );
    
    event ManaConsumed(
        address indexed player,
        uint256 indexed tokenId,
        uint256 amount,
        string reason
    );
    
    event ManaConsumedBatch(
        address indexed player,
        uint256[] tokenIds,
        uint256[] amounts,
        string reason
    );
    
    event ExpiryDurationChanged(
        uint8 indexed manaType,
        uint32 oldDuration,
        uint32 newDuration
    );

    // =========================================================================
    // ERRORS
    // =========================================================================
    
    error InvalidManaType(uint8 provided, uint8 maxAllowed);
    error InvalidTier(uint8 provided, uint8 maxAllowed);
    error InvalidTokenVersion(uint8 provided, uint8 expected);
    error AmountMustBePositive();
    error AmountZeroAtIndex(uint256 index);
    error ManaExpiredCannotConsume(uint256 tokenId, uint32 expiredAt);
    error SoulboundCannotTransfer(uint256 tokenId);
    error ExpiryDurationTooLarge(uint32 provided, uint32 maxAllowed);
    error ExpiryOverflow();
    
    error ArrayLengthMismatch3(
        uint256 manaTypesLen,
        uint256 tiersLen,
        uint256 amountsLen
    );
    
    error ArrayLengthMismatch2(
        uint256 idsLen,
        uint256 amountsLen
    );
    
    // =========================================================================
    // CONSTRUCTOR
    // =========================================================================
    
    constructor(string memory uri_, address admin) ERC1155(uri_) {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(MINTER_ROLE, admin);
        _grantRole(GAME_MASTER_ROLE, admin);
    }

    // =========================================================================
    // EXTERNAL FUNCTIONS - MINTING
    // =========================================================================
    
    /**
     * @notice Mints mana to a player after location verification
     * @param player Address receiving the mana
     * @param manaType Type of mana (1-5)
     * @param tier Rarity tier (0-4)
     * @param biomeId Location/zone ID where harvested
     * @param amount Quantity to mint (must be > 0)
     * @param locationProof Hash of ZK location proof
     * @return tokenId The encoded V1 token ID
     */
    function harvestMana(
        address player,
        uint8 manaType,
        uint8 tier,
        uint16 biomeId,
        uint256 amount,
        bytes32 locationProof
    ) external onlyRole(MINTER_ROLE) whenNotPaused returns (uint256 tokenId) {
        _validateManaType(manaType);
        _validateTier(tier);
        if (amount == 0) revert AmountMustBePositive();
        
        uint32 expiresAt = _computeExpiry(manaType);
        
        tokenId = _encodeTokenIdV1(
            manaType,
            tier,
            SUBTYPE_WILD,
            biomeId,
            expiresAt,
            FLAG_EXPIRING
        );
        
        _mint(player, tokenId, amount, "");
        _updateAnalytics(manaType, biomeId, amount);
        
        emit ManaHarvested(player, tokenId, amount, locationProof);
    }
    
    /**
     * @notice Simplified harvest with default tier (common)
     */
    function harvestManaSimple(
        address player,
        uint8 manaType,
        uint16 biomeId,
        uint256 amount,
        bytes32 locationProof
    ) external onlyRole(MINTER_ROLE) whenNotPaused returns (uint256 tokenId) {
        _validateManaType(manaType);
        if (amount == 0) revert AmountMustBePositive();
        
        uint32 expiresAt = _computeExpiry(manaType);
        
        tokenId = _encodeTokenIdV1(
            manaType,
            TIER_COMMON,
            SUBTYPE_WILD,
            biomeId,
            expiresAt,
            FLAG_EXPIRING
        );
        
        _mint(player, tokenId, amount, "");
        _updateAnalytics(manaType, biomeId, amount);
        
        emit ManaHarvested(player, tokenId, amount, locationProof);
    }
    
    /**
     * @notice Batch harvest multiple mana types at once
     * @dev Uses single base timestamp for consistent expiry grouping
     */
    function harvestManaBatch(
        address player,
        uint8[] calldata manaTypes,
        uint8[] calldata tiers,
        uint16 biomeId,
        uint256[] calldata amounts,
        bytes32 locationProof
    ) external onlyRole(MINTER_ROLE) whenNotPaused returns (uint256[] memory tokenIds) {
        uint256 len = manaTypes.length;
        
        if (len != tiers.length || len != amounts.length) {
            revert ArrayLengthMismatch3(len, tiers.length, amounts.length);
        }
        
        tokenIds = new uint256[](len);
        uint256 totalForBiome = 0;
        
        uint32 baseTimestamp = uint32(block.timestamp);
        
        for (uint256 i = 0; i < len; i++) {
            _validateManaType(manaTypes[i]);
            _validateTier(tiers[i]);
            
            // Reject zero amounts in batch
            if (amounts[i] == 0) revert AmountZeroAtIndex(i);
            
            uint32 duration = _getExpiryDuration(manaTypes[i]);
            uint32 expiresAt = _safeAddExpiry(baseTimestamp, duration);
            
            tokenIds[i] = _encodeTokenIdV1(
                manaTypes[i],
                tiers[i],
                SUBTYPE_WILD,
                biomeId,
                expiresAt,
                FLAG_EXPIRING
            );
            
            totalMintedByType[manaTypes[i]] += amounts[i];
            totalForBiome += amounts[i];
        }
        
        totalMintedByBiome[biomeId] += totalForBiome;
        
        _mintBatch(player, tokenIds, amounts, "");
        
        emit ManaHarvestedBatch(player, tokenIds, amounts, locationProof);
    }
    
    /**
     * @notice Mint special soulbound mana (event rewards, non-transferable)
     * @dev Now includes whenNotPaused for emergency brake coverage
     */
    function mintSoulboundMana(
        address player,
        uint8 manaType,
        uint8 tier,
        uint16 biomeId,
        uint256 amount,
        bool hasExpiry
    ) external onlyRole(GAME_MASTER_ROLE) whenNotPaused returns (uint256 tokenId) {
        _validateManaType(manaType);
        _validateTier(tier);
        if (amount == 0) revert AmountMustBePositive();
        
        uint32 expiresAt;
        uint8 flags = FLAG_SOULBOUND;
        
        if (hasExpiry) {
            expiresAt = _computeExpiry(manaType);
            flags |= FLAG_EXPIRING;
        } else {
            expiresAt = type(uint32).max;
        }
        
        tokenId = _encodeTokenIdV1(
            manaType,
            tier,
            SUBTYPE_WILD,
            biomeId,
            expiresAt,
            flags
        );
        
        _mint(player, tokenId, amount, "");
        _updateAnalytics(manaType, biomeId, amount);
        
        emit SpecialManaMinted(player, tokenId, amount, flags);
    }

    // =========================================================================
    // EXTERNAL FUNCTIONS - BURNING & CONSUMPTION
    // =========================================================================
    
    /**
     * @notice Burns mana when used for spell casting
     * @dev STRICT: reverts on non-V1 tokens. Includes whenNotPaused.
     */
    function consumeMana(
        address player,
        uint256 tokenId,
        uint256 amount,
        string calldata reason
    ) external onlyRole(GAME_MASTER_ROLE) whenNotPaused {
        _validateTokenVersion(tokenId);
        _validateNotExpired(tokenId);
        
        _burn(player, tokenId, amount);
        
        emit ManaConsumed(player, tokenId, amount, reason);
    }
    
    /**
     * @notice Batch consume multiple mana tokens at once
     * @dev STRICT: reverts on non-V1 tokens. Includes whenNotPaused.
     */
    function consumeManaBatch(
        address player,
        uint256[] calldata tokenIds,
        uint256[] calldata amounts,
        string calldata reason
    ) external onlyRole(GAME_MASTER_ROLE) whenNotPaused {
        if (tokenIds.length != amounts.length) {
            revert ArrayLengthMismatch2(tokenIds.length, amounts.length);
        }
        
        for (uint256 i = 0; i < tokenIds.length; i++) {
            _validateTokenVersion(tokenIds[i]);
            _validateNotExpired(tokenIds[i]);
        }
        
        _burnBatch(player, tokenIds, amounts);
        
        emit ManaConsumedBatch(player, tokenIds, amounts, reason);
    }
    
    /**
     * @notice Allows anyone to clean up expired mana from a wallet
     * @dev LENIENT: silently skips non-V1 tokens (public cleanup function)
     */
    function cleanupExpiredMana(
        address owner,
        uint256[] calldata tokenIds
    ) external {
        for (uint256 i = 0; i < tokenIds.length; i++) {
            // Lenient: skip non-V1 tokens silently
            if (!_isValidV1Token(tokenIds[i])) {
                continue;
            }
            
            if (_isExpiredUnchecked(tokenIds[i])) {
                uint256 balance = balanceOf(owner, tokenIds[i]);
                if (balance > 0) {
                    _burn(owner, tokenIds[i], balance);
                    emit ManaExpired(owner, tokenIds[i], balance);
                }
            }
        }
    }

    // =========================================================================
    // VIEW FUNCTIONS - TOKEN ID DECODING (LENIENT)
    // These functions skip/ignore non-V1 tokens, never revert on version.
    // =========================================================================
    
    /**
     * @notice Extracts the mana type (color) from a token ID
     * @dev Bit-level extraction, assumes valid V1 layout
     */
    function getColor(uint256 tokenId) public pure returns (uint8) {
        return uint8((tokenId >> SHIFT_COLOR) & MASK_U8);
    }
    
    /// @notice Alias for getColor
    function getManaType(uint256 tokenId) public pure returns (uint8) {
        return getColor(tokenId);
    }
    
    function getTier(uint256 tokenId) public pure returns (uint8) {
        return uint8((tokenId >> SHIFT_TIER) & MASK_U4);
    }
    
    function getSubtype(uint256 tokenId) public pure returns (uint8) {
        return uint8((tokenId >> SHIFT_SUBTYPE) & MASK_U4);
    }
    
    function getBiome(uint256 tokenId) public pure returns (uint16) {
        return uint16((tokenId >> SHIFT_BIOME) & MASK_U16);
    }
    
    function getExpiration(uint256 tokenId) public pure returns (uint32) {
        return uint32((tokenId >> SHIFT_EXPIRY) & MASK_U32);
    }
    
    function getFlags(uint256 tokenId) public pure returns (uint8) {
        return uint8((tokenId >> SHIFT_FLAGS) & MASK_U8);
    }
    
    function hasFlag(uint256 tokenId, uint8 flag) public pure returns (bool) {
        return (getFlags(tokenId) & flag) != 0;
    }
    
    function getVersion(uint256 tokenId) public pure returns (uint8) {
        return uint8(tokenId >> SHIFT_VERSION);
    }
    
    /**
     * @notice Decodes all fields from a token ID
     * @dev LENIENT: returns (false, ...) for non-V1 tokens instead of reverting
     * @return valid True if token is V1, false otherwise
     */
    function tryDecodeTokenId(uint256 tokenId) public pure returns (
        bool valid,
        uint8 color,
        uint8 tier,
        uint8 subtype,
        uint16 biome,
        uint32 expiration,
        uint8 flags,
        uint8 version
    ) {
        version = getVersion(tokenId);
        valid = (version == TOKEN_VERSION_V1);
        
        if (valid) {
            color = getColor(tokenId);
            tier = getTier(tokenId);
            subtype = getSubtype(tokenId);
            biome = getBiome(tokenId);
            expiration = getExpiration(tokenId);
            flags = getFlags(tokenId);
        }
    }
    
    /**
     * @notice Decodes all fields from a token ID (strict version)
     * @dev STRICT: reverts on non-V1 tokens
     */
    function decodeTokenIdStrict(uint256 tokenId) public pure returns (
        uint8 color,
        uint8 tier,
        uint8 subtype,
        uint16 biome,
        uint32 expiration,
        uint8 flags,
        uint8 version
    ) {
        version = getVersion(tokenId);
        if (version != TOKEN_VERSION_V1) {
            revert InvalidTokenVersion(version, TOKEN_VERSION_V1);
        }
        
        color = getColor(tokenId);
        tier = getTier(tokenId);
        subtype = getSubtype(tokenId);
        biome = getBiome(tokenId);
        expiration = getExpiration(tokenId);
        flags = getFlags(tokenId);
    }

    // =========================================================================
    // VIEW FUNCTIONS - EXPIRATION (LENIENT)
    // =========================================================================
    
    /**
     * @notice Checks if a token is expired
     * @dev LENIENT: returns false for non-V1 tokens (safe default)
     */
    function isExpired(uint256 tokenId) public view returns (bool) {
        if (!_isValidV1Token(tokenId)) {
            return false;
        }
        return _isExpiredUnchecked(tokenId);
    }
    
    /**
     * @notice Returns seconds until expiration
     * @dev LENIENT: returns max uint256 for non-V1 tokens
     */
    function timeUntilExpiry(uint256 tokenId) public view returns (uint256) {
        if (!_isValidV1Token(tokenId)) {
            return type(uint256).max;
        }
        
        if (!hasFlag(tokenId, FLAG_EXPIRING)) {
            return type(uint256).max;
        }
        
        uint32 expiresAt = getExpiration(tokenId);
        if (block.timestamp >= expiresAt) {
            return 0;
        }
        return expiresAt - block.timestamp;
    }
    
    /**
     * @notice Checks if a token is soulbound
     * @dev LENIENT: returns false for non-V1 tokens
     */
    function isSoulbound(uint256 tokenId) public pure returns (bool) {
        if (getVersion(tokenId) != TOKEN_VERSION_V1) {
            return false;
        }
        return hasFlag(tokenId, FLAG_SOULBOUND);
    }
    
    /**
     * @notice Returns the effective (non-expired) balance of a mana type
     * @dev LENIENT: only counts valid V1 tokens, skips others
     */
    function effectiveBalance(
        address owner,
        uint8 manaType,
        uint256[] calldata tokenIds
    ) external view returns (uint256) {
        uint256 total = 0;
        for (uint256 i = 0; i < tokenIds.length; i++) {
            if (!_isValidV1Token(tokenIds[i])) {
                continue;
            }
            if (getColor(tokenIds[i]) == manaType && !_isExpiredUnchecked(tokenIds[i])) {
                total += balanceOf(owner, tokenIds[i]);
            }
        }
        return total;
    }

    // =========================================================================
    // ADMIN FUNCTIONS
    // =========================================================================
    
    /**
     * @notice Updates the expiry duration for a mana type
     * @param manaType The mana type to configure (1-5)
     * @param duration New expiry duration in seconds (0 = use default)
     */
    function setExpiryDuration(
        uint8 manaType,
        uint32 duration
    ) external onlyRole(GAME_MASTER_ROLE) {
        _validateManaType(manaType);
        
        if (duration != 0 && duration > MAX_EXPIRY_DURATION) {
            revert ExpiryDurationTooLarge(duration, MAX_EXPIRY_DURATION);
        }
        
        uint32 oldDuration = manaExpiryDuration[manaType];
        manaExpiryDuration[manaType] = duration;
        
        emit ExpiryDurationChanged(manaType, oldDuration, duration);
    }
    
    function setURI(string memory newUri) external onlyRole(DEFAULT_ADMIN_ROLE) {
        _setURI(newUri);
    }
    
    function pause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _pause();
    }
    
    function unpause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _unpause();
    }

    // =========================================================================
    // INTERNAL FUNCTIONS - VALIDATION
    // =========================================================================
    
    function _validateManaType(uint8 manaType) internal pure {
        if (manaType < 1 || manaType > 8) {
            revert InvalidManaType(manaType, 5);
        }
    }
    
    function _validateTier(uint8 tier) internal pure {
        if (tier > 4) {
            revert InvalidTier(tier, 4);
        }
    }
    
    /// @notice STRICT validation - reverts on non-V1
    function _validateTokenVersion(uint256 tokenId) internal pure {
        uint8 version = getVersion(tokenId);
        if (version != TOKEN_VERSION_V1) {
            revert InvalidTokenVersion(version, TOKEN_VERSION_V1);
        }
    }
    
    function _validateNotExpired(uint256 tokenId) internal view {
        if (hasFlag(tokenId, FLAG_EXPIRING)) {
            uint32 expiresAt = getExpiration(tokenId);
            if (block.timestamp > expiresAt) {
                revert ManaExpiredCannotConsume(tokenId, expiresAt);
            }
        }
    }
    
    /// @notice LENIENT check - returns bool, no revert
    function _isValidV1Token(uint256 tokenId) internal pure returns (bool) {
        return getVersion(tokenId) == TOKEN_VERSION_V1;
    }
    
    /// @notice Assumes valid V1 token - use only after _isValidV1Token check
    function _isExpiredUnchecked(uint256 tokenId) internal view returns (bool) {
        if (!hasFlag(tokenId, FLAG_EXPIRING)) {
            return false;
        }
        return block.timestamp > getExpiration(tokenId);
    }

    // =========================================================================
    // INTERNAL FUNCTIONS - EXPIRY CALCULATION
    // =========================================================================
    
    function _computeExpiry(uint8 manaType) internal view returns (uint32) {
        uint32 baseTimestamp = uint32(block.timestamp);
        uint32 duration = _getExpiryDuration(manaType);
        return _safeAddExpiry(baseTimestamp, duration);
    }
    
    function _safeAddExpiry(uint32 base, uint32 duration) internal pure returns (uint32) {
        if (base > type(uint32).max - duration) {
            revert ExpiryOverflow();
        }
        return base + duration;
    }
    
    function _getExpiryDuration(uint8 manaType) internal view returns (uint32) {
        uint32 custom = manaExpiryDuration[manaType];
        return custom > 0 ? custom : DEFAULT_EXPIRY_DURATION;
    }

    // =========================================================================
    // INTERNAL FUNCTIONS - ANALYTICS
    // =========================================================================
    
    function _updateAnalytics(uint8 manaType, uint16 biomeId, uint256 amount) internal {
        totalMintedByType[manaType] += amount;
        totalMintedByBiome[biomeId] += amount;
    }

    // =========================================================================
    // INTERNAL FUNCTIONS - ENCODING
    // =========================================================================
    
    function _encodeTokenIdV1(
        uint8 color,
        uint8 tier,
        uint8 subtype,
        uint16 biome,
        uint32 expiry,
        uint8 flags
    ) internal pure returns (uint256 id) {
        id = (uint256(color) << SHIFT_COLOR)
            | (uint256(tier) << SHIFT_TIER)
            | (uint256(subtype) << SHIFT_SUBTYPE)
            | (uint256(biome) << SHIFT_BIOME)
            | (uint256(expiry) << SHIFT_EXPIRY)
            | (uint256(flags) << SHIFT_FLAGS)
            | (uint256(TOKEN_VERSION_V1) << SHIFT_VERSION);
    }

    // =========================================================================
    // OVERRIDES - TRANSFER RESTRICTIONS (OpenZeppelin v5+)
    // =========================================================================
    
    /**
     * @notice Hook called before any token transfer
     * @dev Blocks transfers of soulbound tokens.
     *      Soulbound enforcement is version-independent because flag bit
     *      positions are stable across layout versions.
     *      Requires OZ v5+.
     */
    function _update(
        address from,
        address to,
        uint256[] memory ids,
        uint256[] memory values
    ) internal virtual override {
        // Allow minting (from == 0) and burning (to == 0)
        if (from != address(0) && to != address(0)) {
            for (uint256 i = 0; i < ids.length; i++) {
                // Enforce soulbound regardless of version (flag position is stable)
                if (hasFlag(ids[i], FLAG_SOULBOUND)) {
                    revert SoulboundCannotTransfer(ids[i]);
                }
            }
        }
        
        super._update(from, to, ids, values);
    }

    // =========================================================================
    // OVERRIDES - INTERFACE SUPPORT
    // =========================================================================
    
    function supportsInterface(bytes4 interfaceId)
        public
        view
        override(ERC1155, AccessControl)
        returns (bool)
    {
        return super.supportsInterface(interfaceId);
    }
}