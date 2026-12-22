// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {BaseTest} from "./Base.t.sol";
import {AdminOps} from "./helpers/AdminOps.sol";
import {ProtectionManager} from "../src/ProtectionManager.sol";
import {RepayExecutor} from "../src/RepayExecutor.sol";
import {ILendingAdapter} from "../src/interfaces/ILendingAdapter.sol";

/// Adapter that takes the repayment but misreports what happened, to show the tip is never paid for an unverified
/// repayment. mode 0: debt unchanged; mode 1: debt falls by half the amount; mode 2: debt falls by the full amount but
/// the collateral value collapses, so the health factor does not improve; mode 3: debt falls by the full amount but
/// half the tokens are pushed back into the executor during the call (Slither reentrancy-balance scenario).
contract LyingAdapter is ILendingAdapter {
    PositionState internal s;
    uint8 public mode;

    function set(PositionState memory s_, uint8 mode_) external {
        s = s_;
        mode = mode_;
    }

    function positionState(bytes32) external view returns (PositionState memory) {
        return s;
    }

    function repay(bytes32, uint256 amount) external {
        IERC20(s.debtToken).transferFrom(msg.sender, address(this), amount);
        if (mode == 1) s.debt -= amount / 2;
        if (mode == 2) {
            s.debt -= amount;
            s.collateralValue = s.collateralValue / 4;
        }
        if (mode == 3) {
            s.debt -= amount;
            IERC20(s.debtToken).transfer(msg.sender, amount / 2);
        }
    }
}

