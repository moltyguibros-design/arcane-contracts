// test/unit/ManaTokenV1.test.js
// =============================================================================
// UNIT TESTS: ManaTokenV1 Contract
// Tests: Minting, expiration, burning, soulbound, access control, pausability
// =============================================================================

const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");

describe("ManaTokenV1", function () {
  // ---------------------------------------------------------------------------
  // TEST FIXTURES
  // ---------------------------------------------------------------------------

  let manaToken;
  let manaTokenAddress;
  let admin, minter, gameMaster, player, attacker;

  // Mana type constants (must match contract: 1-8)
  const MANA_RED = 1;
  const MANA_BLUE = 2;
  const MANA_GREEN = 3;
  const MANA_GRAY = 4;
  const MANA_WHITE = 5;
  const MANA_BLACK = 6;
  const MANA_PURPLE = 7;
  const MANA_ARCANE = 8;
  const MAX_MANA_TYPE = 8;

  // Tier constants (0-4)
  const TIER_COMMON = 0;
  const TIER_UNCOMMON = 1;
  const TIER_RARE = 2;
  const TIER_EPIC = 3;
  const TIER_LEGENDARY = 4;

  // Flag constants
  const FLAG_EXPIRING = 0x01;
  const FLAG_SOULBOUND = 0x02;
  const FLAG_BOOSTED = 0x04;

  // Test defaults
  const DEFAULT_EXPIRY = 7 * 24 * 60 * 60; // 7 days in seconds
  const BIOME_ID = 1234;
  const AMOUNT = 100n;

  // ---------------------------------------------------------------------------
  // HELPER FUNCTIONS
  // ---------------------------------------------------------------------------

  /** Generate a location proof hash from a string */
  function locationProof(tag = "location123") {
    return ethers.keccak256(ethers.toUtf8Bytes(tag));
  }

  /**
   * Extract tokenId from a transaction receipt's TransferSingle event
   * Filters by contract address to avoid parsing foreign logs
   */
  async function getTokenIdFromReceipt(receipt) {
    const iface = manaToken.interface;

    for (const log of receipt.logs) {
      // Filter by contract address to avoid parsing foreign logs
      if (log.address.toLowerCase() !== manaTokenAddress.toLowerCase()) {
        continue;
      }

      try {
        const parsed = iface.parseLog({ topics: log.topics, data: log.data });
        if (parsed?.name === "TransferSingle") {
          return parsed.args.id;
        }
      } catch {
        // Not our event, skip
      }
    }
    throw new Error("TransferSingle event not found in receipt");
  }

  /**
   * Extract tokenIds array from a batch mint receipt
   * Filters by contract address to avoid parsing foreign logs
   */
  async function getTokenIdsFromBatchReceipt(receipt) {
    const iface = manaToken.interface;

    for (const log of receipt.logs) {
      // Filter by contract address
      if (log.address.toLowerCase() !== manaTokenAddress.toLowerCase()) {
        continue;
      }

      try {
        const parsed = iface.parseLog({ topics: log.topics, data: log.data });
        if (parsed?.name === "TransferBatch") {
          return parsed.args.ids;
        }
      } catch {
        // Not our event, skip
      }
    }
    throw new Error("TransferBatch event not found in receipt");
  }

  // ---------------------------------------------------------------------------
  // SETUP
  // ---------------------------------------------------------------------------

  beforeEach(async function () {
    [admin, minter, gameMaster, player, attacker] = await ethers.getSigners();

    // Deploy fresh contract
    const ManaTokenV1 = await ethers.getContractFactory("ManaTokenV1");
    manaToken = await ManaTokenV1.deploy("https://api.arcane-rapture.game/mana/", admin.address);
    await manaToken.waitForDeployment();

    // Cache address for log filtering
    manaTokenAddress = await manaToken.getAddress();

    // Grant roles
    const MINTER_ROLE = await manaToken.MINTER_ROLE();
    const GAME_MASTER_ROLE = await manaToken.GAME_MASTER_ROLE();
    await manaToken.connect(admin).grantRole(MINTER_ROLE, minter.address);
    await manaToken.connect(admin).grantRole(GAME_MASTER_ROLE, gameMaster.address);
  });

  // ---------------------------------------------------------------------------
  // DEPLOYMENT TESTS
  // ---------------------------------------------------------------------------

  describe("Deployment", function () {
    it("should set the correct admin", async function () {
      const DEFAULT_ADMIN_ROLE = await manaToken.DEFAULT_ADMIN_ROLE();
      expect(await manaToken.hasRole(DEFAULT_ADMIN_ROLE, admin.address)).to.equal(true);
    });

    it("should grant admin MINTER_ROLE in constructor", async function () {
      const MINTER_ROLE = await manaToken.MINTER_ROLE();
      expect(await manaToken.hasRole(MINTER_ROLE, admin.address)).to.equal(true);
    });

    it("should grant admin GAME_MASTER_ROLE in constructor", async function () {
      const GAME_MASTER_ROLE = await manaToken.GAME_MASTER_ROLE();
      expect(await manaToken.hasRole(GAME_MASTER_ROLE, admin.address)).to.equal(true);
    });

    it("should set the correct metadata URI", async function () {
      const uri = await manaToken.uri(1);
      expect(uri).to.equal("https://api.arcane-rapture.game/mana/");
    });

    it("should expose correct version constant", async function () {
      expect(await manaToken.TOKEN_VERSION_V1()).to.equal(1);
    });

    it("should start unpaused", async function () {
      expect(await manaToken.paused()).to.equal(false);
    });
  });

  // ---------------------------------------------------------------------------
  // MINTING TESTS - harvestManaSimple
  // ---------------------------------------------------------------------------

  describe("Minting (harvestManaSimple)", function () {
    it("should allow minter to harvest mana", async function () {
      const proof = locationProof();

      await expect(
        manaToken
          .connect(minter)
          .harvestManaSimple(player.address, MANA_RED, BIOME_ID, AMOUNT, proof)
      ).to.emit(manaToken, "ManaHarvested");
    });

    it("should mint correct amount to player", async function () {
      const proof = locationProof();
      const tx = await manaToken
        .connect(minter)
        .harvestManaSimple(player.address, MANA_BLUE, BIOME_ID, AMOUNT, proof);
      const receipt = await tx.wait();
      const tokenId = await getTokenIdFromReceipt(receipt);

      expect(await manaToken.balanceOf(player.address, tokenId)).to.equal(AMOUNT);
    });

    it("should reject minting from non-minter", async function () {
      const proof = locationProof();

      await expect(
        manaToken
          .connect(attacker)
          .harvestManaSimple(player.address, MANA_RED, BIOME_ID, AMOUNT, proof)
      ).to.be.reverted;
    });

    it("should reject mana type 0 (invalid)", async function () {
      const proof = locationProof();

      await expect(
        manaToken.connect(minter).harvestManaSimple(player.address, 0, BIOME_ID, AMOUNT, proof)
      )
        .to.be.revertedWithCustomError(manaToken, "InvalidManaType")
        .withArgs(0, MAX_MANA_TYPE);
    });

    it("should reject mana type 9 (above max)", async function () {
      const proof = locationProof();

      await expect(
        manaToken.connect(minter).harvestManaSimple(player.address, 9, BIOME_ID, AMOUNT, proof)
      )
        .to.be.revertedWithCustomError(manaToken, "InvalidManaType")
        .withArgs(9, MAX_MANA_TYPE);
    });

    it("should reject zero amount", async function () {
      const proof = locationProof();

      await expect(
        manaToken.connect(minter).harvestManaSimple(player.address, MANA_RED, BIOME_ID, 0, proof)
      ).to.be.revertedWithCustomError(manaToken, "AmountMustBePositive");
    });

    it("should accept all 8 mana types (1-8)", async function () {
      const proof = locationProof();
      const manaTypes = [
        MANA_RED,
        MANA_BLUE,
        MANA_GREEN,
        MANA_GRAY,
        MANA_WHITE,
        MANA_BLACK,
        MANA_PURPLE,
        MANA_ARCANE,
      ];

      for (const manaType of manaTypes) {
        await expect(
          manaToken
            .connect(minter)
            .harvestManaSimple(player.address, manaType, BIOME_ID, 10n, proof)
        ).to.not.be.reverted;
      }
    });

    it("should update analytics (totalMintedByType and totalMintedByBiome)", async function () {
      const proof = locationProof();

      const beforeType = await manaToken.totalMintedByType(MANA_RED);
      const beforeBiome = await manaToken.totalMintedByBiome(BIOME_ID);

      await manaToken
        .connect(minter)
        .harvestManaSimple(player.address, MANA_RED, BIOME_ID, AMOUNT, proof);

      expect(await manaToken.totalMintedByType(MANA_RED)).to.equal(beforeType + AMOUNT);
      expect(await manaToken.totalMintedByBiome(BIOME_ID)).to.equal(beforeBiome + AMOUNT);
    });
  });

  // ---------------------------------------------------------------------------
  // MINTING TESTS - harvestMana (with tier)
  // ---------------------------------------------------------------------------

  describe("Minting (harvestMana with tier)", function () {
    it("should mint with specified tier", async function () {
      const proof = locationProof();
      const tx = await manaToken
        .connect(minter)
        .harvestMana(player.address, MANA_PURPLE, TIER_RARE, BIOME_ID, AMOUNT, proof);
      const receipt = await tx.wait();
      const tokenId = await getTokenIdFromReceipt(receipt);

      expect(await manaToken.getTier(tokenId)).to.equal(TIER_RARE);
      expect(await manaToken.getManaType(tokenId)).to.equal(MANA_PURPLE);
    });

    it("should reject invalid tier (above 4)", async function () {
      const proof = locationProof();

      await expect(
        manaToken.connect(minter).harvestMana(
          player.address,
          MANA_RED,
          5, // Invalid tier
          BIOME_ID,
          AMOUNT,
          proof
        )
      )
        .to.be.revertedWithCustomError(manaToken, "InvalidTier")
        .withArgs(5, 4);
    });

    it("should accept all valid tiers (0-4)", async function () {
      const proof = locationProof();
      const tiers = [TIER_COMMON, TIER_UNCOMMON, TIER_RARE, TIER_EPIC, TIER_LEGENDARY];

      for (const tier of tiers) {
        await expect(
          manaToken
            .connect(minter)
            .harvestMana(player.address, MANA_RED, tier, BIOME_ID, 10n, proof)
        ).to.not.be.reverted;
      }
    });
  });

  // ---------------------------------------------------------------------------
  // MINTING TESTS - harvestManaBatch
  // ---------------------------------------------------------------------------

  describe("Minting (harvestManaBatch)", function () {
    it("should mint multiple mana types in one call", async function () {
      const proof = locationProof();
      const manaTypes = [MANA_RED, MANA_BLUE, MANA_GREEN];
      const tiers = [TIER_COMMON, TIER_UNCOMMON, TIER_RARE];
      const amounts = [100n, 50n, 25n];

      const tx = await manaToken
        .connect(minter)
        .harvestManaBatch(player.address, manaTypes, tiers, BIOME_ID, amounts, proof);

      await expect(tx).to.emit(manaToken, "ManaHarvestedBatch");

      const receipt = await tx.wait();
      const tokenIds = await getTokenIdsFromBatchReceipt(receipt);

      expect(tokenIds.length).to.equal(3);

      // Verify each token
      for (let i = 0; i < 3; i++) {
        expect(await manaToken.getManaType(tokenIds[i])).to.equal(manaTypes[i]);
        expect(await manaToken.getTier(tokenIds[i])).to.equal(tiers[i]);
        expect(await manaToken.balanceOf(player.address, tokenIds[i])).to.equal(amounts[i]);
      }
    });

    it("should reject array length mismatch (types vs tiers)", async function () {
      const proof = locationProof();

      await expect(
        manaToken.connect(minter).harvestManaBatch(
          player.address,
          [MANA_RED, MANA_BLUE], // 2 types
          [TIER_COMMON], // 1 tier (mismatch)
          BIOME_ID,
          [100n, 50n],
          proof
        )
      ).to.be.revertedWithCustomError(manaToken, "ArrayLengthMismatch3");
    });

    it("should reject array length mismatch (types vs amounts)", async function () {
      const proof = locationProof();

      await expect(
        manaToken.connect(minter).harvestManaBatch(
          player.address,
          [MANA_RED, MANA_BLUE],
          [TIER_COMMON, TIER_COMMON],
          BIOME_ID,
          [100n], // 1 amount (mismatch)
          proof
        )
      ).to.be.revertedWithCustomError(manaToken, "ArrayLengthMismatch3");
    });

    it("should reject zero amount in batch at specific index", async function () {
      const proof = locationProof();

      await expect(
        manaToken.connect(minter).harvestManaBatch(
          player.address,
          [MANA_RED, MANA_BLUE],
          [TIER_COMMON, TIER_COMMON],
          BIOME_ID,
          [100n, 0n], // Second amount is zero
          proof
        )
      )
        .to.be.revertedWithCustomError(manaToken, "AmountZeroAtIndex")
        .withArgs(1);
    });

    it("should use consistent timestamp for all tokens in batch", async function () {
      const proof = locationProof();

      // Ensure all types use default expiry (no custom duration set)
      expect(await manaToken.manaExpiryDuration(MANA_RED)).to.equal(0);
      expect(await manaToken.manaExpiryDuration(MANA_BLUE)).to.equal(0);
      expect(await manaToken.manaExpiryDuration(MANA_GREEN)).to.equal(0);

      const tx = await manaToken
        .connect(minter)
        .harvestManaBatch(
          player.address,
          [MANA_RED, MANA_BLUE, MANA_GREEN],
          [TIER_COMMON, TIER_COMMON, TIER_COMMON],
          BIOME_ID,
          [100n, 100n, 100n],
          proof
        );

      const receipt = await tx.wait();
      const tokenIds = await getTokenIdsFromBatchReceipt(receipt);

      // All should have same expiration (same base timestamp + same default duration)
      const exp0 = await manaToken.getExpiration(tokenIds[0]);
      const exp1 = await manaToken.getExpiration(tokenIds[1]);
      const exp2 = await manaToken.getExpiration(tokenIds[2]);

      expect(exp0).to.equal(exp1);
      expect(exp1).to.equal(exp2);
    });
  });

  // ---------------------------------------------------------------------------
  // TOKEN ID ENCODING TESTS
  // ---------------------------------------------------------------------------

  describe("Token ID Encoding", function () {
    it("should encode mana type correctly", async function () {
      const proof = locationProof();
      const tx = await manaToken
        .connect(minter)
        .harvestManaSimple(player.address, MANA_ARCANE, BIOME_ID, AMOUNT, proof);
      const receipt = await tx.wait();
      const tokenId = await getTokenIdFromReceipt(receipt);

      expect(await manaToken.getManaType(tokenId)).to.equal(MANA_ARCANE);
      expect(await manaToken.getColor(tokenId)).to.equal(MANA_ARCANE); // Alias
    });

    it("should encode biome correctly", async function () {
      const proof = locationProof();
      const customBiome = 9999;
      const tx = await manaToken
        .connect(minter)
        .harvestManaSimple(player.address, MANA_RED, customBiome, AMOUNT, proof);
      const receipt = await tx.wait();
      const tokenId = await getTokenIdFromReceipt(receipt);

      expect(await manaToken.getBiome(tokenId)).to.equal(customBiome);
    });

    it("should encode expiration correctly relative to block timestamp", async function () {
      const proof = locationProof();
      const tx = await manaToken
        .connect(minter)
        .harvestManaSimple(player.address, MANA_RED, BIOME_ID, AMOUNT, proof);
      const receipt = await tx.wait();
      const tokenId = await getTokenIdFromReceipt(receipt);

      // Get block timestamp from the mint transaction
      const block = await ethers.provider.getBlock(receipt.blockNumber);
      const expectedExpiry = BigInt(block.timestamp) + BigInt(DEFAULT_EXPIRY);

      const actualExpiry = await manaToken.getExpiration(tokenId);

      // Allow ±1 second tolerance to avoid flaky tests
      expect(BigInt(actualExpiry)).to.be.closeTo(expectedExpiry, 1n);
    });

    it("should encode version as 1", async function () {
      const proof = locationProof();
      const tx = await manaToken
        .connect(minter)
        .harvestManaSimple(player.address, MANA_RED, BIOME_ID, AMOUNT, proof);
      const receipt = await tx.wait();
      const tokenId = await getTokenIdFromReceipt(receipt);

      expect(await manaToken.getVersion(tokenId)).to.equal(1);
    });

    it("should encode FLAG_EXPIRING for normal mana", async function () {
      const proof = locationProof();
      const tx = await manaToken
        .connect(minter)
        .harvestManaSimple(player.address, MANA_RED, BIOME_ID, AMOUNT, proof);
      const receipt = await tx.wait();
      const tokenId = await getTokenIdFromReceipt(receipt);

      expect(await manaToken.hasFlag(tokenId, FLAG_EXPIRING)).to.equal(true);
      expect(await manaToken.hasFlag(tokenId, FLAG_SOULBOUND)).to.equal(false);
    });

    it("should decode all fields via tryDecodeTokenId", async function () {
      const proof = locationProof();
      const tx = await manaToken
        .connect(minter)
        .harvestMana(player.address, MANA_GREEN, TIER_EPIC, BIOME_ID, AMOUNT, proof);
      const receipt = await tx.wait();
      const tokenId = await getTokenIdFromReceipt(receipt);

      const decoded = await manaToken.tryDecodeTokenId(tokenId);

      expect(decoded.valid).to.equal(true);
      expect(decoded.color).to.equal(MANA_GREEN);
      expect(decoded.tier).to.equal(TIER_EPIC);
      expect(decoded.subtype).to.equal(0); // SUBTYPE_WILD
      expect(decoded.biome).to.equal(BIOME_ID);
      expect(decoded.flags).to.equal(FLAG_EXPIRING);
      expect(decoded.version).to.equal(1);
    });
  });

  // ---------------------------------------------------------------------------
  // EXPIRATION TESTS
  // ---------------------------------------------------------------------------

  describe("Expiration", function () {
    let tokenId;

    beforeEach(async function () {
      const proof = locationProof("expiry-test");
      const tx = await manaToken
        .connect(minter)
        .harvestManaSimple(player.address, MANA_BLUE, BIOME_ID, AMOUNT, proof);
      const receipt = await tx.wait();
      tokenId = await getTokenIdFromReceipt(receipt);
    });

    it("should not be expired immediately after minting", async function () {
      expect(await manaToken.isExpired(tokenId)).to.equal(false);
    });

    it("should report correct time until expiry (deterministic)", async function () {
      // Get expiration from token
      const expiresAt = await manaToken.getExpiration(tokenId);

      // Get current block timestamp
      const latestBlock = await ethers.provider.getBlock("latest");
      const currentTimestamp = BigInt(latestBlock.timestamp);

      // Expected time left = expiresAt - currentTimestamp
      const expectedTimeLeft = BigInt(expiresAt) - currentTimestamp;

      // Get actual from contract
      const timeLeft = await manaToken.timeUntilExpiry(tokenId);

      // Should be exactly equal or within 1 second (block timing)
      expect(BigInt(timeLeft)).to.be.closeTo(expectedTimeLeft, 1n);
    });

    it("should be expired after expiry duration", async function () {
      await time.increase(DEFAULT_EXPIRY + 1);
      expect(await manaToken.isExpired(tokenId)).to.equal(true);
    });

    it("should report 0 time until expiry after expiration", async function () {
      await time.increase(DEFAULT_EXPIRY + 1);
      expect(await manaToken.timeUntilExpiry(tokenId)).to.equal(0n);
    });

    it("should allow anyone to cleanup expired mana", async function () {
      expect(await manaToken.balanceOf(player.address, tokenId)).to.equal(AMOUNT);

      await time.increase(DEFAULT_EXPIRY + 1);

      await expect(manaToken.connect(attacker).cleanupExpiredMana(player.address, [tokenId]))
        .to.emit(manaToken, "ManaExpired")
        .withArgs(player.address, tokenId, AMOUNT);

      expect(await manaToken.balanceOf(player.address, tokenId)).to.equal(0n);
    });

    it("should not cleanup non-expired mana", async function () {
      const balanceBefore = await manaToken.balanceOf(player.address, tokenId);

      // Try to cleanup before expiry
      await manaToken.connect(attacker).cleanupExpiredMana(player.address, [tokenId]);

      // Balance unchanged
      expect(await manaToken.balanceOf(player.address, tokenId)).to.equal(balanceBefore);
    });

    it("should not emit event when cleaning up non-expired mana", async function () {
      await expect(
        manaToken.connect(attacker).cleanupExpiredMana(player.address, [tokenId])
      ).to.not.emit(manaToken, "ManaExpired");
    });
  });

  // ---------------------------------------------------------------------------
  // CONSUMPTION (BURNING) TESTS
  // ---------------------------------------------------------------------------

  describe("Consumption (Burning)", function () {
    let tokenId;

    beforeEach(async function () {
      const proof = locationProof("burn-test");
      const tx = await manaToken
        .connect(minter)
        .harvestManaSimple(player.address, MANA_RED, BIOME_ID, AMOUNT, proof);
      const receipt = await tx.wait();
      tokenId = await getTokenIdFromReceipt(receipt);
    });

    it("should allow game master to consume mana", async function () {
      await expect(
        manaToken.connect(gameMaster).consumeMana(player.address, tokenId, 30n, "spell_fireball")
      )
        .to.emit(manaToken, "ManaConsumed")
        .withArgs(player.address, tokenId, 30n, "spell_fireball");

      expect(await manaToken.balanceOf(player.address, tokenId)).to.equal(70n);
    });

    it("should reject consumption from non-game-master", async function () {
      await expect(
        manaToken.connect(attacker).consumeMana(player.address, tokenId, 30n, "spell_cast")
      ).to.be.reverted;
    });

    it("should reject consuming expired mana", async function () {
      await time.increase(DEFAULT_EXPIRY + 1);

      await expect(
        manaToken.connect(gameMaster).consumeMana(player.address, tokenId, 30n, "spell_cast")
      ).to.be.revertedWithCustomError(manaToken, "ManaExpiredCannotConsume");
    });

    it("should allow batch consumption", async function () {
      // Mint a second token
      const proof2 = locationProof("burn-test-2");
      const tx2 = await manaToken
        .connect(minter)
        .harvestManaSimple(player.address, MANA_BLUE, BIOME_ID, 50n, proof2);
      const receipt2 = await tx2.wait();
      const tokenId2 = await getTokenIdFromReceipt(receipt2);

      await expect(
        manaToken
          .connect(gameMaster)
          .consumeManaBatch(player.address, [tokenId, tokenId2], [20n, 10n], "combo_spell")
      ).to.emit(manaToken, "ManaConsumedBatch");

      expect(await manaToken.balanceOf(player.address, tokenId)).to.equal(80n);
      expect(await manaToken.balanceOf(player.address, tokenId2)).to.equal(40n);
    });

    it("should reject batch consumption with array mismatch", async function () {
      await expect(
        manaToken.connect(gameMaster).consumeManaBatch(
          player.address,
          [tokenId],
          [20n, 10n], // Mismatch
          "spell"
        )
      ).to.be.revertedWithCustomError(manaToken, "ArrayLengthMismatch2");
    });
  });

  // ---------------------------------------------------------------------------
  // SOULBOUND TESTS
  // ---------------------------------------------------------------------------

  describe("Soulbound Tokens", function () {
    let soulboundTokenId;

    beforeEach(async function () {
      const tx = await manaToken.connect(gameMaster).mintSoulboundMana(
        player.address,
        MANA_PURPLE,
        TIER_LEGENDARY,
        BIOME_ID,
        50n,
        false // No expiry
      );
      const receipt = await tx.wait();
      soulboundTokenId = await getTokenIdFromReceipt(receipt);
    });

    it("should mint soulbound mana with correct flags", async function () {
      expect(await manaToken.hasFlag(soulboundTokenId, FLAG_SOULBOUND)).to.equal(true);
      expect(await manaToken.isSoulbound(soulboundTokenId)).to.equal(true);
    });

    it("should not have expiring flag when hasExpiry=false", async function () {
      expect(await manaToken.hasFlag(soulboundTokenId, FLAG_EXPIRING)).to.equal(false);
      expect(await manaToken.isExpired(soulboundTokenId)).to.equal(false);
    });

    it("should have both flags when hasExpiry=true", async function () {
      const tx = await manaToken.connect(gameMaster).mintSoulboundMana(
        player.address,
        MANA_WHITE,
        TIER_COMMON,
        BIOME_ID,
        10n,
        true // With expiry
      );
      const receipt = await tx.wait();
      const tokenId = await getTokenIdFromReceipt(receipt);

      expect(await manaToken.hasFlag(tokenId, FLAG_SOULBOUND)).to.equal(true);
      expect(await manaToken.hasFlag(tokenId, FLAG_EXPIRING)).to.equal(true);
    });

    it("should emit SpecialManaMinted event", async function () {
      await expect(
        manaToken
          .connect(gameMaster)
          .mintSoulboundMana(player.address, MANA_BLACK, TIER_RARE, BIOME_ID, 25n, false)
      ).to.emit(manaToken, "SpecialManaMinted");
    });

    it("should revert on transfer of soulbound token", async function () {
      await expect(
        manaToken
          .connect(player)
          .safeTransferFrom(player.address, attacker.address, soulboundTokenId, 1n, "0x")
      )
        .to.be.revertedWithCustomError(manaToken, "SoulboundCannotTransfer")
        .withArgs(soulboundTokenId);
    });

    it("should revert on batch transfer containing soulbound token", async function () {
      // Mint a non-soulbound token
      const proof = locationProof("batch-transfer");
      const tx = await manaToken
        .connect(minter)
        .harvestManaSimple(player.address, MANA_RED, BIOME_ID, 10n, proof);
      const receipt = await tx.wait();
      const normalTokenId = await getTokenIdFromReceipt(receipt);

      // Try batch transfer with both (soulbound is second in array)
      await expect(
        manaToken
          .connect(player)
          .safeBatchTransferFrom(
            player.address,
            attacker.address,
            [normalTokenId, soulboundTokenId],
            [5n, 1n],
            "0x"
          )
      )
        .to.be.revertedWithCustomError(manaToken, "SoulboundCannotTransfer")
        .withArgs(soulboundTokenId);
    });

    it("should allow normal token transfer", async function () {
      // Mint a normal (non-soulbound) token
      const proof = locationProof("transfer-test");
      const tx = await manaToken
        .connect(minter)
        .harvestManaSimple(player.address, MANA_RED, BIOME_ID, 50n, proof);
      const receipt = await tx.wait();
      const normalTokenId = await getTokenIdFromReceipt(receipt);

      // Should succeed
      await expect(
        manaToken
          .connect(player)
          .safeTransferFrom(player.address, attacker.address, normalTokenId, 25n, "0x")
      ).to.not.be.reverted;

      expect(await manaToken.balanceOf(player.address, normalTokenId)).to.equal(25n);
      expect(await manaToken.balanceOf(attacker.address, normalTokenId)).to.equal(25n);
    });
  });

  // ---------------------------------------------------------------------------
  // VERSION ENFORCEMENT TESTS
  // ---------------------------------------------------------------------------

  describe("Version Enforcement (Lenient Views, Strict Writes)", function () {
    // Craft a fake non-V1 token ID (version = 0)
    const FAKE_NON_V1_TOKEN = 0n;

    // Craft a fake V2 token ID (version = 2 in bits 248-255)
    const FAKE_V2_TOKEN = 2n << 248n;

    it("should return false for isExpired on non-V1 token (lenient)", async function () {
      expect(await manaToken.isExpired(FAKE_NON_V1_TOKEN)).to.equal(false);
      expect(await manaToken.isExpired(FAKE_V2_TOKEN)).to.equal(false);
    });

    it("should return max for timeUntilExpiry on non-V1 token (lenient)", async function () {
      const maxUint256 = 2n ** 256n - 1n;
      expect(await manaToken.timeUntilExpiry(FAKE_NON_V1_TOKEN)).to.equal(maxUint256);
      expect(await manaToken.timeUntilExpiry(FAKE_V2_TOKEN)).to.equal(maxUint256);
    });

    it("should return false for isSoulbound on non-V1 token (lenient)", async function () {
      expect(await manaToken.isSoulbound(FAKE_NON_V1_TOKEN)).to.equal(false);
      expect(await manaToken.isSoulbound(FAKE_V2_TOKEN)).to.equal(false);
    });

    it("should revert on decodeTokenIdStrict for non-V1 token", async function () {
      await expect(manaToken.decodeTokenIdStrict(FAKE_NON_V1_TOKEN))
        .to.be.revertedWithCustomError(manaToken, "InvalidTokenVersion")
        .withArgs(0, 1);

      await expect(manaToken.decodeTokenIdStrict(FAKE_V2_TOKEN))
        .to.be.revertedWithCustomError(manaToken, "InvalidTokenVersion")
        .withArgs(2, 1);
    });

    it("should return valid=false from tryDecodeTokenId for non-V1", async function () {
      const decoded0 = await manaToken.tryDecodeTokenId(FAKE_NON_V1_TOKEN);
      expect(decoded0.valid).to.equal(false);

      const decoded2 = await manaToken.tryDecodeTokenId(FAKE_V2_TOKEN);
      expect(decoded2.valid).to.equal(false);
    });

    it("should skip non-V1 tokens in cleanupExpiredMana (lenient)", async function () {
      // Should not revert, just skip
      await expect(manaToken.cleanupExpiredMana(player.address, [FAKE_NON_V1_TOKEN, FAKE_V2_TOKEN]))
        .to.not.be.reverted;
    });

    it("should skip non-V1 tokens in effectiveBalance (lenient)", async function () {
      const balance = await manaToken.effectiveBalance(player.address, MANA_RED, [
        FAKE_NON_V1_TOKEN,
        FAKE_V2_TOKEN,
      ]);
      expect(balance).to.equal(0n);
    });
  });

  // ---------------------------------------------------------------------------
  // PAUSABILITY TESTS
  // ---------------------------------------------------------------------------

  describe("Pausability", function () {
    it("should allow admin to pause", async function () {
      await manaToken.connect(admin).pause();
      expect(await manaToken.paused()).to.equal(true);
    });

    it("should block minting when paused (EnforcedPause)", async function () {
      await manaToken.connect(admin).pause();
      const proof = locationProof();

      await expect(
        manaToken
          .connect(minter)
          .harvestManaSimple(player.address, MANA_RED, BIOME_ID, AMOUNT, proof)
      ).to.be.revertedWithCustomError(manaToken, "EnforcedPause");
    });

    it("should block batch minting when paused (EnforcedPause)", async function () {
      await manaToken.connect(admin).pause();
      const proof = locationProof();

      await expect(
        manaToken
          .connect(minter)
          .harvestManaBatch(player.address, [MANA_RED], [TIER_COMMON], BIOME_ID, [AMOUNT], proof)
      ).to.be.revertedWithCustomError(manaToken, "EnforcedPause");
    });

    it("should block consumption when paused (EnforcedPause)", async function () {
      // First mint while unpaused
      const proof = locationProof();
      const tx = await manaToken
        .connect(minter)
        .harvestManaSimple(player.address, MANA_RED, BIOME_ID, AMOUNT, proof);
      const receipt = await tx.wait();
      const tokenId = await getTokenIdFromReceipt(receipt);

      // Now pause
      await manaToken.connect(admin).pause();

      await expect(
        manaToken.connect(gameMaster).consumeMana(player.address, tokenId, 10n, "spell")
      ).to.be.revertedWithCustomError(manaToken, "EnforcedPause");
    });

    it("should block soulbound minting when paused (EnforcedPause)", async function () {
      await manaToken.connect(admin).pause();

      await expect(
        manaToken
          .connect(gameMaster)
          .mintSoulboundMana(player.address, MANA_RED, TIER_COMMON, BIOME_ID, 10n, false)
      ).to.be.revertedWithCustomError(manaToken, "EnforcedPause");
    });

    it("should allow admin to unpause", async function () {
      await manaToken.connect(admin).pause();
      await manaToken.connect(admin).unpause();

      const proof = locationProof();
      await expect(
        manaToken
          .connect(minter)
          .harvestManaSimple(player.address, MANA_RED, BIOME_ID, AMOUNT, proof)
      ).to.not.be.reverted;
    });

    it("should reject pause from non-admin", async function () {
      await expect(manaToken.connect(attacker).pause()).to.be.reverted; // AccessControl error varies
    });

    it("should reject unpause from non-admin", async function () {
      await manaToken.connect(admin).pause();

      await expect(manaToken.connect(attacker).unpause()).to.be.reverted; // AccessControl error varies
    });
  });

  // ---------------------------------------------------------------------------
  // ADMIN FUNCTIONS TESTS
  // ---------------------------------------------------------------------------

  describe("Admin Functions", function () {
    it("should allow game master to set expiry duration", async function () {
      const newDuration = 14 * 24 * 60 * 60; // 14 days

      await expect(manaToken.connect(gameMaster).setExpiryDuration(MANA_RED, newDuration))
        .to.emit(manaToken, "ExpiryDurationChanged")
        .withArgs(MANA_RED, 0, newDuration);

      expect(await manaToken.manaExpiryDuration(MANA_RED)).to.equal(newDuration);
    });

    it("should use custom expiry duration after setting", async function () {
      const customDuration = 3 * 24 * 60 * 60; // 3 days
      await manaToken.connect(gameMaster).setExpiryDuration(MANA_BLUE, customDuration);

      const proof = locationProof();
      const tx = await manaToken
        .connect(minter)
        .harvestManaSimple(player.address, MANA_BLUE, BIOME_ID, AMOUNT, proof);
      const receipt = await tx.wait();
      const tokenId = await getTokenIdFromReceipt(receipt);
      const block = await ethers.provider.getBlock(receipt.blockNumber);

      const expectedExpiry = BigInt(block.timestamp) + BigInt(customDuration);
      const actualExpiry = await manaToken.getExpiration(tokenId);

      expect(BigInt(actualExpiry)).to.equal(expectedExpiry);
    });

    it("should reject expiry duration above max (10 years)", async function () {
      const tooLong = 365 * 24 * 60 * 60 * 11; // 11 years

      await expect(
        manaToken.connect(gameMaster).setExpiryDuration(MANA_RED, tooLong)
      ).to.be.revertedWithCustomError(manaToken, "ExpiryDurationTooLarge");
    });

    it("should allow setting expiry duration to 0 (use default)", async function () {
      // First set a custom duration
      await manaToken.connect(gameMaster).setExpiryDuration(MANA_RED, 1000);

      // Then reset to 0 (default)
      await expect(manaToken.connect(gameMaster).setExpiryDuration(MANA_RED, 0))
        .to.emit(manaToken, "ExpiryDurationChanged")
        .withArgs(MANA_RED, 1000, 0);
    });

    it("should allow admin to change URI", async function () {
      const newUri = "https://new.api.game/mana/";
      await manaToken.connect(admin).setURI(newUri);

      expect(await manaToken.uri(1)).to.equal(newUri);
    });

    it("should reject setURI from non-admin", async function () {
      await expect(manaToken.connect(attacker).setURI("https://evil.com/")).to.be.reverted;
    });
  });

  // ---------------------------------------------------------------------------
  // EFFECTIVE BALANCE TESTS
  // ---------------------------------------------------------------------------

  describe("Effective Balance", function () {
    it("should return correct effective balance excluding expired", async function () {
      const proof1 = locationProof("eff1");
      const proof2 = locationProof("eff2");

      // Mint first token
      const tx1 = await manaToken
        .connect(minter)
        .harvestManaSimple(player.address, MANA_RED, BIOME_ID, 100n, proof1);
      const receipt1 = await tx1.wait();
      const tokenId1 = await getTokenIdFromReceipt(receipt1);

      // Fast forward 4 days
      await time.increase(4 * 24 * 60 * 60);

      // Mint second token (will have later expiry)
      const tx2 = await manaToken
        .connect(minter)
        .harvestManaSimple(player.address, MANA_RED, BIOME_ID, 50n, proof2);
      const receipt2 = await tx2.wait();
      const tokenId2 = await getTokenIdFromReceipt(receipt2);

      // Fast forward 4 more days (token1 expired, token2 still valid)
      await time.increase(4 * 24 * 60 * 60);

      // token1 should be expired, token2 should not
      expect(await manaToken.isExpired(tokenId1)).to.equal(true);
      expect(await manaToken.isExpired(tokenId2)).to.equal(false);

      // Effective balance should only count token2
      const effective = await manaToken.effectiveBalance(player.address, MANA_RED, [
        tokenId1,
        tokenId2,
      ]);
      expect(effective).to.equal(50n);
    });

    it("should filter by mana type", async function () {
      const proof1 = locationProof("type1");
      const proof2 = locationProof("type2");

      // Mint RED
      const tx1 = await manaToken
        .connect(minter)
        .harvestManaSimple(player.address, MANA_RED, BIOME_ID, 100n, proof1);
      const receipt1 = await tx1.wait();
      const redTokenId = await getTokenIdFromReceipt(receipt1);

      // Mint BLUE
      const tx2 = await manaToken
        .connect(minter)
        .harvestManaSimple(player.address, MANA_BLUE, BIOME_ID, 50n, proof2);
      const receipt2 = await tx2.wait();
      const blueTokenId = await getTokenIdFromReceipt(receipt2);

      // Effective balance for RED should only count redTokenId
      const effectiveRed = await manaToken.effectiveBalance(player.address, MANA_RED, [
        redTokenId,
        blueTokenId,
      ]);
      expect(effectiveRed).to.equal(100n);

      // Effective balance for BLUE should only count blueTokenId
      const effectiveBlue = await manaToken.effectiveBalance(player.address, MANA_BLUE, [
        redTokenId,
        blueTokenId,
      ]);
      expect(effectiveBlue).to.equal(50n);
    });
  });
});
