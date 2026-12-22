// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {BaseTest} from "./Base.t.sol";
import {ProtectionManager} from "../src/ProtectionManager.sol";
import {ILendingAdapter} from "../src/interfaces/ILendingAdapter.sol";
import {AdminOps} from "./helpers/AdminOps.sol";

/// @dev Adapter whose reported state can be edited, to reach skips the real mock cannot produce
///      (owner change, debt token change, a price timestamp in the future).
contract EditableAdapter is ILendingAdapter {
    PositionState internal s;

    function set(PositionState memory s_) external {
        s = s_;
    }

    function positionState(bytes32) external view returns (PositionState memory) {
        return s;
    }

    function repay(bytes32, uint256) external pure {
        revert("not used");
    }
}

/// Exact boundaries of every rule in _quote, and agreement between quote() and executeProtection().
/// Fixture: alice holds 0.1 cirBTC at 80,000 (value 8,000 USDC), LT 0.8, debt 4,000: HF 1.6.
/// Policy: trigger 1.3, target 1.6, max 1,000 per run, 1,500 a day, cooldown 1 h, 90 days.
contract BoundariesTest is BaseTest {
    uint256 internal id;

    function setUp() public override {
        super.setUp();
        _openPosition(alice, marketUsd, 0.1e8, 4_000 * USD);
        _fundReserve(alice, usdc, 3_000 * USD);
        id = _create(alice, _params(adapterUsd, alice), 3_000 * USD);
    }

    function _skip(uint256 pid) internal view returns (ProtectionManager.Skip) {
        return manager.quote(pid).skip;
    }

    // ------------------------------------------------------------------ trigger

    /// 65,000 gives value 6,500, so HF = 6,500 * 0.8 / 4,000 = 1.3 exactly. "At or below" executes.
    function test_Trigger_ExactlyAtTriggerExecutes() public {
        feedUsd.setPrice(65_000e8);
        ProtectionManager.Quote memory q = manager.quote(id);
        assertEq(q.hf, 1.3e18);
        assertEq(uint8(q.skip), uint8(ProtectionManager.Skip.None));
        assertGt(_execute(id), 0);
    }

    /// Collateral value is truncated to 1e-6 USDC, so the smallest price step that moves HF here is
    /// 1e-5 USD per cirBTC (1,000 feed units on 0.1 cirBTC). One step above the trigger is skipped.
    function test_Trigger_SmallestStepAboveIsSkipped() public {
        feedUsd.setPrice(65_000e8 + 999);
        assertEq(manager.quote(id).hf, 1.3e18, "sub-unit price moves are truncated away");
        feedUsd.setPrice(65_000e8 + 1_000);
        ProtectionManager.Quote memory q = manager.quote(id);
        assertGt(q.hf, 1.3e18);
        assertEq(uint8(q.skip), uint8(ProtectionManager.Skip.AboveTrigger));
        uint32 ver = manager.policy(id).version;
        vm.prank(keeper);
        vm.expectRevert(
            abi.encodeWithSelector(ProtectionManager.NotExecutable.selector, ProtectionManager.Skip.AboveTrigger)
        );
        manager.executeProtection(id, ver);
    }

    // ------------------------------------------------------------------ amount and rounding

    /// With no cap binding, the amount brings HF to the target or just above (desired rounds up).
    function test_Amount_UncappedReachesTarget_AndMatchesQuote() public {
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        p.maxPerExecution = 3_000 * USD;
        p.dailyLimit = 3_000 * USD;
        vm.prank(alice);
        manager.updatePolicy(id, p);
        feedUsd.setPrice(60_000e8); // HF 1.2

        ProtectionManager.Quote memory q = manager.quote(id);
        // desired = 4,000 - floor(6,000 * 0.8 / 1.6) = 4,000 - 3,000 = 1,000
        assertEq(q.desired, 1_000 * USD);
        assertEq(q.amount, q.desired);

        vm.expectEmit(true, true, true, false, address(manager));
        emit ProtectionManager.ProtectionExecuted(id, keeper, address(usdc), 0, 0, 0, 0, 0, 0);
        uint256 paid = _execute(id);
        assertEq(paid, q.amount, "executed amount equals the quoted amount");
        assertEq(marketUsd.debtOf(alice), 3_000 * USD);
        assertGe(marketUsd.healthFactor(alice), p.target, "target reached");
    }

    /// Odd numbers: the repayment never leaves HF below target because of rounding.
    function testFuzz_Amount_RoundingNeverUndershootsTarget(uint256 price) public {
        price = bound(price, 40_000e8, 64_999e8);
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        p.maxPerExecution = 4_000 * USD;
        p.dailyLimit = 4_000 * USD;
        vm.prank(alice);
        manager.updatePolicy(id, p);
        feedUsd.setPrice(int256(price));
        ProtectionManager.Quote memory q = manager.quote(id);
        if (q.amount < q.desired) return; // allocation (3,000) binds at deep drops
        _execute(id);
        assertGe(marketUsd.healthFactor(alice), p.target);
        assertLe(q.amount, q.debt, "never more than the debt");
    }

    /// maxPerExecution below what the target needs: exactly the cap is paid and HF stays under target.
    function test_Amount_MaxPerExecutionBindsAndHfStaysBelowTarget() public {
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        p.maxPerExecution = 200 * USD;
        p.dailyLimit = 1_500 * USD;
        vm.prank(alice);
        manager.updatePolicy(id, p);
        feedUsd.setPrice(60_000e8);
        ProtectionManager.Quote memory q = manager.quote(id);
        assertEq(q.desired, 1_000 * USD);
        assertEq(q.amount, 200 * USD);
        _execute(id);
        uint256 hfAfter = marketUsd.healthFactor(alice);
        // 6,000 * 0.8 / 3,800
        assertEq(hfAfter, (6_000 * USD * 0.8e18) / (3_800 * USD));
        assertLt(hfAfter, p.target);
    }

    // ------------------------------------------------------------------ cooldown

    function test_Cooldown_ExactBoundary() public {
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        p.maxPerExecution = 100 * USD;
        vm.prank(alice);
        manager.updatePolicy(id, p);
        feedUsd.setPrice(60_000e8);
        _execute(id);
        uint256 last = block.timestamp;

        vm.warp(last + 1 hours - 1);
        feedUsd.setPrice(60_000e8);
        assertEq(uint8(_skip(id)), uint8(ProtectionManager.Skip.Cooldown));

        vm.warp(last + 1 hours);
        feedUsd.setPrice(60_000e8);
        assertEq(uint8(_skip(id)), uint8(ProtectionManager.Skip.None));
        _execute(id);
    }

    // ------------------------------------------------------------------ expiry

    function test_Expiry_ExactBoundary() public {
        feedUsd.setPrice(60_000e8);
        uint64 expiry = manager.policy(id).params.expiry;

        vm.warp(expiry - 1);
        feedUsd.setPrice(60_000e8);
        assertEq(uint8(_skip(id)), uint8(ProtectionManager.Skip.None));

        vm.warp(expiry);
        feedUsd.setPrice(60_000e8);
        assertEq(uint8(_skip(id)), uint8(ProtectionManager.Skip.Expired));
        uint32 ver = manager.policy(id).version;
        vm.prank(keeper);
        vm.expectRevert(
            abi.encodeWithSelector(ProtectionManager.NotExecutable.selector, ProtectionManager.Skip.Expired)
        );
        manager.executeProtection(id, ver);
    }

    // ------------------------------------------------------------------ oracle freshness

    function test_Oracle_AgeExactlyAtMaxIsFresh_OneSecondMoreIsStale() public {
        feedUsd.setPrice(60_000e8);
        uint256 set = block.timestamp;
        vm.warp(set + 1 hours);
        assertEq(uint8(_skip(id)), uint8(ProtectionManager.Skip.None));
        vm.warp(set + 1 hours + 1);
        assertEq(uint8(_skip(id)), uint8(ProtectionManager.Skip.StalePrice));
    }

    // ------------------------------------------------------------------ pause / revoke in the trigger zone

    function test_PausedInTriggerZone_NothingMoves() public {
        vm.prank(alice);
        manager.pausePolicy(id);
        feedUsd.setPrice(60_000e8);
        assertEq(uint8(_skip(id)), uint8(ProtectionManager.Skip.NotActive));
        uint256 alloc = vault.allocation(id);
        uint32 ver = manager.policy(id).version;
        vm.prank(keeper);
        vm.expectRevert(
            abi.encodeWithSelector(ProtectionManager.NotExecutable.selector, ProtectionManager.Skip.NotActive)
        );
        manager.executeProtection(id, ver);
        assertEq(vault.allocation(id), alloc, "allocation untouched while paused");
        assertEq(marketUsd.debtOf(alice), 4_000 * USD);
    }

    function test_RevokedInTriggerZone_AllocationFreedAndWithdrawable() public {
        feedUsd.setPrice(60_000e8);
        uint256 freeBefore = vault.freeBalance(alice, address(usdc));
        uint256 alloc = vault.allocation(id);
        vm.prank(alice);
        manager.revokePolicy(id);
        assertEq(uint8(_skip(id)), uint8(ProtectionManager.Skip.NotActive));
        assertEq(vault.allocation(id), 0);
        assertEq(vault.freeBalance(alice, address(usdc)), freeBefore + alloc);

        uint32 ver = manager.policy(id).version;
        vm.prank(keeper);
        vm.expectRevert(
            abi.encodeWithSelector(ProtectionManager.NotExecutable.selector, ProtectionManager.Skip.NotActive)
        );
        manager.executeProtection(id, ver);

        uint256 balBefore = usdc.balanceOf(alice);
        vm.prank(alice);
        vault.withdraw(address(usdc), freeBefore + alloc);
        assertEq(usdc.balanceOf(alice), balBefore + freeBefore + alloc);
        assertEq(manager.livePolicyOf(address(adapterUsd), adapterUsd.positionIdOf(alice)), 0);
    }

    // ------------------------------------------------------------------ skips that need an editable adapter

    function _editable() internal returns (EditableAdapter a, uint256 pid) {
        a = new EditableAdapter();
        a.set(
            ILendingAdapter.PositionState({
                owner: bob,
                debtToken: address(usdc),
                debt: 1_000 * USD,
                collateralValue: 1_500 * USD,
                lt: 0.8e18,
                priceUpdatedAt: block.timestamp
            })
        );
        AdminOps.setAdapter(manager, admin, address(a), true);
        ProtectionManager.Params memory p = ProtectionManager.Params({
            adapter: address(a),
            positionId: bytes32(uint256(1)),
            trigger: 1.3e18,
            target: 1.6e18,
            maxPerExecution: 100 * USD,
            dailyLimit: 100 * USD,
            cooldown: 60,
            expiry: uint64(block.timestamp + 1 days),
            tipBps: 0,
            tipMax: 0,
            keeperOnly: false
        });
        pid = _create(bob, p, 0);
    }

    function test_Skip_OwnerChanged() public {
        (EditableAdapter a, uint256 pid) = _editable();
        a.set(
            ILendingAdapter.PositionState({
                owner: alice,
                debtToken: address(usdc),
                debt: 1_000 * USD,
                collateralValue: 1_500 * USD,
                lt: 0.8e18,
                priceUpdatedAt: block.timestamp
            })
        );
        assertEq(uint8(_skip(pid)), uint8(ProtectionManager.Skip.OwnerChanged));
    }

    function test_Skip_WrongToken() public {
        (EditableAdapter a, uint256 pid) = _editable();
        a.set(
            ILendingAdapter.PositionState({
                owner: bob,
                debtToken: address(eurc),
                debt: 1_000 * USD,
                collateralValue: 1_500 * USD,
                lt: 0.8e18,
                priceUpdatedAt: block.timestamp
            })
        );
        assertEq(uint8(_skip(pid)), uint8(ProtectionManager.Skip.WrongToken));
    }

    function test_Skip_PriceTimestampInTheFutureIsStale() public {
        (EditableAdapter a, uint256 pid) = _editable();
        a.set(
            ILendingAdapter.PositionState({
                owner: bob,
                debtToken: address(usdc),
                debt: 1_000 * USD,
                collateralValue: 1_500 * USD,
                lt: 0.8e18,
                priceUpdatedAt: block.timestamp + 1
            })
        );
        assertEq(uint8(_skip(pid)), uint8(ProtectionManager.Skip.StalePrice));
    }

    function test_Skip_AdapterDisabledAfterCreation() public {
        (EditableAdapter a, uint256 pid) = _editable();
        AdminOps.setAdapter(manager, admin, address(a), false);
        assertEq(uint8(_skip(pid)), uint8(ProtectionManager.Skip.AdapterDisabled));
    }

    /// Skip order: an inactive policy reports NotActive even when everything else is also wrong.
    function test_Skip_OrderNotActiveFirst() public {
        (EditableAdapter a, uint256 pid) = _editable();
        vm.prank(bob);
        manager.pausePolicy(pid);
        AdminOps.setAdapter(manager, admin, address(a), false);
        assertEq(uint8(_skip(pid)), uint8(ProtectionManager.Skip.NotActive));
    }
}
