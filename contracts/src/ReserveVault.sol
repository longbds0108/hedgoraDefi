// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title ReserveVault
/// @notice Holds each owner's stablecoin reserve, one ledger per token (USDC, EURC):
///         free balance (withdrawable any time) + per-policy allocations (spendable only by a protection).
/// @dev No admin can move funds. Supported tokens are fixed at construction. Funds leave only to their
///      owner (withdraw), to the single RepayExecutor bound once at deployment (spend), or, as the policy's
///      own executor tip, to whoever executed that policy's protection (payTip, called by the manager after the
///      repayment is verified and within the same allocation).
contract ReserveVault is ReentrancyGuard {
    using SafeERC20 for IERC20;

    address public immutable deployer;
    address public manager;
    address public executor;

    mapping(address token => bool) public supportedToken;
    mapping(address owner => mapping(address token => uint256)) public freeBalance;
    mapping(address owner => mapping(address token => uint256)) public allocatedBalance;
    mapping(uint256 policyId => uint256) public allocation;
    /// @notice The owner an allocation belongs to, fixed by its first allocate. Every later move must name the same owner.
    mapping(uint256 policyId => address) public allocationOwner;

    event Bound(address indexed manager, address indexed executor);
    event Deposited(address indexed owner, address indexed token, uint256 amount);
    event Withdrawn(address indexed owner, address indexed token, uint256 amount);
    event Allocated(address indexed owner, address indexed token, uint256 indexed policyId, uint256 amount);
    event Released(address indexed owner, address indexed token, uint256 indexed policyId, uint256 amount);
    event Spent(address indexed owner, address indexed token, uint256 indexed policyId, uint256 amount);
    event TipPaid(address indexed owner, address indexed token, uint256 indexed policyId, address to, uint256 amount);

    error AlreadyBound();
    error NotDeployer();
    error NotManager();
    error UnsupportedToken();
    error ZeroAmount();
    error InsufficientFree();
    error InsufficientAllocation();
    error ZeroAddress();
    error WrongOwner();

    modifier onlyManager() {
        if (msg.sender != manager) revert NotManager();
        _;
    }

    constructor(address[] memory tokens) {
        deployer = msg.sender;
        for (uint256 i; i < tokens.length; ++i) {
            if (tokens[i] == address(0)) revert ZeroAddress();
            supportedToken[tokens[i]] = true;
        }
    }

    /// @notice One-time wiring done by the deployer. Cannot be changed afterwards.
    function bind(address manager_, address executor_) external {
        if (msg.sender != deployer) revert NotDeployer();
        if (manager != address(0)) revert AlreadyBound();
        if (manager_ == address(0) || executor_ == address(0)) revert ZeroAddress();
        manager = manager_;
        executor = executor_;
        emit Bound(manager_, executor_);
    }

    // ---------------- owner actions ----------------

    function deposit(address token, uint256 amount) external nonReentrant {
        if (!supportedToken[token]) revert UnsupportedToken();
        if (amount == 0) revert ZeroAmount();
        IERC20 t = IERC20(token);
        uint256 before = t.balanceOf(address(this));
        t.safeTransferFrom(msg.sender, address(this), amount);
        uint256 received = t.balanceOf(address(this)) - before; // credit what actually arrived
        freeBalance[msg.sender][token] += received;
        emit Deposited(msg.sender, token, received);
    }

    function withdraw(address token, uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        uint256 free = freeBalance[msg.sender][token];
        if (free < amount) revert InsufficientFree();
        freeBalance[msg.sender][token] = free - amount;
        IERC20(token).safeTransfer(msg.sender, amount);
        emit Withdrawn(msg.sender, token, amount);
    }

    // ---------------- manager-only bookkeeping ----------------

    /// @notice Pulls `amount` from `owner` (who approved this vault, or signed a permit for it) and allocates what
    ///         actually arrived to `policyId` in one step. Manager-only: the manager passes its own caller as
    ///         `owner`, so it can only pull from the account that sent the transaction.
    /// @return received the amount credited, which is less than `amount` for a fee-on-transfer token
    function depositAndAllocate(address owner, address token, uint256 policyId, uint256 amount)
        external
        onlyManager
        nonReentrant
        returns (uint256 received)
    {
        if (!supportedToken[token]) revert UnsupportedToken();
        if (amount == 0) revert ZeroAmount();
        IERC20 t = IERC20(token);
        uint256 before = t.balanceOf(address(this));
        // slither-disable-next-line arbitrary-send-erc20 (manager-only; the manager passes its own msg.sender; tests: FundedPolicy.t.sol test_TopUp_CannotSpendSomeoneElsesApproval, test_DepositAndAllocate_IsManagerOnly)
        t.safeTransferFrom(owner, address(this), amount);
        received = t.balanceOf(address(this)) - before; // credit what actually arrived
        _claim(owner, policyId);
        allocatedBalance[owner][token] += received;
        allocation[policyId] += received;
        emit Deposited(owner, token, received);
        emit Allocated(owner, token, policyId, received);
    }

    function allocate(address owner, address token, uint256 policyId, uint256 amount)
        external
        onlyManager
        nonReentrant
    {
        uint256 free = freeBalance[owner][token];
        if (free < amount) revert InsufficientFree();
        _claim(owner, policyId);
        freeBalance[owner][token] = free - amount;
        allocatedBalance[owner][token] += amount;
        allocation[policyId] += amount;
        emit Allocated(owner, token, policyId, amount);
    }

    function release(address owner, address token, uint256 policyId, uint256 amount)
        external
        onlyManager
        nonReentrant
    {
        _checkOwner(owner, policyId);
        if (allocation[policyId] < amount) revert InsufficientAllocation();
        allocation[policyId] -= amount;
        allocatedBalance[owner][token] -= amount;
        freeBalance[owner][token] += amount;
        emit Released(owner, token, policyId, amount);
    }

    /// @notice Moves allocated funds to the bound RepayExecutor, never anywhere else.
    function spend(address owner, address token, uint256 policyId, uint256 amount) external onlyManager nonReentrant {
        _checkOwner(owner, policyId);
        if (allocation[policyId] < amount) revert InsufficientAllocation();
        allocation[policyId] -= amount;
        allocatedBalance[owner][token] -= amount;
        IERC20(token).safeTransfer(executor, amount);
        emit Spent(owner, token, policyId, amount);
    }

    /// @notice Pays a policy's executor tip out of that policy's allocation. Manager-only; the manager caps it.
    function payTip(address owner, address token, uint256 policyId, uint256 amount, address to)
        external
        onlyManager
        nonReentrant
    {
        if (to == address(0)) revert ZeroAddress();
        _checkOwner(owner, policyId);
        if (allocation[policyId] < amount) revert InsufficientAllocation();
        allocation[policyId] -= amount;
        allocatedBalance[owner][token] -= amount;
        IERC20(token).safeTransfer(to, amount);
        emit TipPaid(owner, token, policyId, to, amount);
    }

    /// @dev The first allocation of a policy fixes its owner. A policy id never changes owner.
    function _claim(address owner, uint256 policyId) internal {
        address current = allocationOwner[policyId];
        if (current == address(0)) allocationOwner[policyId] = owner;
        else if (current != owner) revert WrongOwner();
    }

    /// @dev A move of a funded policy must name the owner it was funded for. An unfunded id has no owner to check.
    function _checkOwner(address owner, uint256 policyId) internal view {
        address current = allocationOwner[policyId];
        if (current != address(0) && current != owner) revert WrongOwner();
    }
}
