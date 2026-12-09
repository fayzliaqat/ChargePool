const { subtask } = require("hardhat/config");
const { TASK_COMPILE_SOLIDITY_GET_SOLC_BUILD } = require("hardhat/builtin-tasks/task-names");

const mnemonic = process.env.CHARGEPOOL_NODE_MNEMONIC;
if (!mnemonic) {
  require("@nomicfoundation/hardhat-ethers");
  require("@nomicfoundation/hardhat-chai-matchers");
  subtask(TASK_COMPILE_SOLIDITY_GET_SOLC_BUILD).setAction(async ({ solcVersion }, _, runSuper) => {
    if (solcVersion !== "0.8.28") return runSuper();
    return {
      compilerPath: require.resolve("solc/soljson.js"),
      isSolcJs: true,
      version: solcVersion,
      longVersion: require("solc").version()
    };
  });
}

module.exports = {
  solidity: { version: "0.8.28", settings: { optimizer: { enabled: true, runs: 200 } } },
  networks: {
    hardhat: {
      chainId: 31337,
      ...(mnemonic ? { accounts: { mnemonic, count: 9 }, loggingEnabled: false } : {})
    }
  }
};
