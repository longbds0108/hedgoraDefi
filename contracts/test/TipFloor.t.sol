// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {BaseTest} from "./Base.t.sol";
import {ProtectionManager} from "../src/ProtectionManager.sol";
import {AdminOps} from "./helpers/AdminOps.sol";

/// Item 9 (v5.x): the tip floor follows the gas price (basefee x measured gas x margin, in the debt token), and the tip
/// never exceeds MAX_TIP_BPS (0.5 %) of the repayment, the policy's tipMax, or the allocation.
contract TipFloorTest is BaseTest {
    function setUp() public override {
        super.setUp();
        _openPosition(alice, marketUsd, 1e8, 10_000 * USD); // collateral 6,000 at price 6,000: HF 0.48
        feedUsd.setPrice(6_000e8);
    }

    function _quoteTip(uint256 maxPer, uint16 tipBps, uint256 tipMax) internal returns (uint256 tip, uint256 amount) {
        _fundReserve(alice, usdc, maxPer);
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        p.maxPerExecution = maxPer;
        p.dailyLimit = maxPer;
        p.tipBps = tipBps;
        p.tipMax = tipMax;
        uint256 id = _create(alice, p, maxPer);
        ProtectionManager.Quote memory q = manager.quote(id);
        return (q.tip, q.amount);
    }

    /// At 25 gwei the floor is 0.0105 USDC (300,000 gas x 1.4 at 25 gwei, in 6-dp units): above a 0.1 % tip on 4 USDC.
    function test_FloorFollowsTheBasefee() public {
        vm.fee(25 gwei);
        (uint256 tip,) = _quoteTip(4 * USD, 10, 10 * USD);
        assertEq(tip, 10_500, "floor at 25 gwei");
    }

    /// During a gas spike (1000 gwei) the floor is 0.42 USDC, but the 0.5 % cap still holds. The budget is 4 USDC: the
    /// tip is 0.02 USDC on the 4 USDC budget, then 0.0199 USDC once the repayment is reduced to leave room for it.
    function test_GasSpikeIsCappedAtHalfAPercent() public {
        vm.fee(1000 gwei);
        (uint256 tip, uint256 amount) = _quoteTip(4 * USD, 10, 10 * USD);
        assertEq(tip, 19_900, "capped at 0.5 % of the repayment");
        assertEq(amount, 3_980_000, "the repayment leaves room for the tip");
        assertLe(tip * 10_000, amount * 50, "never above 0.5 % of the repayment");
        assertLe(amount + tip, 4 * USD, "within the budget");
    }

    /// The tip never exceeds the policy's tipMax (at least MIN_TIP), even when the floor is higher.
    function test_TipMaxStillCaps() public {
        vm.fee(1000 gwei);
        (uint256 tip,) = _quoteTip(4 * USD, 50, 15_000);
        assertEq(tip, 15_000, "tipMax 0.015 USDC");
    }

    /// The admin raises the margin through the timelock. Bounds apply to the queue and the execution.
    function test_GasTipMultiplierIsTimelockedAndBounded() public {
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.InvalidParams.selector, "gas multiplier"));
        manager.queueSetGasTipMultiplier(9_999);
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.InvalidParams.selector, "gas multiplier"));
        manager.queueSetGasTipMultiplier(30_001);

        uint256 t = block.timestamp;
        vm.prank(admin);
        manager.queueSetGasTipMultiplier(20_000);
        assertEq(manager.gasTipMultiplierBps(), 14_000, "not yet");
        vm.warp(t + 1 days - 1);
        vm.prank(admin);
        vm.expectRevert();
        manager.executeSetGasTipMultiplier(20_000);
        vm.warp(t + 1 days);
        vm.prank(admin);
        manager.executeSetGasTipMultiplier(20_000);
        assertEq(manager.gasTipMultiplierBps(), 20_000);
    }
}
