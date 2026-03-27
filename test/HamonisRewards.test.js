const { expect } = require("chai");
const { ethers } = require("hardhat");

// ─── Helpers ──────────────────────────────────────────────────────────────────

const USDT_DECIMALS = 6;
const USDC_DECIMALS = 6;
const DAI_DECIMALS  = 18;

const usdt  = (n) => ethers.parseUnits(String(n), USDT_DECIMALS);
const usdc  = (n) => ethers.parseUnits(String(n), USDC_DECIMALS);
const dai   = (n) => ethers.parseUnits(String(n), DAI_DECIMALS);

const MINT_AMOUNT = usdt(10_000); // reused across tokens where decimals match

// ─── Fixtures ─────────────────────────────────────────────────────────────────

async function deployFixture() {
  const [owner, alice, bob, charlie] = await ethers.getSigners();

  // Deploy three mock ERC-20 tokens
  const MockERC20 = await ethers.getContractFactory("MockERC20");
  const tokenUSDT = await MockERC20.deploy("Mock USDT", "USDT", USDT_DECIMALS);
  const tokenUSDC = await MockERC20.deploy("Mock USDC", "USDC", USDC_DECIMALS);
  const tokenDAI  = await MockERC20.deploy("Mock DAI",  "DAI",  DAI_DECIMALS);

  // Deploy the contract under test
  const Rewards = await ethers.getContractFactory("TestHamonisRewards");
  const rewards = await Rewards.deploy(
    await tokenUSDT.getAddress(),
    await tokenUSDC.getAddress(),
    await tokenDAI.getAddress()
  );

  // Mint tokens to alice & bob
  await tokenUSDT.mint(alice.address, usdt(10_000));
  await tokenUSDT.mint(bob.address,   usdt(10_000));
  await tokenUSDC.mint(alice.address, usdc(10_000));
  await tokenDAI.mint(alice.address,  dai(10_000));

  // Helpers: approve the contract for a signer
  const approve = async (signer, token, amount) => {
    await token.connect(signer).approve(await rewards.getAddress(), amount);
  };

  return { rewards, tokenUSDT, tokenUSDC, tokenDAI, owner, alice, bob, charlie, approve };
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("TestHamonisRewards", function () {

  // ── Deployment ──────────────────────────────────────────────────────────────
  describe("Deployment", function () {
    it("sets correct token addresses", async function () {
      const { rewards, tokenUSDT, tokenUSDC, tokenDAI } = await deployFixture();
      expect(await rewards.USDT()).to.equal(await tokenUSDT.getAddress());
      expect(await rewards.USDC()).to.equal(await tokenUSDC.getAddress());
      expect(await rewards.DAI()).to.equal(await tokenDAI.getAddress());
    });

    it("sets correct minimum amounts", async function () {
      const { rewards, tokenUSDT, tokenUSDC, tokenDAI } = await deployFixture();
      expect(await rewards.getMinAmount(await tokenUSDT.getAddress())).to.equal(usdt(1));
      expect(await rewards.getMinAmount(await tokenUSDC.getAddress())).to.equal(usdc(1));
      expect(await rewards.getMinAmount(await tokenDAI.getAddress())).to.equal(dai(1));
    });

    it("sets deployer as owner", async function () {
      const { rewards, owner } = await deployFixture();
      expect(await rewards.owner()).to.equal(owner.address);
    });

    it("FEE_PERCENT is 10", async function () {
      const { rewards } = await deployFixture();
      expect(await rewards.FEE_PERCENT()).to.equal(10n);
    });
  });

  // ── buyCoffee ───────────────────────────────────────────────────────────────
  describe("buyCoffee", function () {
    it("transfers tokens, credits net amount to recipient, accumulates commission", async function () {
      const { rewards, tokenUSDT, alice, bob, approve } = await deployFixture();
      const rewardsAddr = await rewards.getAddress();
      const tokenAddr   = await tokenUSDT.getAddress();
      const amount      = usdt(100);

      await approve(alice, tokenUSDT, amount);
      await rewards.connect(alice).buyCoffee(bob.address, tokenAddr, amount);

      const expectedNet        = (amount * 90n) / 100n;
      const expectedCommission = (amount * 10n) / 100n;

      expect(await rewards.connect(bob).getBalance(tokenAddr)).to.equal(expectedNet);
      expect(await tokenUSDT.balanceOf(rewardsAddr)).to.equal(amount);

      // owner reads commission
      const { rewards: r2, owner } = await deployFixture();
      // re-test commission via getCommission in isolation below
    });

    it("emits CoffeeSent with correct values", async function () {
      const { rewards, tokenUSDT, alice, bob, approve } = await deployFixture();
      const tokenAddr = await tokenUSDT.getAddress();
      const amount    = usdt(50);

      await approve(alice, tokenUSDT, amount);

      await expect(
        rewards.connect(alice).buyCoffee(bob.address, tokenAddr, amount)
      ).to.emit(rewards, "CoffeeSent").withArgs(
        alice.address,
        bob.address,
        tokenAddr,
        amount,
        (amount * 90n) / 100n,
        (amount * 10n) / 100n
      );
    });

    it("reverts when recipient is zero address", async function () {
      const { rewards, tokenUSDT, alice, approve } = await deployFixture();
      const tokenAddr = await tokenUSDT.getAddress();
      await approve(alice, tokenUSDT, usdt(10));
      await expect(
        rewards.connect(alice).buyCoffee(ethers.ZeroAddress, tokenAddr, usdt(10))
      ).to.be.revertedWith("Invalid recipient");
    });

    it("reverts when sender equals recipient", async function () {
      const { rewards, tokenUSDT, alice, approve } = await deployFixture();
      const tokenAddr = await tokenUSDT.getAddress();
      await approve(alice, tokenUSDT, usdt(10));
      await expect(
        rewards.connect(alice).buyCoffee(alice.address, tokenAddr, usdt(10))
      ).to.be.revertedWith("Cannot send to yourself");
    });

    it("reverts when amount is below minimum", async function () {
      const { rewards, tokenUSDT, alice, bob, approve } = await deployFixture();
      const tokenAddr = await tokenUSDT.getAddress();
      const tooLittle = usdt(1) - 1n;
      await approve(alice, tokenUSDT, tooLittle);
      await expect(
        rewards.connect(alice).buyCoffee(bob.address, tokenAddr, tooLittle)
      ).to.be.revertedWith("Amount must be at least 1 USD");
    });

    it("reverts for unsupported token", async function () {
      const { rewards, alice, bob } = await deployFixture();
      await expect(
        rewards.connect(alice).buyCoffee(bob.address, ethers.ZeroAddress, usdt(10))
      ).to.be.revertedWith("HamonisRewards: unsupported token");
    });

    it("works correctly with DAI (18 decimals)", async function () {
      const { rewards, tokenDAI, alice, bob, approve } = await deployFixture();
      const tokenAddr = await tokenDAI.getAddress();
      const amount    = dai(100);

      await approve(alice, tokenDAI, amount);
      await rewards.connect(alice).buyCoffee(bob.address, tokenAddr, amount);

      expect(await rewards.connect(bob).getBalance(tokenAddr))
        .to.equal((amount * 90n) / 100n);
    });
  });

  // ── getBalance ──────────────────────────────────────────────────────────────
  describe("getBalance", function () {
    it("returns 0 for a user with no balance", async function () {
      const { rewards, tokenUSDT, alice } = await deployFixture();
      expect(await rewards.connect(alice).getBalance(await tokenUSDT.getAddress())).to.equal(0n);
    });

    it("accumulates multiple incoming coffees", async function () {
      const { rewards, tokenUSDT, alice, bob, approve } = await deployFixture();
      const tokenAddr = await tokenUSDT.getAddress();

      await approve(alice, tokenUSDT, usdt(200));
      await rewards.connect(alice).buyCoffee(bob.address, tokenAddr, usdt(100));
      await rewards.connect(alice).buyCoffee(bob.address, tokenAddr, usdt(100));

      const expected = (usdt(100) * 90n / 100n) * 2n;
      expect(await rewards.connect(bob).getBalance(tokenAddr)).to.equal(expected);
    });
  });

  // ── withdraw ────────────────────────────────────────────────────────────────
  describe("withdraw", function () {
    it("transfers balance to recipient and zeroes it out", async function () {
      const { rewards, tokenUSDT, alice, bob, approve } = await deployFixture();
      const tokenAddr = await tokenUSDT.getAddress();
      const amount    = usdt(100);

      await approve(alice, tokenUSDT, amount);
      await rewards.connect(alice).buyCoffee(bob.address, tokenAddr, amount);

      const net        = (amount * 90n) / 100n;
      const bobBefore  = await tokenUSDT.balanceOf(bob.address);

      await expect(rewards.connect(bob).withdraw(tokenAddr))
        .to.emit(rewards, "Withdrawn")
        .withArgs(bob.address, tokenAddr, net);

      expect(await tokenUSDT.balanceOf(bob.address)).to.equal(bobBefore + net);
      expect(await rewards.connect(bob).getBalance(tokenAddr)).to.equal(0n);
    });

    it("reverts when balance is zero", async function () {
      const { rewards, tokenUSDT, bob } = await deployFixture();
      await expect(
        rewards.connect(bob).withdraw(await tokenUSDT.getAddress())
      ).to.be.revertedWith("Nothing to withdraw");
    });

    it("reverts for unsupported token", async function () {
      const { rewards, bob } = await deployFixture();
      await expect(
        rewards.connect(bob).withdraw(ethers.ZeroAddress)
      ).to.be.revertedWith("HamonisRewards: unsupported token");
    });
  });

  // ── deposit ─────────────────────────────────────────────────────────────────
  describe("deposit", function () {
    it("adds deposited amount to commission pool", async function () {
      const { rewards, tokenUSDT, owner, alice, approve } = await deployFixture();
      const tokenAddr = await tokenUSDT.getAddress();
      const amount    = usdt(500);

      await tokenUSDT.mint(alice.address, amount);
      await approve(alice, tokenUSDT, amount);

      await expect(rewards.connect(alice).deposit(tokenAddr, amount))
        .to.emit(rewards, "Deposited")
        .withArgs(alice.address, tokenAddr, amount);

      expect(await rewards.connect(owner).getCommission(tokenAddr)).to.equal(amount);
    });

    it("reverts when amount is 0", async function () {
      const { rewards, tokenUSDT, alice } = await deployFixture();
      await expect(
        rewards.connect(alice).deposit(await tokenUSDT.getAddress(), 0n)
      ).to.be.revertedWith("Amount must be greater than 0");
    });
  });

  // ── withdrawCommission ──────────────────────────────────────────────────────
  describe("withdrawCommission", function () {
    it("owner can withdraw accumulated commission", async function () {
      const { rewards, tokenUSDT, owner, alice, bob, approve } = await deployFixture();
      const tokenAddr = await tokenUSDT.getAddress();
      const amount    = usdt(100);

      await approve(alice, tokenUSDT, amount);
      await rewards.connect(alice).buyCoffee(bob.address, tokenAddr, amount);

      const commission   = (amount * 10n) / 100n;
      const ownerBefore  = await tokenUSDT.balanceOf(owner.address);

      await expect(rewards.connect(owner).withdrawCommission(tokenAddr))
        .to.emit(rewards, "OwnerCommissionWithdrawn")
        .withArgs(tokenAddr, commission);

      expect(await tokenUSDT.balanceOf(owner.address)).to.equal(ownerBefore + commission);
      expect(await rewards.connect(owner).getCommission(tokenAddr)).to.equal(0n);
    });

    it("reverts when there is no commission", async function () {
      const { rewards, tokenUSDT, owner } = await deployFixture();
      await expect(
        rewards.connect(owner).withdrawCommission(await tokenUSDT.getAddress())
      ).to.be.revertedWith("No commission to withdraw");
    });

    it("reverts for non-owner", async function () {
      const { rewards, tokenUSDT, alice } = await deployFixture();
      await expect(
        rewards.connect(alice).withdrawCommission(await tokenUSDT.getAddress())
      ).to.be.revertedWithCustomError(rewards, "OwnableUnauthorizedAccount");
    });
  });

  // ── getCommission ────────────────────────────────────────────────────────────
  describe("getCommission", function () {
    it("reflects both buyCoffee fees and direct deposits", async function () {
      const { rewards, tokenUSDT, owner, alice, bob, approve } = await deployFixture();
      const tokenAddr = await tokenUSDT.getAddress();

      await approve(alice, tokenUSDT, usdt(200));
      await rewards.connect(alice).buyCoffee(bob.address, tokenAddr, usdt(100));
      // commission from buyCoffee = 10 USDT

      await approve(alice, tokenUSDT, usdt(50));
      await rewards.connect(alice).deposit(tokenAddr, usdt(50));
      // deposit adds 50 USDT

      expect(await rewards.connect(owner).getCommission(tokenAddr)).to.equal(usdt(60));
    });

    it("reverts for non-owner", async function () {
      const { rewards, tokenUSDT, alice } = await deployFixture();
      await expect(
        rewards.connect(alice).getCommission(await tokenUSDT.getAddress())
      ).to.be.revertedWithCustomError(rewards, "OwnableUnauthorizedAccount");
    });
  });

  // ── distributeRewards ────────────────────────────────────────────────────────
  describe("distributeRewards", function () {
    it("owner can distribute from commission pool directly to a recipient", async function () {
      const { rewards, tokenUSDT, owner, alice, bob, charlie, approve } = await deployFixture();
      const tokenAddr = await tokenUSDT.getAddress();

      // Build up commission: 10% of 100 USDT = 10 USDT
      await approve(alice, tokenUSDT, usdt(100));
      await rewards.connect(alice).buyCoffee(bob.address, tokenAddr, usdt(100));

      const charlieBefore = await tokenUSDT.balanceOf(charlie.address);
      const reward        = usdt(5);

      await expect(
        rewards.connect(owner).distributeRewards(charlie.address, tokenAddr, reward)
      ).to.emit(rewards, "RewardsDistributed").withArgs(charlie.address, tokenAddr, reward);

      expect(await tokenUSDT.balanceOf(charlie.address)).to.equal(charlieBefore + reward);
      expect(await rewards.connect(owner).getCommission(tokenAddr)).to.equal(usdt(5));
    });

    it("reverts when amount exceeds commission balance", async function () {
      const { rewards, tokenUSDT, owner, alice, bob, charlie, approve } = await deployFixture();
      const tokenAddr = await tokenUSDT.getAddress();

      await approve(alice, tokenUSDT, usdt(100));
      await rewards.connect(alice).buyCoffee(bob.address, tokenAddr, usdt(100));
      // commission = 10 USDT

      await expect(
        rewards.connect(owner).distributeRewards(charlie.address, tokenAddr, usdt(11))
      ).to.be.revertedWith("Insufficient commission balance");
    });

    it("reverts for zero recipient", async function () {
      const { rewards, tokenUSDT, owner, alice, bob, approve } = await deployFixture();
      const tokenAddr = await tokenUSDT.getAddress();

      await approve(alice, tokenUSDT, usdt(100));
      await rewards.connect(alice).buyCoffee(bob.address, tokenAddr, usdt(100));

      await expect(
        rewards.connect(owner).distributeRewards(ethers.ZeroAddress, tokenAddr, usdt(1))
      ).to.be.revertedWith("Invalid recipient");
    });

    it("reverts for non-owner", async function () {
      const { rewards, tokenUSDT, alice, bob } = await deployFixture();
      await expect(
        rewards.connect(alice).distributeRewards(bob.address, await tokenUSDT.getAddress(), usdt(1))
      ).to.be.revertedWithCustomError(rewards, "OwnableUnauthorizedAccount");
    });
  });

  // ── setMinAmount / getMinAmount ──────────────────────────────────────────────
  describe("setMinAmount", function () {
    it("owner can update minimum amount", async function () {
      const { rewards, tokenUSDT, owner } = await deployFixture();
      const tokenAddr = await tokenUSDT.getAddress();

      await expect(rewards.connect(owner).setMinAmount(tokenAddr, usdt(5)))
        .to.emit(rewards, "MinAmountUpdated")
        .withArgs(tokenAddr, usdt(5));

      expect(await rewards.getMinAmount(tokenAddr)).to.equal(usdt(5));
    });

    it("enforces new minimum on buyCoffee", async function () {
      const { rewards, tokenUSDT, owner, alice, bob, approve } = await deployFixture();
      const tokenAddr = await tokenUSDT.getAddress();

      await rewards.connect(owner).setMinAmount(tokenAddr, usdt(10));
      await approve(alice, tokenUSDT, usdt(5));

      await expect(
        rewards.connect(alice).buyCoffee(bob.address, tokenAddr, usdt(5))
      ).to.be.revertedWith("Amount must be at least 1 USD");
    });

    it("reverts when minAmount is 0", async function () {
      const { rewards, tokenUSDT, owner } = await deployFixture();
      await expect(
        rewards.connect(owner).setMinAmount(await tokenUSDT.getAddress(), 0n)
      ).to.be.revertedWith("Min amount must be greater than 0");
    });

    it("reverts for non-owner", async function () {
      const { rewards, tokenUSDT, alice } = await deployFixture();
      await expect(
        rewards.connect(alice).setMinAmount(await tokenUSDT.getAddress(), usdt(5))
      ).to.be.revertedWithCustomError(rewards, "OwnableUnauthorizedAccount");
    });
  });

  // ── Ownership (Ownable2Step) ─────────────────────────────────────────────────
  describe("Ownership — Ownable2Step", function () {
    it("transferOwnership sets pendingOwner but does NOT change owner yet", async function () {
      const { rewards, owner, alice } = await deployFixture();
      await rewards.connect(owner).transferOwnership(alice.address);
      expect(await rewards.owner()).to.equal(owner.address);         // still old owner
      expect(await rewards.pendingOwner()).to.equal(alice.address);  // alice is pending
    });

    it("acceptOwnership transfers ownership and emits OwnerChanged", async function () {
      const { rewards, owner, alice } = await deployFixture();
      await rewards.connect(owner).transferOwnership(alice.address);

      await expect(rewards.connect(alice).acceptOwnership())
        .to.emit(rewards, "OwnerChanged")
        .withArgs(owner.address, alice.address);

      expect(await rewards.owner()).to.equal(alice.address);
      expect(await rewards.pendingOwner()).to.equal(ethers.ZeroAddress);
    });

    it("only pending owner can call acceptOwnership", async function () {
      const { rewards, owner, alice, bob } = await deployFixture();
      await rewards.connect(owner).transferOwnership(alice.address);

      await expect(
        rewards.connect(bob).acceptOwnership()
      ).to.be.revertedWithCustomError(rewards, "OwnableUnauthorizedAccount");
    });

    it("transferOwnership reverts for zero address", async function () {
      const { rewards, owner } = await deployFixture();
      await expect(
        rewards.connect(owner).transferOwnership(ethers.ZeroAddress)
      ).to.be.revertedWith("New owner cannot be zero address");
    });

    it("non-owner cannot initiate transferOwnership", async function () {
      const { rewards, alice, bob } = await deployFixture();
      await expect(
        rewards.connect(alice).transferOwnership(bob.address)
      ).to.be.revertedWithCustomError(rewards, "OwnableUnauthorizedAccount");
    });

    it("new owner can exercise owner-only functions after transfer", async function () {
      const { rewards, tokenUSDT, owner, alice, bob, approve } = await deployFixture();
      const tokenAddr = await tokenUSDT.getAddress();

      // Build some commission first
      await approve(alice, tokenUSDT, usdt(100));
      await rewards.connect(alice).buyCoffee(bob.address, tokenAddr, usdt(100));

      // Transfer ownership to alice
      await rewards.connect(owner).transferOwnership(alice.address);
      await rewards.connect(alice).acceptOwnership();

      // Alice should now be able to withdrawCommission
      await expect(rewards.connect(alice).withdrawCommission(tokenAddr))
        .to.emit(rewards, "OwnerCommissionWithdrawn");

      // Old owner can no longer call owner-only functions
      await expect(
        rewards.connect(owner).getCommission(tokenAddr)
      ).to.be.revertedWithCustomError(rewards, "OwnableUnauthorizedAccount");
    });
  });

  // ── Multi-token independence ─────────────────────────────────────────────────
  describe("Multi-token independence", function () {
    it("balances and commissions are tracked per token separately", async function () {
      const { rewards, tokenUSDT, tokenUSDC, owner, alice, bob, approve } = await deployFixture();
      const usdtAddr = await tokenUSDT.getAddress();
      const usdcAddr = await tokenUSDC.getAddress();

      await approve(alice, tokenUSDT, usdt(100));
      await approve(alice, tokenUSDC, usdc(200));

      await rewards.connect(alice).buyCoffee(bob.address, usdtAddr, usdt(100));
      await rewards.connect(alice).buyCoffee(bob.address, usdcAddr, usdc(200));

      expect(await rewards.connect(bob).getBalance(usdtAddr)).to.equal((usdt(100) * 90n) / 100n);
      expect(await rewards.connect(bob).getBalance(usdcAddr)).to.equal((usdc(200) * 90n) / 100n);

      expect(await rewards.connect(owner).getCommission(usdtAddr)).to.equal((usdt(100) * 10n) / 100n);
      expect(await rewards.connect(owner).getCommission(usdcAddr)).to.equal((usdc(200) * 10n) / 100n);
    });
  });

});
