// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/access/Ownable2Step.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/**
 * @title TestHamonisRewards
 * @dev Identical to HamonisRewards but accepts token addresses in constructor.
 *      Used for local testing with MockERC20 tokens only.
 *      DO NOT deploy to mainnet — use HamonisRewards.sol instead.
 */
contract TestHamonisRewards is Ownable2Step, ReentrancyGuard {

    address public immutable USDT;
    address public immutable USDC;
    address public immutable DAI;

    uint256 public constant FEE_PERCENT = 10;

    mapping(address => uint256) private _minAmount;
    mapping(address => mapping(address => uint256)) private _balances;
    mapping(address => uint256) private _commission;

    event CoffeeSent(
        address indexed sender,
        address indexed recipient,
        address indexed token,
        uint256 grossAmount,
        uint256 netAmount,
        uint256 commission
    );
    event Withdrawn(address indexed user, address indexed token, uint256 amount);
    event Deposited(address indexed depositor, address indexed token, uint256 amount);
    event OwnerCommissionWithdrawn(address indexed token, uint256 amount);
    event MinAmountUpdated(address indexed token, uint256 newMinAmount);
    event RewardsDistributed(address indexed recipient, address indexed token, uint256 amount);
    event OwnerChanged(address indexed oldOwner, address indexed newOwner);

    constructor(address usdt, address usdc, address dai) Ownable(msg.sender) {
        USDT = usdt;
        USDC = usdc;
        DAI  = dai;

        _minAmount[usdt] = 1_000_000;   // 1 USDT — 6 decimals
        _minAmount[usdc] = 1_000_000;   // 1 USDC — 6 decimals
        _minAmount[dai]  = 1 ether;     // 1 DAI  — 18 decimals
    }

    modifier validToken(address token) {
        require(
            token == USDT || token == USDC || token == DAI,
            "HamonisRewards: unsupported token"
        );
        _;
    }

    // ─── Ownership ────────────────────────────────────────────────────────────

    /**
     * @dev Step 1: current owner nominates a new owner.
     *      The nominee must call acceptOwnership() to complete the transfer.
     *      Emits OwnerChanged only after acceptance (see _transferOwnership override).
     */
    function transferOwnership(address newOwner)
        public override onlyOwner
    {
        require(newOwner != address(0), "New owner cannot be zero address");
        super.transferOwnership(newOwner);  // sets pendingOwner, emits OZ event
    }

    /**
     * @dev Step 2: pending owner accepts and finalises the transfer.
     *      Emits our custom OwnerChanged event.
     */
    function acceptOwnership() public override {
        address oldOwner = owner();
        super.acceptOwnership();            // validates caller, sets new owner
        emit OwnerChanged(oldOwner, owner());
    }

    // ─── Core logic ───────────────────────────────────────────────────────────

    function buyCoffee(address recipient, address token, uint256 amount)
        external nonReentrant validToken(token)
    {
        require(recipient != address(0),     "Invalid recipient");
        require(recipient != msg.sender,     "Cannot send to yourself");
        require(amount >= _minAmount[token], "Amount must be at least 1 USD");

        bool ok = IERC20(token).transferFrom(msg.sender, address(this), amount);
        require(ok, "Transfer failed");

        uint256 commission = (amount * FEE_PERCENT) / 100;
        uint256 netAmount  = amount - commission;

        _balances[recipient][token] += netAmount;
        _commission[token]          += commission;

        emit CoffeeSent(msg.sender, recipient, token, amount, netAmount, commission);
    }

    function deposit(address token, uint256 amount)
        external nonReentrant validToken(token)
    {
        require(amount > 0, "Amount must be greater than 0");

        bool ok = IERC20(token).transferFrom(msg.sender, address(this), amount);
        require(ok, "Transfer failed");

        _commission[token] += amount;

        emit Deposited(msg.sender, token, amount);
    }

    function getBalance(address token)
        external view validToken(token) returns (uint256)
    {
        return _balances[msg.sender][token];
    }

    function withdraw(address token) external nonReentrant validToken(token) {
        uint256 balance = _balances[msg.sender][token];
        require(balance > 0, "Nothing to withdraw");

        _balances[msg.sender][token] = 0;

        bool ok = IERC20(token).transfer(msg.sender, balance);
        require(ok, "Transfer failed");

        emit Withdrawn(msg.sender, token, balance);
    }

    function withdrawCommission(address token)
        external onlyOwner nonReentrant validToken(token)
    {
        uint256 amount = _commission[token];
        require(amount > 0, "No commission to withdraw");

        _commission[token] = 0;

        bool ok = IERC20(token).transfer(owner(), amount);
        require(ok, "Commission transfer failed");

        emit OwnerCommissionWithdrawn(token, amount);
    }

    function getCommission(address token)
        external view onlyOwner validToken(token) returns (uint256)
    {
        return _commission[token];
    }

    function distributeRewards(address recipient, address token, uint256 amount)
        external onlyOwner nonReentrant validToken(token)
    {
        require(recipient != address(0),      "Invalid recipient");
        require(amount > 0,                   "Amount must be greater than 0");
        require(amount <= _commission[token], "Insufficient commission balance");

        _commission[token] -= amount;

        bool ok = IERC20(token).transfer(recipient, amount);
        require(ok, "Transfer failed");

        emit RewardsDistributed(recipient, token, amount);
    }

    function setMinAmount(address token, uint256 minAmount)
        external onlyOwner validToken(token)
    {
        require(minAmount > 0, "Min amount must be greater than 0");
        _minAmount[token] = minAmount;
        emit MinAmountUpdated(token, minAmount);
    }

    function getMinAmount(address token)
        external view validToken(token) returns (uint256)
    {
        return _minAmount[token];
    }
}
