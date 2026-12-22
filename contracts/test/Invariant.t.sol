// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {BaseTest} from "./Base.t.sol";
import {ReserveVault} from "../src/ReserveVault.sol";
import {ProtectionManager} from "../src/ProtectionManager.sol";
import {MockERC20} from "../src/mocks/MockERC20.sol";
import {MockPriceFeed} from "../src/mocks/MockPriceFeed.sol";
import {MockLendingMarket} from "../src/mocks/MockLendingMarket.sol";
import {MockLendingAdapter} from "../src/mocks/MockLendingAdapter.sol";

/// @dev Random sequences of owner, keeper and market actions on the USDC market.
contract Handler is Test {
    uint256 internal constant USD = 1e6;

    ReserveVault public vault;
    ProtectionManager public manager;
    MockERC20 public usdc;
    MockPriceFeed public feed;
    MockLendingAdapter public adapter;
    address public keeper;
    address[] public actors;
    uint256[] public policyIds;
    uint256 public executions;
    /// strangers who execute policies; they own nothing in Hedgora, so their balance is tips only
    address[] public callers;
    uint256 public tipsQuoted;
    /// executed repayments below 2.00 that left debt behind (v4: must stay 0)
    uint256 public smallPartialRepayments;
    /// executed repayments whose tip is above 0.5 % of the repayment, final payoffs excluded (v4: must stay 0)
    uint256 public tipsAboveHalfPercent;
    /// tokens sent straight to the vault by a stranger (no owner, no policy): they stay in the vault for good
    uint256 public ghostDonated;
    /// ERC-20 donations to the manager and the executor: nothing in the protocol ever reads or moves them
    uint256 public ghostDonatedManager;
    uint256 public ghostDonatedExecutor;
    address internal constant DONOR = address(0xD0D0);

    constructor(
        ReserveVault vault_,
        ProtectionManager manager_,
        MockERC20 usdc_,
        MockPriceFeed feed_,
        MockLendingAdapter adapter_,
        address keeper_,
        address[] memory actors_
    ) {
        vault = vault_;
        manager = manager_;
        usdc = usdc_;
        feed = feed_;
        adapter = adapter_;
        keeper = keeper_;
        actors = actors_;
        callers.push(address(0xCA11E1));
        callers.push(address(0xCA11E2));
    }

    function callerCount() external view returns (uint256) {
        return callers.length;
    }

    function actorCount() external view returns (uint256) {
        return actors.length;
    }

    function policyCount() external view returns (uint256) {
        return policyIds.length;
    }

    function _actor(uint256 seed) internal view returns (address) {
        return actors[seed % actors.length];
    }

    function deposit(uint256 seed, uint256 amount) external {
        address a = _actor(seed);
        amount = bound(amount, 1, 5_000 * USD);
        usdc.mint(a, amount);
        vm.startPrank(a);
        usdc.approve(address(vault), amount);
        vault.deposit(address(usdc), amount);
        vm.stopPrank();
    }

    function withdraw(uint256 seed, uint256 amount) external {
        address a = _actor(seed);
        uint256 free = vault.freeBalance(a, address(usdc));
        if (free == 0) return;
        vm.prank(a);
        vault.withdraw(address(usdc), bound(amount, 1, free));
    }

    function createPolicy(uint256 seed, uint256 alloc, uint256 maxPer, uint16 tipBps, uint256 tipMax) external {
        address a = _actor(seed);
        bytes32 pos = adapter.positionIdOf(a);
        // a live policy blocks a new one; an expired one is closed by the new create (v5), so both paths are exercised
        uint256 cur = manager.livePolicyOf(address(adapter), pos);
        if (cur != 0 && block.timestamp < manager.policy(cur).params.expiry) return;
        uint256 free = vault.freeBalance(a, address(usdc));
        maxPer = bound(maxPer, 2 * USD, 2_000 * USD);
        ProtectionManager.Params memory p = ProtectionManager.Params({
            adapter: address(adapter),
            positionId: pos,
            trigger: 1.3e18,
            target: 1.6e18,
            maxPerExecution: maxPer,
            dailyLimit: maxPer * 2,
            cooldown: 60,
            // half the policies lapse within the warp range (2 days max per warp), so re-protection gets exercised
            expiry: uint64(block.timestamp + (seed % 2 == 0 ? 1 days : 365 days)),
            tipBps: uint16(bound(tipBps, 0, 50)),
            tipMax: bound(tipBps, 0, 50) > 0 ? bound(tipMax, 10_000, 50 * USD) : bound(tipMax, 0, 50 * USD),
            keeperOnly: false
        });
        vm.prank(a);
        policyIds.push(manager.createPolicy(p, bound(alloc, 0, free)));
    }

    function revoke(uint256 seed) external {
        if (policyIds.length == 0) return;
        uint256 pid = policyIds[seed % policyIds.length];
        ProtectionManager.Policy memory pol = manager.policy(pid);
        if (pol.status != ProtectionManager.Status.Active && pol.status != ProtectionManager.Status.Paused) return;
        vm.prank(pol.owner);
        manager.revokePolicy(pid);
    }

    function setPrice(uint256 price) external {
        feed.setPrice(int256(bound(price, 30_000e8, 120_000e8)));
    }

    function execute(uint256 seed) external {
        if (policyIds.length == 0) return;
        uint256 pid = policyIds[seed % policyIds.length];
        ProtectionManager.Quote memory q = manager.quote(pid);
        if (q.skip != ProtectionManager.Skip.None) return;
        // anyone may execute: alternate between the registered keeper and two strangers
        uint256 pick = (seed >> 8) % 3;
        uint32 ver = manager.policy(pid).version;
        if (pick == 0) vm.prank(keeper);
        else vm.prank(callers[pick - 1]);
        uint256 paid = manager.executeProtection(pid, ver);
        if (pick != 0) tipsQuoted += q.tip;
        bool payoff = paid == q.debt;
        if (paid < 2 * USD && !payoff) smallPartialRepayments++;
        if (q.tip * 10_000 > paid * 50 && !payoff) tipsAboveHalfPercent++;
        executions++;
    }

    /// Strangers' plain token transfers to the vault, manager or executor. Nothing in the protocol credits them.
    function donate(uint256 seed, uint256 amount) external {
        amount = bound(amount, 1, 1_000 * USD);
        address to = _target(seed);
        usdc.mint(DONOR, amount);
        vm.prank(DONOR);
        usdc.transfer(to, amount);
        if (to == address(vault)) ghostDonated += amount;
        else if (to == address(manager)) ghostDonatedManager += amount;
        else ghostDonatedExecutor += amount;
    }

    /// Native value straight to the vault, manager or executor (a SELFDESTRUCT-style forced send in production).
    /// Only the native balance moves: the ERC-20 ledger, which the invariants check, must not change.
    /// Note: the mock token is ERC-20 only, so this exercises the ledger against native surplus, not the dual view.
    function donateNative(uint256 seed, uint256 amount) external {
        address to = _target(seed);
        amount = bound(amount, 1, 1_000 * 1e18);
        vm.deal(to, to.balance + amount);
    }

    function _target(uint256 seed) internal view returns (address) {
        uint256 pick = seed % 3;
        return pick == 0 ? address(vault) : pick == 1 ? address(manager) : address(manager.executor());
    }

    function warp(uint256 secs) external {
        vm.warp(block.timestamp + bound(secs, 1, 2 days));
        (, int256 p,,,) = feed.latestRoundData();
        feed.setPrice(p);
    }
}

