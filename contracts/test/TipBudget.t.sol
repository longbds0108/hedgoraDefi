// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {BaseTest} from "./Base.t.sol";
import {AdminOps} from "./helpers/AdminOps.sol";
import {ProtectionManager} from "../src/ProtectionManager.sol";
import {ILendingAdapter} from "../src/interfaces/ILendingAdapter.sol";
import {SettableAdapter} from "./helpers/SettableAdapter.sol";

/// @dev A policy's budget must leave a repayment of at least minRepay once the tip is taken out: the contract sizes
///      amount + tip <= budget, so a 2.00 budget with a tip repays 1.99, which RepayTooSmall refuses. Creation,
///      update and preview refuse such terms (budget - tip(budget) < minRepay). The web form does the same
///      (minRepayBudget in apps/web/lib/presets.ts).
contract TipBudgetTest is BaseTest {
    SettableAdapter internal adapter;
    uint256 internal constant MIN_TIP = 10_000;

    function setUp() public override {
        super.setUp();
        adapter = new SettableAdapter();
        // debt 4,000 with collateral 4,000 at LT 80 %: health factor 0.8, below the 1.3 trigger
        adapter.set(
            ILendingAdapter.PositionState({
                owner: alice,
                debtToken: address(usdc),
                debt: 4_000 * USD,
                collateralValue: 4_000 * USD,
                lt: 0.8e18,
                priceUpdatedAt: block.timestamp
            })
        );
        AdminOps.setAdapter(manager, admin, address(adapter), true);
    }

    function _p(uint256 maxPer, uint16 bps, uint256 tipMax) internal view returns (ProtectionManager.Params memory p) {
        p = ProtectionManager.Params({
            adapter: address(adapter),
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
    }

    function _refusedMaxPer() internal pure returns (bytes memory) {
        return abi.encodeWithSelector(ProtectionManager.InvalidParams.selector, "maxPerExecution");
    }

    /// The contract's tip for a repayment (ProtectionManager._tipOf), replicated for the predicate.
    function _tipOf(uint16 bps, uint256 tipMax, uint256 amount) internal pure returns (uint256 tip) {
        if (bps == 0 || tipMax == 0) return 0;
        tip = (amount * bps) / 10_000;
        if (tip < MIN_TIP) tip = MIN_TIP;
        if (tip > tipMax) tip = tipMax;
        if (tip > amount) tip = amount;
    }

    function test_TipAtTwoUnitBudget_RefusedAtCreate() public {
        _fundReserve(alice, usdc, 2 * USD);
        ProtectionManager.Params memory p = _p(2 * USD, 10, 1 * USD);
        vm.expectRevert(_refusedMaxPer());
        vm.prank(alice);
        manager.createPolicy(p, 2 * USD);
    }

    function test_TipAtTwoUnitBudget_RefusedByPreviewAndUpdate() public {
        ProtectionManager.Params memory p = _p(2 * USD, 10, 1 * USD);
        vm.expectRevert(_refusedMaxPer());
        manager.previewPolicy(p, 2 * USD);

        _fundReserve(alice, usdc, 2_01 * USD / 100);
        vm.prank(alice);
        uint256 id = manager.createPolicy(_p(2_01 * USD / 100, 10, 1 * USD), 2_01 * USD / 100);
        vm.prank(alice);
        vm.expectRevert(_refusedMaxPer());
        manager.updatePolicy(id, p);
    }

    /// The smallest budget that works with the default tip (0.1 %, floor 0.01): 2.01. It repays 2.00 and the tip.
    function test_BudgetOf2_01WithDefaultTip_RepaysTwoUnits() public {
        uint256 budget = 2_010_000;
        _fundReserve(alice, usdc, budget);
        uint256 id = _create(alice, _p(budget, 10, 1 * USD), budget);
        ProtectionManager.Quote memory q = manager.quote(id);
        assertEq(uint8(q.skip), uint8(ProtectionManager.Skip.None));
        assertEq(q.amount, 2 * USD, "a 2.00 repayment");
        assertEq(q.tip, MIN_TIP, "and the 0.01 tip");
    }

    /// Creation accepts exactly the budgets whose repayment after the tip is at least 2.00, and an accepted policy
    /// quotes a repayment of at least 2.00 within its budget.
    function testFuzz_CreateAcceptsExactlyTheBudgetsThatRepayTwo(uint16 bps, uint256 tipMax, uint256 maxPer) public {
        bps = uint16(bound(bps, 0, 50));
        tipMax = bound(tipMax, MIN_TIP, 10 * USD);
        maxPer = bound(maxPer, 2 * USD, 4 * USD);
        uint256 tip = _tipOf(bps, tipMax, maxPer);
        bool ok = maxPer - tip >= 2 * USD;

        _fundReserve(alice, usdc, maxPer);
        ProtectionManager.Params memory p = _p(maxPer, bps, tipMax);
        if (!ok) {
            vm.expectRevert(_refusedMaxPer());
            vm.prank(alice);
            manager.createPolicy(p, maxPer);
            return;
        }
        uint256 id = _create(alice, p, maxPer);
        ProtectionManager.Quote memory q = manager.quote(id);
        assertEq(uint8(q.skip), uint8(ProtectionManager.Skip.None), "accepted terms execute");
        assertGe(q.amount, 2 * USD, "at least 2.00 repaid");
        assertLe(q.amount + q.tip, maxPer, "within the budget");
    }

    /// The same table as tests/presets.test.ts (minRepayBudget(6, bps, tipMax)): the web's minimum budget is accepted
    /// by the contract, and one cent less is refused.
    function test_MinBudgetMatchesTheWebForm() public {
        _checkMinBudget(10, 1 * USD, 2_010_000);
        _checkMinBudget(0, 0, 2_000_000);
        _checkMinBudget(50, 1 * USD, 2_020_000);
        _checkMinBudget(10, 10_000, 2_010_000);
    }

    function _checkMinBudget(uint16 bps, uint256 cap, uint256 minBudget) internal {
        ProtectionManager.Params memory ok = _p(minBudget, bps, cap);
        manager.previewPolicy(ok, minBudget);
        ProtectionManager.Params memory less = _p(minBudget - 10_000, bps, cap);
        vm.expectRevert(_refusedMaxPer());
        manager.previewPolicy(less, minBudget - 10_000);
    }
}
