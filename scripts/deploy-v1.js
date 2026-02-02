// scripts/deploy-v1.js
// =============================================================================
// DEPLOYMENT SCRIPT: ManaTokenV1
// Deploys to configured network with role setup and verification
// =============================================================================

const hre = require("hardhat");

async function main() {
  console.log("🚀 Deploying ManaTokenV1...\n");

  // ---------------------------------------------------------------------------
  // CONFIGURATION
  // ---------------------------------------------------------------------------

  const [deployer] = await hre.ethers.getSigners();
  const network = hre.network.name;

  console.log("Network:", network);
  console.log("Deployer:", deployer.address);

  const balance = await hre.ethers.provider.getBalance(deployer.address);
  console.log("Balance:", hre.ethers.formatEther(balance), "MATIC\n");

  // Contract constructor params
  const METADATA_URI = "https://api.arcane-rapture.game/mana/{id}.json";
  const ADMIN_ADDRESS = deployer.address; // Change for production

  // ---------------------------------------------------------------------------
  // DEPLOY
  // ---------------------------------------------------------------------------

  console.log("📦 Deploying ManaTokenV1...");

  const ManaTokenV1 = await hre.ethers.getContractFactory("ManaTokenV1");
  const manaToken = await ManaTokenV1.deploy(METADATA_URI, ADMIN_ADDRESS);

  await manaToken.waitForDeployment();
  const contractAddress = await manaToken.getAddress();

  console.log("✅ ManaTokenV1 deployed to:", contractAddress);

  // ---------------------------------------------------------------------------
  // VERIFY DEPLOYMENT
  // ---------------------------------------------------------------------------

  console.log("\n🔍 Verifying deployment...");

  // Check roles were granted
  const DEFAULT_ADMIN_ROLE = await manaToken.DEFAULT_ADMIN_ROLE();
  const MINTER_ROLE = await manaToken.MINTER_ROLE();
  const GAME_MASTER_ROLE = await manaToken.GAME_MASTER_ROLE();

  const hasAdmin = await manaToken.hasRole(DEFAULT_ADMIN_ROLE, ADMIN_ADDRESS);
  const hasMinter = await manaToken.hasRole(MINTER_ROLE, ADMIN_ADDRESS);
  const hasGameMaster = await manaToken.hasRole(GAME_MASTER_ROLE, ADMIN_ADDRESS);

  console.log("  Admin role:", hasAdmin ? "✅" : "❌");
  console.log("  Minter role:", hasMinter ? "✅" : "❌");
  console.log("  GameMaster role:", hasGameMaster ? "✅" : "❌");

  // Check constants
  const version = await manaToken.TOKEN_VERSION_V1();
  const maxExpiry = await manaToken.MAX_EXPIRY_DURATION();
  const defaultExpiry = await manaToken.DEFAULT_EXPIRY_DURATION();

  console.log("  Token version:", version);
  console.log("  Default expiry:", Number(defaultExpiry) / 86400, "days");
  console.log("  Max expiry:", Number(maxExpiry) / 86400 / 365, "years");

  // Check URI
  const uri = await manaToken.uri(1);
  console.log("  Metadata URI:", uri);

  // Check not paused
  const paused = await manaToken.paused();
  console.log("  Paused:", paused ? "⚠️ YES" : "✅ NO");

  // ---------------------------------------------------------------------------
  // SAVE DEPLOYMENT INFO
  // ---------------------------------------------------------------------------

  const deploymentInfo = {
    network: network,
    chainId: (await hre.ethers.provider.getNetwork()).chainId.toString(),
    contract: "ManaTokenV1",
    address: contractAddress,
    admin: ADMIN_ADDRESS,
    metadataUri: METADATA_URI,
    deployer: deployer.address,
    deployedAt: new Date().toISOString(),
    transactionHash: manaToken.deploymentTransaction()?.hash,
  };

  console.log("\n📋 Deployment Info:");
  console.log(JSON.stringify(deploymentInfo, null, 2));

  // Save to file
  const fs = require("fs");
  const path = require("path");

  const deploymentsDir = path.join(__dirname, "..", "deployments");
  if (!fs.existsSync(deploymentsDir)) {
    fs.mkdirSync(deploymentsDir, { recursive: true });
  }

  const filename = `${network}_ManaTokenV1_${Date.now()}.json`;
  const filepath = path.join(deploymentsDir, filename);
  fs.writeFileSync(filepath, JSON.stringify(deploymentInfo, null, 2));
  console.log("\n💾 Saved to:", filepath);

  // ---------------------------------------------------------------------------
  // VERIFY ON BLOCK EXPLORER (if not local)
  // ---------------------------------------------------------------------------

  if (network !== "hardhat" && network !== "localhost") {
    console.log("\n🔎 Verifying on block explorer...");
    console.log("   Waiting 30 seconds for block explorer to index...");

    await new Promise((resolve) => setTimeout(resolve, 30000));

    try {
      await hre.run("verify:verify", {
        address: contractAddress,
        constructorArguments: [METADATA_URI, ADMIN_ADDRESS],
      });
      console.log("✅ Contract verified on block explorer");
    } catch (error) {
      if (error.message.includes("Already Verified")) {
        console.log("✅ Contract already verified");
      } else {
        console.log("⚠️ Verification failed:", error.message);
        console.log("   Manual verify command:");
        console.log(
          `   npx hardhat verify --network ${network} ${contractAddress} "${METADATA_URI}" "${ADMIN_ADDRESS}"`
        );
      }
    }
  }

  // ---------------------------------------------------------------------------
  // DONE
  // ---------------------------------------------------------------------------

  console.log("\n🎉 Deployment complete!");
  console.log("\n📌 Contract Address:", contractAddress);
  console.log("📌 Block Explorer:", getExplorerUrl(network, contractAddress));

  return contractAddress;
}

function getExplorerUrl(network, address) {
  const explorers = {
    polygon: `https://polygonscan.com/address/${address}`,
    polygon_amoy: `https://amoy.polygonscan.com/address/${address}`,
    mainnet: `https://etherscan.io/address/${address}`,
  };
  return explorers[network] || `Unknown network: ${network}`;
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("❌ Deployment failed:", error);
    process.exit(1);
  });