contract InvariantTest is BaseTest {
    Handler internal handler;
    address[] internal actors;

    function setUp() public override {
        super.setUp();
        actors.push(alice);
        actors.push(bob);
        actors.push(makeAddr("carol"));
        for (uint256 i; i < actors.length; ++i) {
            _openPosition(actors[i], marketUsd, 0.1e8, (2_000 + i * 1_000) * USD);
        }
        handler = new Handler(vault, manager, usdc, feedUsd, adapterUsd, keeper, actors);
        feedUsd.transferOwnership(address(handler));
        targetContract(address(handler));
    }

    /// Tokens held by the vault always equal the sum of every owner's free + allocated balance, plus what strangers
    /// transferred in directly (ghostDonated). Exact equality, so nothing can leak out or appear unaccounted for.
    function invariant_VaultIsFullyBacked() public view {
        uint256 sum = handler.ghostDonated();
        for (uint256 i; i < actors.length; ++i) {
            sum += vault.freeBalance(actors[i], address(usdc)) + vault.allocatedBalance(actors[i], address(usdc));
        }
        assertEq(usdc.balanceOf(address(vault)), sum);
    }

    /// Per-policy allocations add up to the owners' allocated balances.
    function invariant_AllocationsMatchLedger() public view {
        uint256 policies;
        for (uint256 i; i < handler.policyCount(); ++i) {
            policies += vault.allocation(handler.policyIds(i));
        }
        uint256 ledger;
        for (uint256 i; i < actors.length; ++i) {
            ledger += vault.allocatedBalance(actors[i], address(usdc));
        }
        assertEq(policies, ledger);
    }

    /// Strangers end up with exactly the tips quoted to them, never more.
    function invariant_CallersReceiveOnlyQuotedTips() public view {
        uint256 got;
        for (uint256 i; i < handler.callerCount(); ++i) {
            got += usdc.balanceOf(handler.callers(i));
        }
        assertEq(got, handler.tipsQuoted());
    }

    /// The rolling window never shows more than a policy's daily limit left to spend (remainingDaily <= dailyLimit).
    /// The bound on the spend inside any 24 hours is checked by DailyWindow.t.sol, which keeps the full history.
    function invariant_RemainingWithinDailyLimit() public view {
        for (uint256 i; i < handler.policyCount(); ++i) {
            uint256 id = handler.policyIds(i);
            ProtectionManager.Policy memory pol = manager.policy(id);
            assertLe(manager.remainingDaily(id), pol.params.dailyLimit);
        }
    }

    /// v4: no execution repays less than 2.00 without clearing the debt, and the tip (tipBps <= 50) is at most
    /// 0.5 % of every repayment except a final payoff.
    function invariant_NoSmallRepaymentAndTipAtMostHalfPercent() public view {
        assertEq(handler.smallPartialRepayments(), 0, "repayment below 2.00 that left debt");
        assertEq(handler.tipsAboveHalfPercent(), 0, "tip above 0.5 %");
    }

    /// The executor holds only what strangers donated to it: an execution leaves nothing behind.
    function invariant_ExecutorHoldsOnlyDonations() public view {
        assertEq(usdc.balanceOf(address(executor)), handler.ghostDonatedExecutor());
    }

    /// The manager holds only what strangers donated to it; policies never keep funds there.
    function invariant_ManagerHoldsOnlyDonations() public view {
        assertEq(usdc.balanceOf(address(manager)), handler.ghostDonatedManager());
    }
}