/// FIX 5: tip floor (MIN_TIP), tip never above the repayment or a cap, amount + tip within the budget, and no tip
/// without a verified repayment.
contract TipEconomicsTest is BaseTest {
    uint256 internal id;
    address internal carol = makeAddr("carol");

    function setUp() public override {
        super.setUp();
        _openPosition(alice, marketUsd, 0.1e8, 4_000 * USD);
        _fundReserve(alice, usdc, 3_000 * USD);
        id = _create(alice, _params(adapterUsd, alice), 3_000 * USD);
    }

    function _policy(uint16 bps, uint256 tipMax, uint256 maxPer) internal {
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        p.tipBps = bps;
        p.tipMax = tipMax;
        p.maxPerExecution = maxPer;
        p.dailyLimit = maxPer > p.dailyLimit ? maxPer : p.dailyLimit;
        vm.prank(alice);
        manager.updatePolicy(id, p);
    }

    function test_MinTipIsOneCent() public view {
        assertEq(manager.MIN_TIP(), 10_000); // 0.01 of a 6-dp stablecoin
        assertGe(manager.MIN_TIP(), 7_269, "covers the measured execution gas, 0.0072688 USDC (apps/web/lib/tip.ts)");
    }

    function test_TipMaxBelowFloorRejected_AtCreateAndUpdate() public {
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        p.tipBps = 1;
        p.tipMax = 9_999;
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.InvalidParams.selector, "tipMax"));
        manager.updatePolicy(id, p);

        _openPosition(bob, marketUsd, 0.1e8, 1_000 * USD);
        ProtectionManager.Params memory pb = _params(adapterUsd, bob);
        pb.tipBps = 10;
        pb.tipMax = 9_999;
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.InvalidParams.selector, "tipMax"));
        manager.createPolicy(pb, 0);
        pb.tipMax = 10_000;
        vm.prank(bob);
        manager.createPolicy(pb, 0);
    }

    function test_NoTipOfferedMeansNoTip_EvenWithACap() public {
        _policy(0, 100 * USD, 1_000 * USD);
        feedUsd.setPrice(60_000e8);
        assertEq(manager.quote(id).tip, 0);
        assertEq(manager.quote(id).amount, 1_000 * USD);
    }

    /// 5 USDC budget at 0.1 %: the percentage is 0.005, below the floor, so the tip is 0.01.
    function test_FloorPaidOnASmallRepayment() public {
        _policy(10, 1 * USD, 5 * USD);
        feedUsd.setPrice(60_000e8);
        ProtectionManager.Quote memory q = manager.quote(id);
        assertEq(q.tip, 10_000);
        assertEq(q.amount, 5 * USD - 10_000);
        uint32 ver = manager.policy(id).version;
        vm.prank(carol);
        manager.executeProtection(id, ver);
        assertEq(usdc.balanceOf(carol), 10_000);
    }

    /// 1,000 USDC at 0.1 %: the percentage (1.00 minus rounding) is above the floor and below the cap.
    function test_PercentageAboveTheFloor() public {
        _policy(10, 5 * USD, 1_001 * USD);
        feedUsd.setPrice(60_000e8);
        ProtectionManager.Quote memory q = manager.quote(id);
        assertEq(q.amount, 1_000 * USD, "desired 1,000; 1,000 + 1 tip fits the 1,001 budget");
        assertEq(q.tip, 1 * USD);
    }

    function _allocation(uint256 amount) internal {
        vm.startPrank(alice);
        manager.decreaseAllocation(id, vault.allocation(id) - amount);
        vm.stopPrank();
    }

    /// v3 repaid 0.005 with a 0.005 tip here (tip = 100 % of the repayment). v4: an allocation of 0.015 gives a
    /// repayment below 2.00 that does not clear the debt, so the policy is skipped (RepayTooSmall) and nothing is paid.
    function test_TinyAllocationIsRefused_NoTipAboveHalfAPercent() public {
        _policy(50, 1 * USD, 5 * USD);
        _allocation(15_000);
        feedUsd.setPrice(60_000e8);
        ProtectionManager.Quote memory q = manager.quote(id);
        assertEq(uint8(q.skip), uint8(ProtectionManager.Skip.RepayTooSmall));
        assertGt(q.amount, 0, "the quote still shows the repayment it refused");
        assertLe(q.amount + q.tip, 15_000);
        assertLe(q.tip * 10_000, q.amount * 50, "the tip stays at 0.5 % or less");
        uint32 ver = manager.policy(id).version;
        vm.prank(carol);
        vm.expectRevert(
            abi.encodeWithSelector(ProtectionManager.NotExecutable.selector, ProtectionManager.Skip.RepayTooSmall)
        );
        manager.executeProtection(id, ver);
        assertEq(usdc.balanceOf(carol), 0);
    }

    /// A budget at the floor cannot fund a repayment of 2.00 or more: the 0.5 % cap leaves a tiny repayment, which is
    /// refused as too small. Nothing executes, nothing is paid.
    function test_BudgetAtTheFloorRepaysNothing() public {
        _policy(50, 1 * USD, 5 * USD);
        _allocation(10_000);
        feedUsd.setPrice(60_000e8);
        ProtectionManager.Quote memory q = manager.quote(id);
        assertEq(uint8(q.skip), uint8(ProtectionManager.Skip.RepayTooSmall));
        assertLt(q.amount, manager.minRepay(address(usdc)));
        assertLe(q.amount + q.tip, 10_000);
        assertLe(q.tip * 10_000, q.amount * 50, "the tip stays at 0.5 % or less");
        uint32 ver = manager.policy(id).version;
        vm.prank(carol);
        vm.expectRevert(
            abi.encodeWithSelector(ProtectionManager.NotExecutable.selector, ProtectionManager.Skip.RepayTooSmall)
        );
        manager.executeProtection(id, ver);
    }

    /// amount + tip <= budget for any limits, including budgets around the floor.
    function testFuzz_AmountPlusTipWithinBudget(
        uint256 maxPer,
        uint256 daily,
        uint256 alloc,
        uint16 bps,
        uint256 tipMax,
        uint256 price,
        bool tiny
    ) public {
        bps = uint16(bound(bps, 0, 50));
        maxPer = bound(maxPer, _minBudget(bps), 2_000 * USD);
        daily = bound(daily, maxPer, maxPer * 3);
        alloc = tiny ? bound(alloc, 0, 3 * USD) : bound(alloc, 0, 3_000 * USD);
        tipMax = bps > 0 ? bound(tipMax, manager.MIN_TIP(), 500 * USD) : bound(tipMax, 0, 500 * USD);
        price = bound(price, 30_000e8, 64_999e8);

        vm.startPrank(alice);
        manager.decreaseAllocation(id, vault.allocation(id));
        if (alloc > 0) manager.increaseAllocation(id, alloc);
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        p.maxPerExecution = maxPer;
        p.dailyLimit = daily;
        p.tipBps = bps;
        p.tipMax = tipMax;
        manager.updatePolicy(id, p);
        vm.stopPrank();
        feedUsd.setPrice(int256(price));

        uint256 budget = alloc < maxPer ? alloc : maxPer;
        budget = budget < manager.remainingDaily(id) ? budget : manager.remainingDaily(id);
        ProtectionManager.Quote memory q = manager.quote(id);
        assertLe(q.amount + q.tip, budget, "amount + tip <= budget");
        assertLe(q.tip, q.amount, "tip <= repayment");
        assertLe(q.tip, tipMax, "tip <= tipMax");
        if (q.skip != ProtectionManager.Skip.None) {
            uint256 allocSkipped = vault.allocation(id);
            uint32 v = manager.policy(id).version;
            vm.prank(carol);
            vm.expectPartialRevert(ProtectionManager.NotExecutable.selector);
            manager.executeProtection(id, v);
            assertEq(usdc.balanceOf(carol), 0, "no tip on a skip");
            assertEq(vault.allocation(id), allocSkipped);
            return;
        }
        assertTrue(q.amount >= 2 * USD || q.amount == q.debt, "an executable repayment is >= 2.00 or a payoff");
        uint256 allocBefore = vault.allocation(id);
        uint32 ver = manager.policy(id).version;
        vm.prank(carol);
        manager.executeProtection(id, ver);
        assertEq(usdc.balanceOf(carol), q.tip);
        assertEq(allocBefore - vault.allocation(id), q.amount + q.tip, "exactly amount + tip left the allocation");
    }

    /// The tip is paid only after RepayExecutor and the HF check accept the repayment. A misreporting adapter makes
    /// the whole call revert: the caller gets nothing and the allocation is untouched.
    function testFuzz_NoTipWithoutAVerifiedRepayment(uint8 mode, uint16 bps, uint256 tipMax, uint256 maxPer) public {
        mode = uint8(bound(mode, 0, 3));
        bps = uint16(bound(bps, 1, 50));
        tipMax = bound(tipMax, manager.MIN_TIP(), 50 * USD);
        maxPer = bound(maxPer, 3 * USD, 100 * USD); // repayment after the tip stays >= 2.00 (v4 RepayTooSmall)

        LyingAdapter a = new LyingAdapter();
        a.set(
            ILendingAdapter.PositionState({
                owner: bob,
                debtToken: address(usdc),
                debt: 1_000 * USD,
                collateralValue: 1_500 * USD,
                lt: 0.8e18,
                priceUpdatedAt: block.timestamp
            }),
            mode
        );
        AdminOps.setAdapter(manager, admin, address(a), true);
        _fundReserve(bob, usdc, 200 * USD);
        ProtectionManager.Params memory p = ProtectionManager.Params({
            adapter: address(a),
            positionId: bytes32(uint256(7)),
            trigger: 1.3e18,
            target: 1.6e18,
            maxPerExecution: maxPer,
            dailyLimit: maxPer,
            cooldown: 60,
            expiry: uint64(block.timestamp + 1 days),
            tipBps: bps,
            tipMax: tipMax,
            keeperOnly: false
        });
        vm.prank(bob);
        uint256 pid = manager.createPolicy(p, 200 * USD);
        ProtectionManager.Quote memory q = manager.quote(pid);
        assertEq(uint8(q.skip), uint8(ProtectionManager.Skip.None));
        assertGt(q.tip, 0, "a tip is quoted");

        uint32 ver = manager.policy(pid).version;
        if (mode == 2) {
            vm.expectPartialRevert(ProtectionManager.HfNotImproved.selector);
        } else if (mode == 3) {
            vm.expectRevert(RepayExecutor.FundsLeftOver.selector);
        } else {
            vm.expectPartialRevert(RepayExecutor.RepayNotApplied.selector);
        }
        vm.prank(carol);
        manager.executeProtection(pid, ver);
        assertEq(usdc.balanceOf(carol), 0, "no tip");
        assertEq(vault.allocation(pid), 200 * USD, "allocation untouched");
    }
}
