// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {ILendingAdapter} from "./interfaces/ILendingAdapter.sol";
import {ReserveVault} from "./ReserveVault.sol";
import {RepayExecutor} from "./RepayExecutor.sol";

/// @title ProtectionManager
/// @notice Owners create bounded auto-repay policies for their lending positions. A keeper may trigger a
///         policy, but the contract alone computes the amount and re-checks every limit on-chain.
///
/// Roles
///  - Owner of a policy: create, update, pause, resume, revoke, change allocation.
///  - Keeper: executeProtection(id) only. Cannot choose the amount or the recipient.
///  - Admin: allowlist adapters and keepers, set the oracle freshness window (capped), emergency pause.
///           Cannot move any reserve: ReserveVault has no admin path to funds.
///
/// Repayment amount (all in the debt token, WAD maths for ratios):
///   hf      = collateralValue * lt / debt
///   desired = debt - collateralValue * lt / target          (rounds up, so the target is reached)
///   amount  = min(desired, debt, allocation, maxPerExecution, dailyLimit - spentToday)
contract ProtectionManager is Ownable2Step, Pausable, ReentrancyGuard {
    uint256 internal constant WAD = 1e18;
    uint256 public constant MAX_TARGET = 10e18;
    uint256 public constant MAX_ORACLE_AGE_CAP = 1 days;

    enum Status {
        None,
        Active,
        Paused,
        Revoked
    }

    /// @notice Why a policy cannot execute right now (None = executable).
    enum Skip {
        None,
        NotActive,
        Expired,
        Cooldown,
        AdapterDisabled,
        OwnerChanged,
        WrongToken,
        NoDebt,
        StalePrice,
        AboveTrigger,
        NothingToRepay
    }

    struct Params {
        address adapter;
        bytes32 positionId;
        uint256 trigger; // WAD, > 1e18
        uint256 target; // WAD, > trigger
        uint256 maxPerExecution; // debt-token units
        uint256 dailyLimit; // debt-token units, per UTC day
        uint32 cooldown; // seconds between executions
        uint64 expiry; // unix timestamp
    }

    struct Policy {
        address owner;
        address token; // debt token = reserve token (same-asset repayment, no FX)
        Status status;
        uint32 version;
        uint64 lastExecutedAt;
        uint64 spentDay; // UTC day index of spentToday
        uint256 spentToday;
        Params params;
    }

    struct Quote {
        Skip skip;
        uint256 hf;
        uint256 debt;
        uint256 desired;
        uint256 amount;
    }

    ReserveVault public immutable vault;
    RepayExecutor public executor;
    uint256 public maxOracleAge;
    uint256 public nextPolicyId = 1;

    mapping(address => bool) public isKeeper;
    mapping(address => bool) public isAdapter;
    mapping(uint256 => Policy) private _policies;
    mapping(address => uint256[]) private _ownerPolicies;
    /// @notice adapter => positionId => live (non-revoked) policy id, 0 if none
    mapping(address => mapping(bytes32 => uint256)) public livePolicyOf;

    event ExecutorBound(address indexed executor);
    event KeeperSet(address indexed keeper, bool allowed);
    event AdapterSet(address indexed adapter, bool allowed);
    event MaxOracleAgeSet(uint256 maxAge);
    event PolicyCreated(
        uint256 indexed id, address indexed owner, address indexed adapter, bytes32 positionId, address token
    );
    event PolicyUpdated(uint256 indexed id, uint32 version);
    event PolicyStatusChanged(uint256 indexed id, Status status);
    event AllocationChanged(uint256 indexed id, uint256 allocation);
    event ProtectionExecuted(
        uint256 indexed id,
        address indexed keeper,
        address indexed token,
        uint256 amount,
        uint256 hfBefore,
        uint256 hfAfter,
        uint256 debtBefore,
        uint256 debtAfter
    );

    error NotKeeper();
    error NotPolicyOwner();
    error InvalidParams(string reason);
    error NotPositionOwner();
    error UnsupportedToken();
    error PositionAlreadyProtected(uint256 policyId);
    error BadStatus(Status status);
    error NotExecutable(Skip reason);
    error HfNotImproved(uint256 before, uint256 afterHf);
    error ExecutorAlreadyBound();
    error ExecutorMismatch();
    error ExecutorNotBound();

    modifier onlyKeeper() {
        if (!isKeeper[msg.sender]) revert NotKeeper();
        _;
    }

    constructor(ReserveVault vault_, address admin, uint256 maxOracleAge_) Ownable(admin) {
        vault = vault_;
        _setMaxOracleAge(maxOracleAge_);
    }

    // ======================= admin =======================

    function bindExecutor(RepayExecutor executor_) external onlyOwner {
        if (address(executor) != address(0)) revert ExecutorAlreadyBound();
        if (executor_.manager() != address(this)) revert ExecutorMismatch();
        executor = executor_;
        emit ExecutorBound(address(executor_));
    }

    function setKeeper(address keeper, bool allowed) external onlyOwner {
        isKeeper[keeper] = allowed;
        emit KeeperSet(keeper, allowed);
    }

    function setAdapter(address adapter, bool allowed) external onlyOwner {
        isAdapter[adapter] = allowed;
        emit AdapterSet(adapter, allowed);
    }

    function setMaxOracleAge(uint256 maxAge) external onlyOwner {
        _setMaxOracleAge(maxAge);
    }

    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    function _setMaxOracleAge(uint256 maxAge) internal {
        if (maxAge == 0 || maxAge > MAX_ORACLE_AGE_CAP) revert InvalidParams("oracle age");
        maxOracleAge = maxAge;
        emit MaxOracleAgeSet(maxAge);
    }

    // ======================= owner =======================

    function createPolicy(Params calldata p, uint256 allocationAmount)
        external
        whenNotPaused
        nonReentrant
        returns (uint256 id)
    {
        _validate(p);
        ILendingAdapter.PositionState memory s = ILendingAdapter(p.adapter).positionState(p.positionId);
        if (s.owner != msg.sender) revert NotPositionOwner();
        if (!vault.supportedToken(s.debtToken)) revert UnsupportedToken();
        uint256 existing = livePolicyOf[p.adapter][p.positionId];
        if (existing != 0) revert PositionAlreadyProtected(existing);

        id = nextPolicyId++;
        Policy storage pol = _policies[id];
        pol.owner = msg.sender;
        pol.token = s.debtToken;
        pol.status = Status.Active;
        pol.version = 1;
        pol.params = p;
        livePolicyOf[p.adapter][p.positionId] = id;
        _ownerPolicies[msg.sender].push(id);

        emit PolicyCreated(id, msg.sender, p.adapter, p.positionId, s.debtToken);
        if (allocationAmount > 0) {
            vault.allocate(msg.sender, s.debtToken, id, allocationAmount);
            emit AllocationChanged(id, vault.allocation(id));
        }
    }

    /// @notice Changes limits. The adapter and position cannot change (create a new policy for that).
    function updatePolicy(uint256 id, Params calldata p) external {
        Policy storage pol = _ownedLive(id);
        if (p.adapter != pol.params.adapter || p.positionId != pol.params.positionId) {
            revert InvalidParams("position");
        }
        _validate(p);
        pol.params = p;
        pol.version += 1;
        emit PolicyUpdated(id, pol.version);
    }

    function pausePolicy(uint256 id) external {
        Policy storage pol = _owned(id);
        if (pol.status != Status.Active) revert BadStatus(pol.status);
        pol.status = Status.Paused;
        emit PolicyStatusChanged(id, Status.Paused);
    }

    function resumePolicy(uint256 id) external whenNotPaused {
        Policy storage pol = _owned(id);
        if (pol.status != Status.Paused) revert BadStatus(pol.status);
        if (block.timestamp >= pol.params.expiry) revert InvalidParams("expired");
        pol.status = Status.Active;
        emit PolicyStatusChanged(id, Status.Active);
    }

    /// @notice Ends the policy and returns its whole allocation to the owner's free balance.
    function revokePolicy(uint256 id) external nonReentrant {
        Policy storage pol = _ownedLive(id);
        pol.status = Status.Revoked;
        delete livePolicyOf[pol.params.adapter][pol.params.positionId];
        uint256 left = vault.allocation(id);
        if (left > 0) vault.release(pol.owner, pol.token, id, left);
        emit PolicyStatusChanged(id, Status.Revoked);
        emit AllocationChanged(id, 0);
    }

    function increaseAllocation(uint256 id, uint256 amount) external nonReentrant {
        Policy storage pol = _ownedLive(id);
        vault.allocate(pol.owner, pol.token, id, amount);
        emit AllocationChanged(id, vault.allocation(id));
    }

    function decreaseAllocation(uint256 id, uint256 amount) external nonReentrant {
        Policy storage pol = _ownedLive(id);
        vault.release(pol.owner, pol.token, id, amount);
        emit AllocationChanged(id, vault.allocation(id));
    }

    // ======================= keeper =======================

    function executeProtection(uint256 id) external onlyKeeper whenNotPaused nonReentrant returns (uint256 amount) {
        if (address(executor) == address(0)) revert ExecutorNotBound();
        Policy storage pol = _policies[id];
        if (pol.status != Status.Active) revert NotExecutable(Skip.NotActive);
        ILendingAdapter adapter = ILendingAdapter(pol.params.adapter);
        ILendingAdapter.PositionState memory s = adapter.positionState(pol.params.positionId);
        Quote memory q = _quote(id, pol, s);
        if (q.skip != Skip.None) revert NotExecutable(q.skip);
        amount = q.amount;

        // effects
        uint64 today = uint64(block.timestamp / 1 days);
        if (pol.spentDay != today) {
            pol.spentDay = today;
            pol.spentToday = 0;
        }
        pol.spentToday += amount;
        pol.lastExecutedAt = uint64(block.timestamp);

        // interactions: reserve -> executor -> adapter -> market, then verify on the market
        vault.spend(pol.owner, pol.token, id, amount);
        uint256 debtAfter = executor.repay(adapter, pol.params.positionId, pol.token, amount);
        uint256 hfAfter = _hf(adapter.positionState(pol.params.positionId));
        if (hfAfter <= q.hf) revert HfNotImproved(q.hf, hfAfter);

        emit ProtectionExecuted(id, msg.sender, pol.token, amount, q.hf, hfAfter, q.debt, debtAfter);
        emit AllocationChanged(id, vault.allocation(id));
    }

    // ======================= views =======================

    /// @notice What executeProtection would do now. Used by the keeper and the app to explain skips.
    function quote(uint256 id) external view returns (Quote memory) {
        Policy storage pol = _policies[id];
        if (pol.status == Status.None) return Quote(Skip.NotActive, 0, 0, 0, 0);
        return _quote(id, pol, ILendingAdapter(pol.params.adapter).positionState(pol.params.positionId));
    }

    function policy(uint256 id) external view returns (Policy memory) {
        return _policies[id];
    }

    function policiesOf(address owner_) external view returns (uint256[] memory) {
        return _ownerPolicies[owner_];
    }

    function remainingDaily(uint256 id) public view returns (uint256) {
        Policy storage pol = _policies[id];
        uint256 spent = pol.spentDay == uint64(block.timestamp / 1 days) ? pol.spentToday : 0;
        return pol.params.dailyLimit > spent ? pol.params.dailyLimit - spent : 0;
    }

    // ======================= internal =======================

    function _quote(uint256 id, Policy storage pol, ILendingAdapter.PositionState memory s)
        internal
        view
        returns (Quote memory q)
    {
        Params storage p = pol.params;
        q.debt = s.debt;
        if (pol.status != Status.Active) return _skip(q, Skip.NotActive);
        if (block.timestamp >= p.expiry) return _skip(q, Skip.Expired);
        if (pol.lastExecutedAt != 0 && block.timestamp < uint256(pol.lastExecutedAt) + p.cooldown) {
            return _skip(q, Skip.Cooldown);
        }
        if (!isAdapter[p.adapter]) return _skip(q, Skip.AdapterDisabled);
        if (s.owner != pol.owner) return _skip(q, Skip.OwnerChanged);
        if (s.debtToken != pol.token) return _skip(q, Skip.WrongToken);
        if (s.debt == 0) return _skip(q, Skip.NoDebt);
        if (s.priceUpdatedAt > block.timestamp || block.timestamp - s.priceUpdatedAt > maxOracleAge) {
            return _skip(q, Skip.StalePrice);
        }

        q.hf = _hf(s);
        if (q.hf > p.trigger) return _skip(q, Skip.AboveTrigger);

        uint256 maxDebtAtTarget = (s.collateralValue * s.lt) / p.target;
        q.desired = s.debt > maxDebtAtTarget ? s.debt - maxDebtAtTarget : 0;

        uint256 amount = q.desired;
        amount = _min(amount, s.debt);
        amount = _min(amount, vault.allocation(id));
        amount = _min(amount, p.maxPerExecution);
        amount = _min(amount, remainingDaily(id));
        q.amount = amount;
        if (amount == 0) q.skip = Skip.NothingToRepay;
    }

    function _skip(Quote memory q, Skip reason) private pure returns (Quote memory) {
        q.skip = reason;
        return q;
    }

    function _hf(ILendingAdapter.PositionState memory s) internal pure returns (uint256) {
        if (s.debt == 0) return type(uint256).max;
        return (s.collateralValue * s.lt) / s.debt;
    }

    function _validate(Params calldata p) internal view {
        if (!isAdapter[p.adapter]) revert InvalidParams("adapter");
        if (p.trigger <= WAD) revert InvalidParams("trigger");
        if (p.target <= p.trigger || p.target > MAX_TARGET) revert InvalidParams("target");
        if (p.maxPerExecution == 0) revert InvalidParams("maxPerExecution");
        if (p.dailyLimit < p.maxPerExecution) revert InvalidParams("dailyLimit");
        if (p.expiry <= block.timestamp) revert InvalidParams("expiry");
    }

    function _owned(uint256 id) internal view returns (Policy storage pol) {
        pol = _policies[id];
        if (pol.owner != msg.sender) revert NotPolicyOwner();
    }

    function _ownedLive(uint256 id) internal view returns (Policy storage pol) {
        pol = _owned(id);
        if (pol.status != Status.Active && pol.status != Status.Paused) revert BadStatus(pol.status);
    }

    function _min(uint256 a, uint256 b) private pure returns (uint256) {
        return a < b ? a : b;
    }
}
