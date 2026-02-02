// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/token/ERC1155/ERC1155.sol";
import "@openzeppelin/contracts/access/Ownable.sol";

/**
 * @title ManaToken
 * @notice Simple ERC-1155 mana token for Arcane Rapture
 * @dev Token IDs: 1=Fire, 2=Water, 3=Earth, 4=Air, 5=Arcane
 */
contract ManaToken is ERC1155, Ownable {
    // Mana type constants
    uint256 public constant FIRE = 1;
    uint256 public constant WATER = 2;
    uint256 public constant EARTH = 3;
    uint256 public constant AIR = 4;
    uint256 public constant ARCANE = 5;
    uint256 public constant SHADOW = 6;

    // Track total minted per type
    mapping(uint256 => uint256) public totalMinted;

    // Events for game server to index
    event ManaHarvested(
        address indexed player,
        uint256 indexed manaType,
        uint256 amount
    );

    /**
     * @notice Deploy the contract
     * @param uri_ Metadata URI (e.g., "https://api.game.com/mana/{id}.json")
     */
    constructor(string memory uri_) ERC1155(uri_) Ownable(msg.sender) {}

    /**
     * @notice Mint mana to a player (only owner can call)
     * @param player Address receiving the mana
     * @param manaType Type of mana (1-5)
     * @param amount Quantity to mint
     */
    function harvest(
        address player,
        uint256 manaType,
        uint256 amount
    ) external onlyOwner {
        require(manaType >= 1 && manaType <= 6, "Invalid mana type");
        
        _mint(player, manaType, amount, "");
        totalMinted[manaType] += amount;
        
        emit ManaHarvested(player, manaType, amount);
    }

    /**
     * @notice Batch mint multiple mana types at once
     */
    function harvestBatch(
        address player,
        uint256[] calldata manaTypes,
        uint256[] calldata amounts
    ) external onlyOwner {
        _mintBatch(player, manaTypes, amounts, "");
        
        for (uint256 i = 0; i < manaTypes.length; i++) {
            totalMinted[manaTypes[i]] += amounts[i];
            emit ManaHarvested(player, manaTypes[i], amounts[i]);
        }
    }

    /**
     * @notice Update metadata URI
     */
    function setURI(string memory newUri) external onlyOwner {
        _setURI(newUri);
    }
}
