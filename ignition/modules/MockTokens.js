// ignition/modules/MockTokens.js
const { buildModule } = require("@nomicfoundation/hardhat-ignition/modules");

const MockTokensModule = buildModule("MockTokensModule", (m) => {
  const usdt = m.contract("MockERC20", ["Mock USDT", "USDT", 6],  { id: "USDT" });
  const usdc = m.contract("MockERC20", ["Mock USDC", "USDC", 6],  { id: "USDC" });
  const dai  = m.contract("MockERC20", ["Mock DAI",  "DAI",  18], { id: "DAI"  });

  return { usdt, usdc, dai };
});

module.exports = MockTokensModule;
