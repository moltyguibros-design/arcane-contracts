// scripts/deploy.js
// Deploys ManaToken to the configured network

const hre = require("hardhat");

async function main() {
  // Get deployer account info
  const [deployer] = await hre.ethers.getSigners();
  const balance = await hre.ethers.provider.getBalance(deployer.address);
  
  console.log("=".repeat(50));
  console.log("DEPLOYING MANA TOKEN");
  console.log("=".repeat(50));
  console.log(`Network:  ${hre.network.name}`);
  console.log(`Deployer: ${deployer.address}`);
  console.log(`Balance:  ${hre.ethers.formatEther(balance)} MATIC`);
  console.log("=".repeat(50));

  // Check minimum balance
  if (parseFloat(hre.ethers.formatEther(balance)) < 0.01) {
    throw new Error("Insufficient balance! Need at least 0.01 MATIC");
  }

  // Deploy contract
  const metadataUri = "https://api.arcane-rapture.game/mana/{id}.json";
  
  console.log("\nDeploying ManaToken...");
  const ManaToken = await hre.ethers.getContractFactory("ManaToken");
  const manaToken = await ManaToken.deploy(metadataUri);

  await manaToken.waitForDeployment();
  const address = await manaToken.getAddress();

  console.log(`\n✅ ManaToken deployed to: ${address}`);

  // Get transaction details
  const receipt = await manaToken.deploymentTransaction().wait();
  console.log(`   Transaction: ${receipt.hash}`);
  console.log(`   Gas used:    ${receipt.gasUsed.toString()}`);
  console.log(`   Block:       ${receipt.blockNumber}`);

  // Print explorer link
  const explorerBase = hre.network.name === "polygon" 
    ? "https://polygonscan.com" 
    : "https://amoy.polygonscan.com";
  console.log(`\n🔗 View on explorer: ${explorerBase}/address/${address}`);

  // Print verification command
  console.log("\n" + "=".repeat(50));
  console.log("TO VERIFY, RUN:");
  console.log("=".repeat(50));
  console.log(`npx hardhat verify --network ${hre.network.name} ${address} "${metadataUri}"`);
  console.log("=".repeat(50));
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("\n❌ Deployment failed:");
    console.error(error);
    process.exit(1);
  });