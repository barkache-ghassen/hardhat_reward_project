// ignition/modules/TestHamonisRewards.js
const { buildModule }  = require("@nomicfoundation/hardhat-ignition/modules");
const { parseUnits, parseEther } = require("ethers");
const MockTokensModule = require("./MockTokens");

const MINT_USDT = parseUnits("10000", 6);  // 10,000 USDT
const MINT_USDC = parseUnits("10000", 6);  // 10,000 USDC
const MINT_DAI  = parseEther("10000");     // 10,000 DAI

const TestHamonisRewardsModule = buildModule("TestHamonisRewardsModule", (m) => {
  // ── 1. Deploy mock tokens (reuse MockTokensModule) ──────────────────────
  const { usdt, usdc, dai } = m.useModule(MockTokensModule);

  // ── 2. Deploy TestHamonisRewards ─────────────────────────────────────────
  const rewards = m.contract("TestHamonisRewards", [usdt, usdc, dai]);

  // ── 3. Mint tokens to deployer (account 0) for manual testing ────────────
  const deployer = m.getAccount(0);

  m.call(usdt, "mint", [deployer, MINT_USDT], { id: "MintUSDT_Deployer" });
  m.call(usdc, "mint", [deployer, MINT_USDC], { id: "MintUSDC_Deployer" });
  m.call(dai,  "mint", [deployer, MINT_DAI],  { id: "MintDAI_Deployer"  });

  // ── 4. Mint tokens to account 1 for a second test wallet ─────────────────
  const tester = m.getAccount(1);

  m.call(usdt, "mint", [tester, MINT_USDT], { id: "MintUSDT_Tester" });
  m.call(usdc, "mint", [tester, MINT_USDC], { id: "MintUSDC_Tester" });
  m.call(dai,  "mint", [tester, MINT_DAI],  { id: "MintDAI_Tester"  });

  return { usdt, usdc, dai, rewards };
});

module.exports = TestHamonisRewardsModule;
