// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/access/Ownable2Step.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/**
 * @title HamonisRewards
 * @notice Accepts USDT, USDC, and DAI payments (ERC-20).
 *         10% fee is held for the owner on every buyCoffee.
 *         Each user can check and withdraw only their own balance.
 *         Owner can withdraw accumulated commission at any time.
 *         Owner can distribute rewards to recipients from commission balance.
 *         Anyone can deposit directly into the commission pool (no fee).
 *         Minimum send amount is 1 USD equivalent per token.
 *         Ownership transfer is two-step: nominee must call acceptOwnership().
 */
contract HamonisRewards is Ownable2Step, ReentrancyGuard {

    // ── Token addresses (Ethereum Mainnet) ─────────────────────────────────
    address public constant USDT = 0xdAC17F958D2ee523a2206206994597C13D831ec7;
    address public constant USDC = 0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48;
    address public constant DAI  = 0x6B175474E89094C44Da98b954EedeAC495271d0F;

    uint256 public constant FEE_PERCENT = 10;

    // token address => minimum amount (1 USD equivalent in token decimals)
    mapping(address => uint256) private _minAmount;

    // user address => token address => balance after fee
    mapping(address => mapping(address => uint256)) private _balances;

    // token address => total commission accumulated for owner
    mapping(address => uint256) private _commission;

    // ── Events ──────────────────────────────────────────────────────────────
    event CoffeeSent(
        address indexed sender,
        address indexed recipient,
        address indexed token,
        uint256 grossAmount,
        uint256 netAmount,
        uint256 commission
    );

    event Withdrawn(
        address indexed user,
        address indexed token,
        uint256 amount
    );

    event Deposited(
        address indexed depositor,
        address indexed token,
        uint256 amount
    );

    event OwnerCommissionWithdrawn(
        address indexed token,
        uint256 amount
    );

    event MinAmountUpdated(
        address indexed token,
        uint256 newMinAmount
    );

    event RewardsDistributed(
        address indexed recipient,
        address indexed token,
        uint256 amount
    );

    event OwnerChanged(
        address indexed oldOwner,
        address indexed newOwner
    );

    // ── Constructor ─────────────────────────────────────────────────────────
    constructor() Ownable(msg.sender) {
        // 1 USD equivalent per token
        _minAmount[USDT] = 1_000_000;   // 1 USDT — 6 decimals
        _minAmount[USDC] = 1_000_000;   // 1 USDC — 6 decimals
        _minAmount[DAI]  = 1 ether;     // 1 DAI  — 18 decimals (1e18)
    }

    // ── Modifiers ───────────────────────────────────────────────────────────
    modifier validToken(address token) {
        require(
            token == USDT || token == USDC || token == DAI,
            "HamonisRewards: unsupported token"
        );
        _;
    }

    // ── Ownership ────────────────────────────────────────────────────────────

    /**
     * @notice Step 1: current owner nominates a new owner.
     *         The nominee must call acceptOwnership() to complete the transfer.
     *         Prevents accidental loss of ownership from a typo in the address.
     * @param newOwner  Address of the nominated new owner
     */
    function transferOwnership(address newOwner)
        public override onlyOwner
    {
        require(newOwner != address(0), "New owner cannot be zero address");
        super.transferOwnership(newOwner); // sets pendingOwner internally
    }

    /**
     * @notice Step 2: pending owner accepts and finalises the transfer.
     *         Emits OwnerChanged once ownership is confirmed.
     */
    function acceptOwnership() public override {
        address oldOwner = owner();
        super.acceptOwnership();           // validates caller, sets new owner
        emit OwnerChanged(oldOwner, owner());
    }

    // ── External Functions ──────────────────────────────────────────────────

    /**
     * @notice Send a coffee tip from sender to recipient.
     *         Sender must approve this contract for `amount` of `token` first.
     *         Minimum amount is 1 USD equivalent for each token.
     * @param recipient  The address receiving the coffee tip
     * @param token      Token address: USDT, USDC, or DAI
     * @param amount     Gross amount in token's smallest unit (e.g. 5 USDC = 5_000_000)
     */
    function buyCoffee(
        address recipient,
        address token,
        uint256 amount
    ) external nonReentrant validToken(token) {
        require(recipient != address(0),     "Invalid recipient");
        require(recipient != msg.sender,     "Cannot send to yourself");
        require(amount >= _minAmount[token], "Amount must be at least 1 USD");

        bool ok = IERC20(token).transferFrom(msg.sender, address(this), amount);
        require(ok, "Transfer failed");

        uint256 commission = (amount * FEE_PERCENT) / 100;
        uint256 net        = amount - commission;

        _balances[recipient][token] += net;
        _commission[token]          += commission;

        emit CoffeeSent(msg.sender, recipient, token, amount, net, commission);
    }

    /**
     * @notice Deposit tokens directly into the commission pool.
     *         Open to anyone — full amount is added with no fee deducted.
     * @param token   Token address: USDT, USDC, or DAI
     * @param amount  Amount to deposit in token's smallest unit
     */
    function deposit(
        address token,
        uint256 amount
    ) external nonReentrant validToken(token) {
        require(amount > 0, "Amount must be greater than 0");

        bool ok = IERC20(token).transferFrom(msg.sender, address(this), amount);
        require(ok, "Transfer failed");

        _commission[token] += amount;

        emit Deposited(msg.sender, token, amount);
    }

    /**
     * @notice Check your own token balance held in this contract.
     *         Only msg.sender can see their own balance.
     * @param token  Token address: USDT, USDC, or DAI
     * @return       Balance in token's smallest unit
     */
    function getBalance(address token)
        external
        view
        validToken(token)
        returns (uint256)
    {
        return _balances[msg.sender][token];
    }

    /**
     * @notice Withdraw your full balance of a chosen token.
     *         10% was already deducted at deposit — you receive 100% of your balance.
     * @param token  Token address: USDT, USDC, or DAI
     */
    function withdraw(address token)
        external
        nonReentrant
        validToken(token)
    {
        uint256 balance = _balances[msg.sender][token];
        require(balance > 0, "Nothing to withdraw");

        _balances[msg.sender][token] = 0;

        bool ok = IERC20(token).transfer(msg.sender, balance);
        require(ok, "Transfer failed");

        emit Withdrawn(msg.sender, token, balance);
    }

    /**
     * @notice Owner-only: withdraw accumulated commission for a specific token.
     * @param token  Token address: USDT, USDC, or DAI
     */
    function withdrawCommission(address token)
        external
        onlyOwner
        nonReentrant
        validToken(token)
    {
        uint256 amount = _commission[token];
        require(amount > 0, "No commission to withdraw");

        _commission[token] = 0;

        bool ok = IERC20(token).transfer(owner(), amount);
        require(ok, "Commission transfer failed");

        emit OwnerCommissionWithdrawn(token, amount);
    }

    /**
     * @notice Owner-only: view accumulated commission for a token.
     * @param token  Token address: USDT, USDC, or DAI
     * @return       Commission balance in token's smallest unit
     */
    function getCommission(address token)
        external
        view
        onlyOwner
        validToken(token)
        returns (uint256)
    {
        return _commission[token];
    }

    /**
     * @notice Owner-only: distribute rewards to a recipient from commission balance.
     *         Deducts from accumulated commission and transfers to recipient.
     * @param recipient  The address receiving the rewards
     * @param token      Token address: USDT, USDC, or DAI
     * @param amount     Amount to distribute in token's smallest unit
     */
    function distributeRewards(
        address recipient,
        address token,
        uint256 amount
    ) external onlyOwner nonReentrant validToken(token) {
        require(recipient != address(0),      "Invalid recipient");
        require(amount > 0,                   "Amount must be greater than 0");
        require(amount <= _commission[token], "Insufficient commission balance");

        _commission[token] -= amount;

        bool ok = IERC20(token).transfer(recipient, amount);
        require(ok, "Transfer failed");

        emit RewardsDistributed(recipient, token, amount);
    }

    /**
     * @notice Owner-only: update the minimum send amount for a token.
     * @param token      Token address: USDT, USDC, or DAI
     * @param minAmount  New minimum in token's smallest unit
     */
    function setMinAmount(address token, uint256 minAmount)
        external
        onlyOwner
        validToken(token)
    {
        require(minAmount > 0, "Min amount must be greater than 0");
        _minAmount[token] = minAmount;
        emit MinAmountUpdated(token, minAmount);
    }

    /**
     * @notice View the minimum send amount for a token.
     * @param token  Token address: USDT, USDC, or DAI
     * @return       Minimum amount in token's smallest unit
     */
    function getMinAmount(address token)
        external
        view
        validToken(token)
        returns (uint256)
    {
        return _minAmount[token];
    }
}
