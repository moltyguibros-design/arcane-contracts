// hardhat.config.js
// Polygon deployment configuration for Arcane Rapture

require("dotenv").config();
require("@nomicfoundation/hardhat-toolbox");
require("@nomicfoundation/hardhat-verify");
require("hardhat-gas-reporter");
require("solidity-coverage");
require("hardhat-contract-sizer");

// Validate that we have the required environment variables
const PRIVATE_KEY =
  process.env.PRIVATE_KEY || "0x0000000000000000000000000000000000000000000000000000000000000000";
const POLYGONSCAN_API_KEY = process.env.POLYGONSCAN_API_KEY || "";

module.exports = {
  // Default to local Hardhat network for testing
  defaultNetwork: "hardhat",

  networks: {
    // Local development network
    hardhat: {
      chainId: 31337,
    },

    // Polygon Amoy Testnet
    polygon_amoy: {
      url: "https://polygon-amoy.drpc.org",
      accounts: [PRIVATE_KEY],
      chainId: 80002,
      gasPrice: 30000000000, // 30 gwei
    },

    // Polygon Mainnet (for production)
    polygon: {
      url: "https://polygon-rpc.com",
      accounts: [PRIVATE_KEY],
      chainId: 137,
    },
  },

  // Solidity compiler settings
  solidity: {
    version: "0.8.24",
    settings: {
      optimizer: {
        enabled: true,
        runs: 200,
      },
      viaIR: true,
    },
  },

  // Block explorer verification
  etherscan: {
    apiKey: POLYGONSCAN_API_KEY,
  },

  sourcify: {
    enabled: false,
  },

  // File paths
  paths: {
    sources: "./contracts",
    tests: "./test",
    cache: "./cache",
    artifacts: "./artifacts",
  },
};
