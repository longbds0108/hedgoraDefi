// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Permit.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ILendingAdapter} from "./interfaces/ILendingAdapter.sol";
import {AggregatorV3Interface} from "./interfaces/AggregatorV3Interface.sol";
import {IPriceUpdatable} from "./interfaces/IPriceUpdatable.sol";
import {ReserveVault} from "./ReserveVault.sol";
import {RepayExecutor} from "./RepayExecutor.sol";

/// @title ProtectionManager
/// @notice Owners create bounded auto-repay policies for their lending positions. A keeper may trigger a
///         policy, but the contract alone computes the amount and re-checks every limit on-chain.
///
/// Roles
///  - Owner of a policy: create, update, pause, resume, revoke, change allocation. A policy can be funded from the
///    owner's free balance in the vault (createPolicy, increaseAllocation) or straight from the wallet in one
///    transaction (createPolicyWithDeposit, topUpPolicy, or their ...Permit variants); either way the owner approves
///    or permits the ReserveVault, never this contract. previewPolicy shows what given terms would do.
///  - Anyone: executeProtection(id, expectedVersion). Execution is permissionless by default: the caller cannot
///    choose the amount, the recipient or any limit. A policy may opt into keeperOnly, then only allowlisted keepers.
///    The caller may earn the policy's optional tip, paid from the same allocation after the repayment.
///    expectedVersion is the policy version the caller read when it decided to execute; if the owner changed the
///    policy since (updatePolicy bumps the version), the call reverts VersionChanged instead of running on terms
///    the caller never saw.
///    executeProtectionWithPrice(id, expectedVersion, update) first hands a signed price update (e.g. Stork) to the
///    policy's allowlisted adapter, which verifies it, then executes exactly like executeProtection.
///  - Admin: allowlist adapters and keepers, set the oracle freshness window (capped), emergency pause.
///           Cannot move any reserve: ReserveVault has no admin path to funds.
///           Adapter changes (enable and disable) and the oracle window go through a 24-hour timelock:
///           queue, wait ADMIN_DELAY, execute (or cancel). Owners see the queued change on-chain and can
///           pausePolicy / revokePolicy at once if they disagree. The adapters passed to the constructor are
///           enabled at deployment, before any policy can exist.
///           pause() blocks only what adds exposure (createPolicy*, topUpPolicy*, resumePolicy,
///           increaseAllocation). Each pause lasts at most PAUSE_DURATION (7 days). After a pause ends (it
///           expires or the admin calls unpause()), the next pause is possible only PAUSE_COOLDOWN (30 days) later,
///           so in any 37 days at most 7 are paused (about 19 %). It never blocks executeProtection, revokePolicy,
///           decreaseAllocation or a withdrawal from the vault.
///
/// Repayment amount (all in the debt token, WAD maths for ratios):
///   hf      = collateralValue * lt / debt
///   desired = debt - collateralValue * lt / target          (rounds up, so the target is reached)
///   budget  = min(allocation, maxPerExecution, dailyLimit - spentToday)
///   amount  = min(desired, debt, budget)
///   tip     = min(max(amount * tipBps / 10_000, MIN_TIP), tipMax, amount)   (0 when tipBps == 0)
///   if amount + tip > budget: amount = budget - tip(budget), tip = tip(amount)   (tip never breaks a cap)
///   The tip grows with the amount, so tip(amount) <= tip(budget) and amount + tip <= budget always holds.
///   A repayment below minRepay(token) (2 whole units of the debt token) is refused (Skip.RepayTooSmall) unless it
///   pays off the whole remaining debt. The budget must leave at least minRepay(token) after the tip is taken out:
///   maxPerExecution - tip(maxPerExecution) >= minRepay(token) (Morpho's and the web form's rule, see _validateAmounts). From 2 units of a
///   6-dp stablecoin up, MIN_TIP is at most 0.5 % of the repayment, so the tip is at most MAX_TIP_BPS of any
///   repayment, including a final payoff smaller than 2 units.
contract ProtectionManager is Ownable2Step, ReentrancyGuard {
    uint256 internal constant WAD = 1e18;
    uint256 public constant MAX_TARGET = 10e18;
    /// @notice Largest maxOracleAge the admin may set: 1 hour (was 1 day). The deploy default is 15 minutes.
    uint256 public constant MAX_ORACLE_AGE_CAP = 1 hours;
    /// @notice Default largest allowed gap between the primary and reference price (two-source check): 2 %.
    uint256 public constant DEFAULT_MAX_DEVIATION_BPS = 200;
    /// @notice Cap on the deviation the admin may set: 10 %.
    uint256 public constant MAX_DEVIATION_BPS_CAP = 1000;
    /// @notice Highest executor tip a policy may set: 0.5 % of the repayment.
    uint16 public constant MAX_TIP_BPS = 50;
    /// @notice Smallest tip a policy that offers one pays: 0.01 of a 6-dp stablecoin (USDC, EURC), about 1.4x the
    ///         measured gas of a permissionless execution on Arc Testnet (0.0072688 USDC, apps/web/lib/tip.ts).
    ///         A policy with tipBps > 0 must allow at least this much (tipMax >= MIN_TIP).
    uint256 public constant MIN_TIP = 10_000;
    /// @notice Wait between queueing an adapter or oracle-window change and executing it.
    uint256 public constant ADMIN_DELAY = 24 hours;
    /// @notice A queued change not executed within this window after it is ready expires (queue it again).
    uint256 public constant ADMIN_GRACE = 14 days;
    /// @notice Each admin pause ends by itself after this long. The admin can pause again afterwards.
    uint256 public constant PAUSE_DURATION = 7 days;
    /// @notice Smallest gap between the scheduled end of a pause and the next pause. An early unpause() does not
    ///         shorten it: the cooldown runs from the end the pause was scheduled for. With PAUSE_DURATION, at most
    ///         7 of every 37 days are paused.
    uint256 public constant PAUSE_COOLDOWN = 30 days;
    /// @notice Smallest repayment, in whole units of the debt token (minRepay(token) = 2 * 10**decimals). A smaller
    ///         repayment is allowed only when it clears the whole remaining debt.
    uint256 public constant MIN_REPAY_UNITS = 2;
    /// @notice Length of the rolling spending window: the sum of repayments and tips in the last WINDOW seconds stays
    ///         within dailyLimit (v5.x: a rolling 24-hour window, replacing the reset at 00:00 UTC).
    uint256 public constant WINDOW = 1 days;
    /// @notice Shortest cooldown a policy may set (60 s). A payoff is exempt from it: a repayment of the whole remaining
    ///         debt in one transaction (owner decision, 2026-12-22). Every other repayment waits for the cooldown.
    uint256 public constant MIN_COOLDOWN = 60;
    /// @notice Gas used by one permissionless execution, measured at 290,752 (apps/web/lib/tip.ts). The tip floor is
    ///         priced from this, with a margin.
    uint256 public constant EXECUTION_GAS_ESTIMATE = 300_000;
    /// @notice Default margin over the gas estimate for the tip floor: 1.4x, as the 0.01 floor it replaces.
    uint256 public constant DEFAULT_GAS_TIP_MULTIPLIER_BPS = 14_000;
    /// @notice Bounds on the gas tip multiplier the admin may set (timelocked): 1x to 3x.
    uint256 public constant MIN_GAS_TIP_MULTIPLIER_BPS = 10_000;
    uint256 public constant MAX_GAS_TIP_MULTIPLIER_BPS = 30_000;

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
        NothingToRepay,
        RepayTooSmall,
        OracleDeviation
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
        uint16 tipBps; // executor tip, basis points of the repayment, <= MAX_TIP_BPS (0 = no tip)
        uint256 tipMax; // absolute cap on the tip, debt-token units; >= MIN_TIP when tipBps > 0
        bool keeperOnly; // true: only allowlisted keepers may execute; false (default): anyone
    }

    struct Policy {
        address owner;
        address token; // debt token = reserve token (same-asset repayment, no FX)
        Status status;
        uint32 version;
        uint64 lastExecutedAt;
        uint64 spendHead; // index of the oldest spend still inside the rolling window (see _spends)
        uint256 spentWindow; // sum of the spends from _spends[spendHead..] (repayments and tips), in debt-token units
        Params params;
    }

    /// @notice The two price sources of one lending adapter. primary: the feed the market prices with (its collateral
    ///         value is what the adapter reports). reference: a second, independent feed for the same price.
    struct PriceSources {
        AggregatorV3Interface primary;
        AggregatorV3Interface refFeed;
    }

    /// @dev Result of the two-source check (_oracle). feed = 0 for an adapter without sources.
    struct Oracle {
        Skip skip;
        address feed;
        bool referenceUsed;
        uint256 num; // refFeed price, when referenceUsed
        uint256 den; // primary price, when referenceUsed
        uint256 deviationBps;
    }

    struct Quote {
        Skip skip;
        uint256 hf;
        uint256 debt;
        uint256 desired;
        uint256 amount; // repayment
        uint256 tip; // paid to the caller, on top of amount, inside the same caps
    }

    /// @notice What a policy with given terms would do (previewPolicy). Adapters report collateral value, not a unit
    ///         price, so prices are ratios of the current collateral price, WAD: 0.8e18 means 20 % below today's
    ///         price. Multiply by the current price to show one.
    struct Preview {
        uint256 hf; // current health factor, WAD (type(uint256).max without debt)
        uint256 debt;
        uint256 collateralValue; // in the debt token
        uint256 priceUpdatedAt;
        uint256 triggerPriceRatio; // collateral price at which the HF reaches the trigger
        uint256 liquidationPriceRatio; // collateral price at which the HF reaches 1.0, today
        uint256 repayAtTrigger; // repayment made when the trigger is reached (now, if already at or below it)
        uint256 tipAtTrigger; // tip paid on top of that repayment
        uint256 hfAfter; // health factor right after that repayment
        uint256 liquidationPriceRatioAfter; // collateral price at which the HF reaches 1.0 after that repayment
        Skip skipAtTrigger; // None, NothingToRepay or RepayTooSmall: why nothing would be repaid at the trigger
    }

    ReserveVault public immutable vault;
    RepayExecutor public executor;
    uint256 public maxOracleAge;
    /// @notice adapter => its two price sources (see _oracle). Both zero = the adapter's own freshness only.
    mapping(address => PriceSources) public priceSources;
    /// @notice Largest allowed gap between primary and reference, in bps. Timelocked (ADMIN_DELAY).
    uint256 public maxDeviationBps = DEFAULT_MAX_DEVIATION_BPS;
    /// @notice Margin over the measured execution gas in the tip floor, in bps. Timelocked (ADMIN_DELAY).
    uint256 public gasTipMultiplierBps = DEFAULT_GAS_TIP_MULTIPLIER_BPS;
    /// @dev One repayment or tip counted in a policy's rolling window. Entries before Policy.spendHead are deleted.
    struct SpendRecord {
        uint64 at;
        uint192 amount;
    }
    // slither-disable-next-line uninitialized-state (a mapping to dynamic arrays: _recordSpend pushes into it, empty is the start state)
    mapping(uint256 => SpendRecord[]) private _spends;
    /// @notice Refunds a caller could not receive when the price update was refunded (pull, see withdrawRefund).
    mapping(address => uint256) public refundOf;
    uint256 public nextPolicyId = 1;
    /// @notice The admin pause is in force while block.timestamp < pausedUntil. After a pause it holds the time the
    ///         pause ended (its expiry, or the unpause() time); 0 = never paused.
    uint64 public pausedUntil;
    /// @notice The end the last pause was scheduled for (set by pause(), not moved by unpause()). The cooldown counts
    ///         from here. 0 = never paused.
    uint64 public pauseScheduledEnd;
    /// @notice Queued admin change => timestamp from which it may execute (0 = not queued).
    mapping(bytes32 => uint256) public readyAt;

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
    event PriceSourcesSet(address indexed adapter, address primary, address refFeed);
    event MaxDeviationSet(uint256 bps);
    event GasTipMultiplierSet(uint256 bps);
    event RefundCredited(address indexed to, uint256 amount);
    /// @notice Which feed priced an execution: feed = 0 for an adapter without sources; referenceUsed = true when the
    ///         reference was used because the primary was stale.
    event OracleSourceUsed(uint256 indexed id, address indexed feed, bool referenceUsed, uint256 deviationBps);
    event Paused(address indexed account, uint64 until);
    event Unpaused(address indexed account);
    /// @param action executeSetAdapter or executeSetMaxOracleAge selector; args = abi.encode of its arguments
    event AdminChangeQueued(bytes32 indexed opId, bytes4 indexed action, bytes args, uint256 readyAt);
    event AdminChangeExecuted(bytes32 indexed opId);
    event AdminChangeCancelled(bytes32 indexed opId);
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
        uint256 debtAfter,
        uint256 tip
    );

    error UnexpectedEther();
    error RefundFailed();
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
    error EmptyPriceUpdate();
    error VersionChanged(uint32 expected, uint32 actual);
    error EnforcedPause();
    error ExpectedPause();
    error AlreadyQueued(bytes32 opId);
    error NotQueued(bytes32 opId);
    error TooEarly(bytes32 opId, uint256 readyAt);
    error ChangeExpired(bytes32 opId);
    error PauseCooldown(uint256 nextPauseAt);
    error NothingToRefund();

    modifier whenNotPaused() {
        if (paused()) revert EnforcedPause();
        _;
    }

    /// @param adapters_ adapters enabled at deployment, without the timelock (no policy can exist yet)
    constructor(ReserveVault vault_, address admin, uint256 maxOracleAge_, address[] memory adapters_) Ownable(admin) {
        vault = vault_;
        _setMaxOracleAge(maxOracleAge_);
        for (uint256 i; i < adapters_.length; ++i) {
            _setAdapter(adapters_[i], true);
        }
    }

    // ======================= admin =======================

    function bindExecutor(RepayExecutor executor_) external onlyOwner {
        if (address(executor) != address(0)) revert ExecutorAlreadyBound();
        if (executor_.manager() != address(this)) revert ExecutorMismatch();
        executor = executor_;
        emit ExecutorBound(address(executor_));
    }

    /// @notice Queues allowing or removing a keeper (keeperOnly policies). Executable after ADMIN_DELAY, like an adapter.
    function queueSetKeeper(address keeper, bool allowed) external onlyOwner returns (bytes32 opId) {
        if (keeper == address(0)) revert InvalidParams("keeper");
        opId = setKeeperOpId(keeper, allowed);
        _queue(opId, this.executeSetKeeper.selector, abi.encode(keeper, allowed));
    }

    function executeSetKeeper(address keeper, bool allowed) external onlyOwner {
        _consume(setKeeperOpId(keeper, allowed));
        isKeeper[keeper] = allowed;
        emit KeeperSet(keeper, allowed);
    }

    function setKeeperOpId(address keeper, bool allowed) public pure returns (bytes32) {
        return keccak256(abi.encode(this.executeSetKeeper.selector, keeper, allowed));
    }

    /// @notice Queues a new margin for the tip floor (gas tip multiplier, bps). Executable after ADMIN_DELAY.
    function queueSetGasTipMultiplier(uint256 bps) external onlyOwner returns (bytes32 opId) {
        _checkGasMultiplier(bps);
        opId = gasTipMultiplierOpId(bps);
        _queue(opId, this.executeSetGasTipMultiplier.selector, abi.encode(bps));
    }

    function executeSetGasTipMultiplier(uint256 bps) external onlyOwner {
        _consume(gasTipMultiplierOpId(bps));
        _checkGasMultiplier(bps);
        gasTipMultiplierBps = bps;
        emit GasTipMultiplierSet(bps);
    }

    function gasTipMultiplierOpId(uint256 bps) public pure returns (bytes32) {
        return keccak256(abi.encode(this.executeSetGasTipMultiplier.selector, bps));
    }

    function _checkGasMultiplier(uint256 bps) internal pure {
        if (bps < MIN_GAS_TIP_MULTIPLIER_BPS || bps > MAX_GAS_TIP_MULTIPLIER_BPS) revert InvalidParams("gas multiplier");
    }

    /// @notice Queues enabling or disabling an adapter. Executable after ADMIN_DELAY.
    function queueSetAdapter(address adapter, bool allowed) external onlyOwner returns (bytes32 opId) {
        if (adapter == address(0)) revert InvalidParams("adapter");
        opId = setAdapterOpId(adapter, allowed);
        _queue(opId, this.executeSetAdapter.selector, abi.encode(adapter, allowed));
    }

    function executeSetAdapter(address adapter, bool allowed) external onlyOwner {
        _consume(setAdapterOpId(adapter, allowed));
        _setAdapter(adapter, allowed);
    }

    /// @notice Queues a new oracle freshness window. Executable after ADMIN_DELAY.
    function queueSetMaxOracleAge(uint256 maxAge) external onlyOwner returns (bytes32 opId) {
        _checkOracleAge(maxAge);
        opId = maxOracleAgeOpId(maxAge);
        _queue(opId, this.executeSetMaxOracleAge.selector, abi.encode(maxAge));
    }

    function executeSetMaxOracleAge(uint256 maxAge) external onlyOwner {
        _consume(maxOracleAgeOpId(maxAge));
        _setMaxOracleAge(maxAge);
    }

    /// @notice Queues the two price sources of one lending adapter. Executable after ADMIN_DELAY.
    ///         primary: the feed the market prices with (a ChroniclePriceAdapter). reference: an independent feed for the
    ///         same price (the Pyth Pro relay feed). Both zero turns the check off for the adapter. Both must report the
    ///         same decimals. Changing them is an admin change like an adapter change: queued, visible, delayed.
    function queuePriceSources(address adapter, address primary, address refFeed) external onlyOwner returns (bytes32 opId) {
        if (adapter == address(0)) revert InvalidParams("adapter");
        _checkSources(primary, refFeed);
        opId = priceSourcesOpId(adapter, primary, refFeed);
        _queue(opId, this.executePriceSources.selector, abi.encode(adapter, primary, refFeed));
    }

    function executePriceSources(address adapter, address primary, address refFeed) external onlyOwner {
        _consume(priceSourcesOpId(adapter, primary, refFeed));
        _checkSources(primary, refFeed);
        priceSources[adapter] = PriceSources(AggregatorV3Interface(primary), AggregatorV3Interface(refFeed));
        emit PriceSourcesSet(adapter, primary, refFeed);
    }

    /// @notice Queues a new largest allowed deviation between the two sources (1 to MAX_DEVIATION_BPS_CAP bps).
    function queueSetMaxDeviation(uint256 bps) external onlyOwner returns (bytes32 opId) {
        _checkDeviation(bps);
        opId = maxDeviationOpId(bps);
        _queue(opId, this.executeSetMaxDeviation.selector, abi.encode(bps));
    }

    function executeSetMaxDeviation(uint256 bps) external onlyOwner {
        _consume(maxDeviationOpId(bps));
        _checkDeviation(bps);
        maxDeviationBps = bps;
        emit MaxDeviationSet(bps);
    }

    /// @notice Drops a queued change before it executes.
    function cancel(bytes32 opId) external onlyOwner {
        if (readyAt[opId] == 0) revert NotQueued(opId);
        delete readyAt[opId];
        emit AdminChangeCancelled(opId);
    }

    function setAdapterOpId(address adapter, bool allowed) public pure returns (bytes32) {
        return keccak256(abi.encode(this.executeSetAdapter.selector, adapter, allowed));
    }

    function maxOracleAgeOpId(uint256 maxAge) public pure returns (bytes32) {
        return keccak256(abi.encode(this.executeSetMaxOracleAge.selector, maxAge));
    }

    function priceSourcesOpId(address adapter, address primary, address refFeed) public pure returns (bytes32) {
        return keccak256(abi.encode(this.executePriceSources.selector, adapter, primary, refFeed));
    }

    function maxDeviationOpId(uint256 bps) public pure returns (bytes32) {
        return keccak256(abi.encode(this.executeSetMaxDeviation.selector, bps));
    }

    function _checkSources(address primary, address refFeed) internal view {
        if ((primary == address(0)) != (refFeed == address(0))) revert InvalidParams("price sources");
        if (primary == address(0)) return;
        if (primary == refFeed) revert InvalidParams("price sources");
        if (primary.code.length == 0 || refFeed.code.length == 0) revert InvalidParams("price source");
        if (AggregatorV3Interface(primary).decimals() != AggregatorV3Interface(refFeed).decimals()) {
            revert InvalidParams("decimals");
        }
    }

    function _checkDeviation(uint256 bps) internal pure {
        if (bps == 0 || bps > MAX_DEVIATION_BPS_CAP) revert InvalidParams("deviation");
    }

    function _queue(bytes32 opId, bytes4 action, bytes memory args) internal {
        if (readyAt[opId] != 0) revert AlreadyQueued(opId);
        uint256 at = block.timestamp + ADMIN_DELAY;
        readyAt[opId] = at;
        emit AdminChangeQueued(opId, action, args, at);
    }

    function _consume(bytes32 opId) internal {
        uint256 at = readyAt[opId];
        // slither-disable-next-line incorrect-equality (0 is the "not queued" sentinel; set only by _queue)
        if (at == 0) revert NotQueued(opId);
        if (block.timestamp < at) revert TooEarly(opId, at);
        if (block.timestamp > at + ADMIN_GRACE) revert ChangeExpired(opId);
        delete readyAt[opId];
        emit AdminChangeExecuted(opId);
    }

    function _setAdapter(address adapter, bool allowed) internal {
        isAdapter[adapter] = allowed;
        emit AdapterSet(adapter, allowed);
    }

    /// @dev Only a registered adapter may send ETH here, and only as a refund of a price update's unused value.
    receive() external payable {
        if (!isAdapter[msg.sender]) revert UnexpectedEther();
    }

    /// @notice Stops new exposure (createPolicy*, topUpPolicy*, resumePolicy, increaseAllocation) for PAUSE_DURATION
    ///         at most. Cannot be extended while in force. The next pause is possible PAUSE_COOLDOWN (30 days) after
    ///         this one ends (expiry or unpause()). Protection, revokes, decreases and withdrawals keep working.
    function pause() external onlyOwner {
        if (paused()) revert EnforcedPause();
        uint256 next = nextPauseAt();
        if (block.timestamp < next) revert PauseCooldown(next);
        pausedUntil = uint64(block.timestamp + PAUSE_DURATION);
        pauseScheduledEnd = pausedUntil;
        emit Paused(msg.sender, pausedUntil);
    }

    /// @notice Ends the pause now. The cooldown before the next pause still runs from the scheduled end.
    function unpause() external onlyOwner {
        if (!paused()) revert ExpectedPause();
        pausedUntil = uint64(block.timestamp);
        emit Unpaused(msg.sender);
    }

    /// @notice Earliest time of the next pause (0 = never paused, so at any time): PAUSE_COOLDOWN after the scheduled
    ///         end of the last pause, whether it expired or was lifted early.
    /// @dev The cooldown counts from the scheduled end, not from unpause(), so an early unpause() does not shorten it.
    ///      Counting from the unpause would also keep the 7-of-37-days bound, but it would let the next pause start
    ///      sooner than the pause's own schedule allows; this choice is stricter and is what the tests check.
    function nextPauseAt() public view returns (uint256) {
        // slither-disable-next-line incorrect-equality (0 is the "never paused" sentinel)
        return pauseScheduledEnd == 0 ? 0 : uint256(pauseScheduledEnd) + PAUSE_COOLDOWN;
    }

    function paused() public view returns (bool) {
        return block.timestamp < pausedUntil;
    }

    function _setMaxOracleAge(uint256 maxAge) internal {
        _checkOracleAge(maxAge);
        maxOracleAge = maxAge;
        emit MaxOracleAgeSet(maxAge);
    }

    function _checkOracleAge(uint256 maxAge) internal pure {
        if (maxAge == 0 || maxAge > MAX_ORACLE_AGE_CAP) revert InvalidParams("oracle age");
    }

    // ======================= owner =======================

    /// @notice Creates a policy funded from the caller's free balance in the vault (deposit first).
    function createPolicy(Params calldata p, uint256 allocationAmount)
        external
        whenNotPaused
        nonReentrant
        returns (uint256 id)
    {
        address token;
        (id, token) = _create(p);
        if (allocationAmount > 0) {
            vault.allocate(msg.sender, token, id, allocationAmount);
            emit AllocationChanged(id, vault.allocation(id));
        }
    }

    /// @notice Creates a policy and funds it from the caller's wallet in one transaction.
    ///         Before calling, approve the ReserveVault (not this contract) for `depositAmount` of the position's
    ///         debt token. The vault credits what actually arrives.
    function createPolicyWithDeposit(Params calldata p, uint256 depositAmount)
        external
        whenNotPaused
        nonReentrant
        returns (uint256 id)
    {
        address token;
        (id, token) = _create(p);
        _fund(id, token, depositAmount);
    }

    /// @notice createPolicyWithDeposit with an EIP-2612 permit instead of an approval. The permit's spender is the
    ///         ReserveVault and its value is `depositAmount`. If the permit was already used (for example copied
    ///         from the mempool), the existing allowance is used.
    function createPolicyWithDepositPermit(
        Params calldata p,
        uint256 depositAmount,
        uint256 deadline,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external whenNotPaused nonReentrant returns (uint256 id) {
        address token;
        (id, token) = _create(p);
        _permit(token, depositAmount, deadline, v, r, s);
        _fund(id, token, depositAmount);
    }

    /// @notice Adds funds from the caller's wallet to a policy's allocation in one transaction.
    ///         Before calling, approve the ReserveVault (not this contract) for `amount` of the policy's token.
    ///         Reverts InvalidParams("expired") once the policy has expired: extend it with updatePolicy first.
    function topUpPolicy(uint256 id, uint256 amount) external whenNotPaused nonReentrant {
        Policy storage pol = _ownedUnexpired(id);
        _fund(id, pol.token, amount);
    }

    /// @notice topUpPolicy with an EIP-2612 permit (spender: the ReserveVault, value: `amount`).
    function topUpPolicyWithPermit(uint256 id, uint256 amount, uint256 deadline, uint8 v, bytes32 r, bytes32 s)
        external
        whenNotPaused
        nonReentrant
    {
        Policy storage pol = _ownedUnexpired(id);
        _permit(pol.token, amount, deadline, v, r, s);
        _fund(id, pol.token, amount);
    }

    function _create(Params calldata p) internal returns (uint256 id, address token) {
        _validate(p);
        ILendingAdapter.PositionState memory s = ILendingAdapter(p.adapter).positionState(p.positionId);
        if (s.owner != msg.sender) revert NotPositionOwner();
        if (!vault.supportedToken(s.debtToken)) revert UnsupportedToken();
        _validateAmounts(p, s.debtToken);

        // An expired policy that was never revoked is closed here, as revokePolicy would close it: its allocation goes
        // back to its own owner's free balance, never to the caller. The release is the last step, after every write.
        uint256 existing = livePolicyOf[p.adapter][p.positionId];
        uint256 oldLeft = 0;
        address oldOwner = address(0);
        address oldToken = address(0);
        if (existing != 0) {
            // A live policy blocks a new one until it expires.
            Policy storage old = _policies[existing];
            if (block.timestamp < old.params.expiry) revert PositionAlreadyProtected(existing);
            old.status = Status.Revoked;
            delete livePolicyOf[old.params.adapter][old.params.positionId];
            oldOwner = old.owner;
            oldToken = old.token;
            oldLeft = vault.allocation(existing);
            emit PolicyStatusChanged(existing, Status.Revoked);
            emit AllocationChanged(existing, 0);
        }

        token = s.debtToken;
        id = nextPolicyId++;
        Policy storage pol = _policies[id];
        pol.owner = msg.sender;
        pol.token = token;
        pol.status = Status.Active;
        pol.version = 1;
        pol.params = p;
        livePolicyOf[p.adapter][p.positionId] = id;
        _ownerPolicies[msg.sender].push(id);

        emit PolicyCreated(id, msg.sender, p.adapter, p.positionId, token);

        if (oldLeft > 0) vault.release(oldOwner, oldToken, existing, oldLeft);
    }

    /// @dev The vault pulls from msg.sender only: a caller can never fund a policy from someone else's approval.
    function _fund(uint256 id, address token, uint256 amount) internal {
        // slither-disable-next-line unused-return (the event reports the allocation itself, which includes what was received)
        vault.depositAndAllocate(msg.sender, token, id, amount);
        emit AllocationChanged(id, vault.allocation(id));
    }

    /// @dev A failed permit is ignored on purpose: a front-runner may have submitted the same signature first,
    ///      which already set the allowance. If there is no allowance, the vault's transferFrom reverts.
    function _permit(address token, uint256 amount, uint256 deadline, uint8 v, bytes32 r, bytes32 s) internal {
        try IERC20Permit(token).permit(msg.sender, address(vault), amount, deadline, v, r, s) {} catch {}
    }

    /// @notice Changes limits. The adapter and position cannot change (create a new policy for that).
    ///         An expired policy may be extended here: the new expiry must be in the future, and top-ups work again
    ///         after this call. Until then, top-ups and increases revert InvalidParams("expired").
    function updatePolicy(uint256 id, Params calldata p) external {
        Policy storage pol = _ownedLive(id);
        if (p.adapter != pol.params.adapter || p.positionId != pol.params.positionId) {
            revert InvalidParams("position");
        }
        _validate(p);
        _validateAmounts(p, pol.token);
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

    /// @notice Moves free balance into a live policy's allocation. Reverts InvalidParams("expired") once it has expired.
    function increaseAllocation(uint256 id, uint256 amount) external whenNotPaused nonReentrant {
        Policy storage pol = _ownedUnexpired(id);
        vault.allocate(pol.owner, pol.token, id, amount);
        emit AllocationChanged(id, vault.allocation(id));
    }

    /// @notice Returns part of the allocation to the owner's free balance. Bumps the policy version, so an executor
    ///         that quoted before the decrease gets VersionChanged instead of a smaller or refused repayment.
    function decreaseAllocation(uint256 id, uint256 amount) external nonReentrant {
        Policy storage pol = _ownedLive(id);
        vault.release(pol.owner, pol.token, id, amount);
        pol.version += 1;
        emit PolicyUpdated(id, pol.version);
        emit AllocationChanged(id, vault.allocation(id));
    }

    // ======================= keeper =======================

    /// @notice Permissionless unless the policy set keeperOnly. Returns the repayment (the tip is paid on top).
    /// @param expectedVersion policy(id).version as read by the caller, in the same snapshot as its quote
    function executeProtection(uint256 id, uint32 expectedVersion) external nonReentrant returns (uint256 amount) {
        return _execute(id, _executable(id, expectedVersion));
    }

    /// @notice Same as executeProtection, after refreshing the price with a signed update in the same transaction.
    ///         The update goes to the policy's adapter (allowlisted by the admin), which verifies it; msg.value pays the
    ///         oracle's update fee. The freshness check (maxOracleAge) applies to the updated price as to any other.
    function executeProtectionWithPrice(uint256 id, uint32 expectedVersion, bytes calldata priceUpdate)
        external
        payable
        nonReentrant
        returns (uint256 amount)
    {
        if (priceUpdate.length == 0) revert EmptyPriceUpdate();
        Policy storage pol = _executable(id, expectedVersion);
        // Whatever the adapter does not spend comes back here and goes to the caller before the repayment.
        uint256 before = address(this).balance - msg.value;
        IPriceUpdatable(pol.params.adapter).updatePrice{value: msg.value}(priceUpdate);
        uint256 back = address(this).balance - before;
        if (back != 0) _refund(msg.sender, back);
        return _execute(id, pol);
    }

    /// @notice Withdraws a refund that could not be paid when it was due (the caller's receive reverted or ran out of
    ///         gas). Execution never waits for it: a contract that refuses ETH can still execute.
    function withdrawRefund() external nonReentrant {
        uint256 amount = refundOf[msg.sender];
        if (amount == 0) revert NothingToRefund();
        refundOf[msg.sender] = 0;
        (bool ok,) = msg.sender.call{value: amount}("");
        if (!ok) revert RefundFailed();
    }

    /// @dev Pays a refund with a gas cap, so a receiver cannot make the execution expensive. On failure the amount is
    ///      credited for withdrawRefund instead of reverting the execution.
    function _refund(address to, uint256 amount) internal {
        (bool ok,) = to.call{value: amount, gas: 30_000}("");
        if (!ok) {
            refundOf[to] += amount;
            emit RefundCredited(to, amount);
        }
    }

    function _executable(uint256 id, uint32 expectedVersion) internal view returns (Policy storage pol) {
        if (address(executor) == address(0)) revert ExecutorNotBound();
        pol = _policies[id];
        if (pol.version != expectedVersion) revert VersionChanged(expectedVersion, pol.version);
        if (pol.status != Status.Active) revert NotExecutable(Skip.NotActive);
        if (pol.params.keeperOnly && !isKeeper[msg.sender]) revert NotKeeper();
    }

    function _execute(uint256 id, Policy storage pol) internal returns (uint256 amount) {
        ILendingAdapter adapter = ILendingAdapter(pol.params.adapter);
        Quote memory q = _quote(id, pol, adapter.positionState(pol.params.positionId));
        if (q.skip != Skip.None) revert NotExecutable(q.skip);
        amount = q.amount;
        // the same source _quote used (same block, same feeds), so the HF after the repayment is on the same price
        Oracle memory o = _oracle(pol.params.adapter);
        uint256 cvBefore = _applyOracle(adapter.positionState(pol.params.positionId), o).collateralValue;

        // effects: the tip counts toward the rolling window like the repayment
        _recordSpend(id, pol, amount + q.tip);
        pol.lastExecutedAt = uint64(block.timestamp);

        // interactions: reserve -> executor -> adapter -> market, then verify on the market
        vault.spend(pol.owner, pol.token, id, amount);
        uint256 debtAfter = executor.repay(adapter, pol.params.positionId, pol.token, amount);
        uint256 hfAfter = _verifyProgress(adapter, pol.params.positionId, o, q, cvBefore, debtAfter);

        // the tip leaves only after the repayment is verified on the market
        if (q.tip > 0) vault.payTip(pol.owner, pol.token, id, q.tip, msg.sender);

        emit OracleSourceUsed(id, o.feed, o.referenceUsed, o.deviationBps);
        emit ProtectionExecuted(id, msg.sender, pol.token, amount, q.hf, hfAfter, q.debt, debtAfter, q.tip);
        emit AllocationChanged(id, vault.allocation(id));
    }

    /// @dev The repayment must leave the position healthier. The HF is floored to WAD, so a small repayment on a very
    ///      large debt can leave it unchanged. The repayment is still progress if the debt fell and the collateral value
    ///      did not, which is exact: the HF cannot have fallen. Returns the HF after the repayment.
    function _verifyProgress(
        ILendingAdapter adapter,
        bytes32 positionId,
        Oracle memory o,
        Quote memory q,
        uint256 cvBefore,
        uint256 debtAfter
    ) internal view returns (uint256 hfAfter) {
        ILendingAdapter.PositionState memory afterState = _applyOracle(adapter.positionState(positionId), o);
        hfAfter = _hf(afterState);
        bool progressed = hfAfter > q.hf || (debtAfter < q.debt && afterState.collateralValue >= cvBefore);
        if (!progressed) revert HfNotImproved(q.hf, hfAfter);
    }

    // ======================= views =======================

    /// @notice What executeProtection would do now. Used by the keeper and the app to explain skips.
    function quote(uint256 id) external view returns (Quote memory) {
        Policy storage pol = _policies[id];
        if (pol.status == Status.None) return Quote(Skip.NotActive, 0, 0, 0, 0, 0);
        return _quote(id, pol, ILendingAdapter(pol.params.adapter).positionState(pol.params.positionId));
    }

    /// @notice Preview of a policy with terms `p` funded with `allocationAmount`, before it is created (or with an
    ///         existing policy's terms and allocation). Uses the same sizing as execution (_size), on the position
    ///         state at the trigger: today's state if the HF is already at or below the trigger, otherwise today's
    ///         debt with the collateral value at which the HF equals the trigger. The budget assumes nothing was
    ///         spent today. Reverts InvalidParams on terms createPolicy would refuse. When the repayment at the trigger
    ///         would be refused (zero, or below minRepay without clearing the debt), repayAtTrigger and tipAtTrigger
    ///         are 0 and skipAtTrigger says why.
    function previewPolicy(Params calldata p, uint256 allocationAmount) external view returns (Preview memory r) {
        _validate(p);
        ILendingAdapter.PositionState memory s = ILendingAdapter(p.adapter).positionState(p.positionId);
        if (!vault.supportedToken(s.debtToken)) revert UnsupportedToken();
        _validateAmounts(p, s.debtToken);
        r.debt = s.debt;
        r.collateralValue = s.collateralValue;
        r.priceUpdatedAt = s.priceUpdatedAt;
        r.hf = _hf(s);
        uint256 cvLt = s.collateralValue * s.lt;
        if (s.debt == 0 || cvLt == 0) return r; // nothing to protect, or no collateral to price

        r.triggerPriceRatio = Math.mulDiv(p.trigger, s.debt * WAD, cvLt);
        r.liquidationPriceRatio = Math.mulDiv(s.debt, WAD * WAD, cvLt);
        uint256 cvAt = r.hf <= p.trigger ? s.collateralValue : Math.mulDiv(s.debt, p.trigger, s.lt);
        uint256 budget = _min(_min(allocationAmount, p.maxPerExecution), p.dailyLimit);
        (, r.repayAtTrigger, r.tipAtTrigger) =
            _size(s.debt, cvAt, s.lt, p.target, budget, p.tipBps, p.tipMax, _tipFloor(s.debtToken));
        r.skipAtTrigger = _sizeSkip(r.repayAtTrigger, s.debt, s.debtToken);
        if (r.skipAtTrigger != Skip.None) (r.repayAtTrigger, r.tipAtTrigger) = (0, 0);
        uint256 debtAfter = s.debt - r.repayAtTrigger;
        // slither-disable-next-line incorrect-equality (debtAfter is computed here: no debt left means no HF to compute)
        r.hfAfter = debtAfter == 0 ? type(uint256).max : (cvAt * s.lt) / debtAfter;
        r.liquidationPriceRatioAfter = Math.mulDiv(debtAfter, WAD * WAD, cvLt);
    }

    function policy(uint256 id) external view returns (Policy memory) {
        return _policies[id];
    }

    function policiesOf(address owner_) external view returns (uint256[] memory) {
        return _ownerPolicies[owner_];
    }

    /// @notice Smallest repayment for `token`: MIN_REPAY_UNITS whole units (2.00 USDC, 2.00 EURC).
    function minRepay(address token) public view returns (uint256) {
        return MIN_REPAY_UNITS * 10 ** IERC20Metadata(token).decimals();
    }

    /// @notice What the policy may still spend in the last WINDOW seconds (dailyLimit minus the repayments and tips
    ///         made inside the rolling 24-hour window).
    /// @dev The window is rolling: a spend leaves the window WINDOW seconds after it was made, not at 00:00 UTC. So any
    ///      24 hours hold at most dailyLimit of repayments and tips, across midnight too (test/DailyWindow.t.sol). The
    ///      allocation is the absolute cap; cooldown and maxPerExecution limit how fast it is spent.
    function remainingDaily(uint256 id) public view returns (uint256) {
        Policy storage pol = _policies[id];
        (uint256 spent,) = _spentInWindow(id, pol);
        return pol.params.dailyLimit > spent ? pol.params.dailyLimit - spent : 0;
    }

    /// @notice The rolling-window spend of a policy now, and the index of its oldest entry still inside the window.
    function _spentInWindow(uint256 id, Policy storage pol) internal view returns (uint256 spent, uint64 head) {
        SpendRecord[] storage log = _spends[id];
        spent = pol.spentWindow;
        head = pol.spendHead;
        while (head < log.length && uint256(log[head].at) + WINDOW <= block.timestamp) {
            spent -= log[head].amount;
            ++head;
        }
    }

    /// @dev Adds a repayment (plus its tip) to the rolling window, and drops the entries that have left it.
    function _recordSpend(uint256 id, Policy storage pol, uint256 amount) internal {
        (uint256 spent, uint64 head) = _spentInWindow(id, pol);
        SpendRecord[] storage log = _spends[id];
        for (uint256 i = pol.spendHead; i < head; ++i) {
            delete log[i];
        }
        pol.spendHead = head;
        pol.spentWindow = spent + amount;
        log.push(SpendRecord({at: uint64(block.timestamp), amount: uint192(amount)}));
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
        bool coolingDown = pol.lastExecutedAt != 0 && block.timestamp < uint256(pol.lastExecutedAt) + p.cooldown;
        if (!isAdapter[p.adapter]) return _skip(q, Skip.AdapterDisabled);
        if (s.owner != pol.owner) return _skip(q, Skip.OwnerChanged);
        if (s.debtToken != pol.token) return _skip(q, Skip.WrongToken);
        if (s.debt == 0) return _skip(q, Skip.NoDebt);
        Oracle memory o;
        if (priceSources[p.adapter].primary == AggregatorV3Interface(address(0))) {
            // no sources configured: the adapter's own timestamp, as before
            if (s.priceUpdatedAt > block.timestamp || block.timestamp - s.priceUpdatedAt > maxOracleAge) {
                return _skip(q, Skip.StalePrice);
            }
        } else {
            o = _oracle(p.adapter);
            if (o.skip != Skip.None) return _skip(q, o.skip);
            _applyOracle(s, o);
        }

        q.hf = _hf(s);
        // Cooldown is reported ahead of AboveTrigger: an above-trigger loan has no repayment to exempt from the wait
        if (q.hf > p.trigger) return _skip(q, coolingDown ? Skip.Cooldown : Skip.AboveTrigger);

        uint256 budget = _min(_min(vault.allocation(id), p.maxPerExecution), remainingDaily(id));
        (q.desired, q.amount, q.tip) =
            _size(s.debt, s.collateralValue, s.lt, p.target, budget, p.tipBps, p.tipMax, _tipFloor(pol.token));
        q.skip = _sizeSkip(q.amount, s.debt, pol.token);
        // Payoff = a repayment of the whole remaining debt in one transaction (q.amount == s.debt). It is exempt from the
        // cooldown (owner decision, 2026-12-22); any other repayment waits.
        if (coolingDown && q.amount != s.debt) q.skip = Skip.Cooldown;
    }

    /// @dev NothingToRepay for 0; RepayTooSmall below minRepay unless the amount clears the whole debt.
    function _sizeSkip(uint256 amount, uint256 debt, address token) internal view returns (Skip) {
        // slither-disable-next-line incorrect-equality (amount is computed here, not caller-supplied)
        if (amount == 0) return Skip.NothingToRepay;
        if (amount < debt && amount < minRepay(token)) return Skip.RepayTooSmall;
        return Skip.None;
    }

    /// @dev Repayment and tip for a position state and a budget. Shared by _quote (execution) and previewPolicy.
    function _size(
        uint256 debt,
        uint256 collateralValue,
        uint256 lt,
        uint256 target,
        uint256 budget,
        uint16 tipBps,
        uint256 tipMax,
        uint256 tipFloor
    ) internal pure returns (uint256 desired, uint256 amount, uint256 tip) {
        uint256 maxDebtAtTarget = (collateralValue * lt) / target;
        desired = debt > maxDebtAtTarget ? debt - maxDebtAtTarget : 0;
        amount = _min(_min(desired, debt), budget);
        tip = _tipOf(tipBps, tipMax, amount, tipFloor);
        if (amount + tip > budget) {
            // tip(budget) >= tip(amount') because the tip grows with the amount, so amount' + tip' <= budget
            amount = budget - _tipOf(tipBps, tipMax, budget, tipFloor);
            tip = _tipOf(tipBps, tipMax, amount, tipFloor);
        }
        // slither-disable-next-line incorrect-equality (amount is computed here, not caller-supplied)
        if (amount == 0) tip = 0;
    }

    /// @dev The two-source check for one adapter. An adapter without sources is not checked here (_quote keeps its
    ///      own timestamp rule). Otherwise, with the primary the feed the market prices with:
    ///      - the primary cannot be read (revert, zero, future or missing timestamp): StalePrice;
    ///      - neither source is fresh (age above maxOracleAge): StalePrice;
    ///      - the reference is fresh and more than maxDeviationBps from the primary: OracleDeviation, nothing is repaid.
    ///        A stale reference is not compared, so a stale Chronicle feed never blocks an execution by itself;
    ///      - the primary is fresh: it is used as it is, whatever the reference says beyond the deviation check;
    ///      - the primary is stale and the reference is fresh: the reference is used. It is within maxDeviationBps of the
    ///        primary's last reading, which the deviation check already ruled on, and the collateral value is rescaled
    ///        by reference / primary (_applyOracle) so the HF and the sizing use the fresh price.
    function _oracle(address adapter) internal view returns (Oracle memory o) {
        PriceSources storage src = priceSources[adapter];
        if (address(src.primary) == address(0)) return o;
        (bool okP, uint256 pP, uint256 tP) = _read(src.primary);
        if (!okP) {
            o.skip = Skip.StalePrice;
            return o;
        }
        (bool okR, uint256 pR, uint256 tR) = _read(src.refFeed);
        bool freshP = _fresh(tP);
        bool freshR = okR && _fresh(tR);
        if (!freshP && !freshR) {
            o.skip = Skip.StalePrice;
            return o;
        }
        // A stale reference is not compared with the primary, so it cannot block an execution (decision 2026-12-22).
        if (freshR) {
            o.deviationBps = _deviationBps(pP, pR);
            if (o.deviationBps > maxDeviationBps) {
                o.skip = Skip.OracleDeviation;
                return o;
            }
        }
        if (freshP) {
            o.feed = address(src.primary);
        } else {
            o.feed = address(src.refFeed);
            o.referenceUsed = true;
            o.num = pR;
            o.den = pP;
        }
    }

    /// @dev A reading of a price feed: ok only for a positive answer with a timestamp that is set and not in the future.
    function _read(AggregatorV3Interface feed) internal view returns (bool ok, uint256 price, uint256 updatedAt) {
        // slither-disable-next-line unused-return (roundId and answeredInRound are not used: freshness is updatedAt, checked here)
        try feed.latestRoundData() returns (uint80, int256 answer, uint256, uint256 t, uint80) {
            if (answer <= 0 || t == 0 || t > block.timestamp) return (false, 0, 0);
            return (true, uint256(answer), t);
        } catch {
            return (false, 0, 0);
        }
    }

    function _fresh(uint256 updatedAt) internal view returns (bool) {
        return block.timestamp - updatedAt <= maxOracleAge; // updatedAt <= block.timestamp (checked in _read)
    }

    /// @dev |a - b| / min(a, b), in bps. Both prices are positive.
    function _deviationBps(uint256 a, uint256 b) internal pure returns (uint256) {
        uint256 diff = a > b ? a - b : b - a;
        return (diff * 10_000) / (a < b ? a : b);
    }

    /// @dev Rescales the collateral value the market reported (priced at the primary) to the source used. A no-op unless
    ///      the reference was used. Collateral value is linear in the price, so the ratio is exact up to rounding.
    function _applyOracle(ILendingAdapter.PositionState memory s, Oracle memory o)
        internal
        pure
        returns (ILendingAdapter.PositionState memory)
    {
        if (o.referenceUsed) s.collateralValue = Math.mulDiv(s.collateralValue, o.num, o.den);
        return s;
    }

    function _skip(Quote memory q, Skip reason) private pure returns (Quote memory) {
        q.skip = reason;
        return q;
    }

    /// @dev The tip floor in debt-token units: the gas of one execution at the current basefee, times the admin's
    ///      margin, converted from native USDC (18 dp) to the debt token. Never below MIN_TIP.
    /// @dev EURC is priced here at the same 1:1 as USDC (no FX): the floor is approximate for EURC policies and the
    ///      0.5 % cap below applies in any case.
    function _tipFloor(address token) internal view returns (uint256) {
        uint256 decimals = IERC20Metadata(token).decimals();
        uint256 gasCost = Math.mulDiv(
            block.basefee * EXECUTION_GAS_ESTIMATE, gasTipMultiplierBps * 10 ** decimals, 10_000 * 1e18
        );
        return _max(MIN_TIP, gasCost);
    }

    /// @dev Non-decreasing in `amount` (each step is), which the budget adjustment in _size relies on. The tip is the
    ///      rate, raised to the gas floor, and never above tipMax, the repayment itself, or MAX_TIP_BPS of it.
    function _tipOf(uint16 tipBps, uint256 tipMax, uint256 amount, uint256 tipFloor) internal pure returns (uint256 tip) {
        if (tipBps == 0 || tipMax == 0) return 0;
        tip = (amount * tipBps) / 10_000;
        if (tip < tipFloor) tip = tipFloor;
        uint256 cap = _min(amount, (amount * MAX_TIP_BPS) / 10_000);
        tip = _min(_min(tip, tipMax), cap);
    }

    function _hf(ILendingAdapter.PositionState memory s) internal pure returns (uint256) {
        // slither-disable-next-line incorrect-equality (no debt means no health factor to compute)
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
        if (p.cooldown < MIN_COOLDOWN) revert InvalidParams("cooldown");
        if (p.tipBps > MAX_TIP_BPS) revert InvalidParams("tip");
        if (p.tipBps > 0 && p.tipMax < MIN_TIP) revert InvalidParams("tipMax");
    }

    /// @dev Checks that need the debt token. The budget must leave at least minRepay for the repayment once the tip
    ///      is taken out (the contract sizes amount + tip <= budget): maxPerExecution - tip(maxPerExecution) >= minRepay.
    ///      Without a tip this is maxPerExecution >= minRepay. A budget that fails it would repay less than minRepay
    ///      on every execution, which RepayTooSmall refuses, so such a policy could never execute.
    ///      The web form uses the same rule (minRepayBudget in apps/web/lib/presets.ts).
    function _validateAmounts(Params calldata p, address token) internal view {
        // the tip is at most the budget (_tipOf caps it at the amount), so the subtraction cannot underflow
        if (p.maxPerExecution - _tipOf(p.tipBps, p.tipMax, p.maxPerExecution, _tipFloor(token)) < minRepay(token)) {
            revert InvalidParams("maxPerExecution");
        }
    }

    function _owned(uint256 id) internal view returns (Policy storage pol) {
        pol = _policies[id];
        if (pol.owner != msg.sender) revert NotPolicyOwner();
    }

    /// @dev A live policy that has not expired yet: the one that may take new funds.
    function _ownedUnexpired(uint256 id) internal view returns (Policy storage pol) {
        pol = _ownedLive(id);
        if (block.timestamp >= pol.params.expiry) revert InvalidParams("expired");
    }

    function _ownedLive(uint256 id) internal view returns (Policy storage pol) {
        pol = _owned(id);
        if (pol.status != Status.Active && pol.status != Status.Paused) revert BadStatus(pol.status);
    }

    function _min(uint256 a, uint256 b) private pure returns (uint256) {
        return a < b ? a : b;
    }

    function _max(uint256 a, uint256 b) private pure returns (uint256) {
        return a > b ? a : b;
    }
}
