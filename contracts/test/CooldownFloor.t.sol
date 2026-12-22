// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {BaseTest} from "./Base.t.sol";
import {ProtectionManager} from "../src/ProtectionManager.sol";
import {ILendingAdapter} from "../src/interfaces/ILendingAdapter.sol";
import {SettableAdapter} from "./helpers/SettableAdapter.sol";
import {AdminOps} from "./helpers/AdminOps.sol";

/// Item 3 (v5.x): a cooldown below 60 seconds is refused. The cooldown does not hold back a full payoff.
contract CooldownFloorTest is BaseTest {
    SettableAdapter internal settable;
    bytes32 internal constant POS = bytes32(uint256(7));

    function setUp() public override {
        super.setUp();
        settable = new SettableAdapter();
        AdminOps.setAdapter(manager, admin, address(settable), true);
    }

    function _setState(uint256 cv, uint256 debt) internal {
        settable.set(ILendingAdapter.PositionState({
            owner: alice,
            debtToken: address(usdc),
            debt: debt,
            collateralValue: cv,
            lt: 0.8e18,
            priceUpdatedAt: block.timestamp
        }));
    }

    function _policy(uint32 cooldown) internal returns (uint256) {
        _fundReserve(alice, usdc, 100 * USD);
        ProtectionManager.Params memory p = ProtectionManager.Params({
            adapter: address(settable),
            positionId: POS,
            trigger: 1.3e18,
            target: 1.6e18,
            maxPerExecution: 100 * USD,
            dailyLimit: 100 * USD,
            cooldown: cooldown,
            expiry: uint64(block.timestamp + 90 days),
            tipBps: 0,
            tipMax: 0,
            keeperOnly: false
        });
        return _create(alice, p, 100 * USD);
    }

    function test_CooldownBelowSixtySecondsIsRefused() public {
        _setState(6 * USD, 10 * USD);
        ProtectionManager.Params memory p = ProtectionManager.Params({
            adapter: address(settable),
            positionId: POS,
            trigger: 1.3e18,
            target: 1.6e18,
            maxPerExecution: 100 * USD,
            dailyLimit: 100 * USD,
            cooldown: 59,
            expiry: uint64(block.timestamp + 90 days),
            tipBps: 0,
            tipMax: 0,
            keeperOnly: false
        });
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.InvalidParams.selector, "cooldown"));
        manager.createPolicy(p, 0);
    }

    function test_CooldownOfSixtySecondsIsAccepted() public {
        _setState(6 * USD, 10 * USD);
        uint256 id = _policy(60);
        assertEq(manager.policy(id).params.cooldown, 60);
    }

    /// A partial repayment inside the cooldown waits; a payoff of the whole debt does not.
    function test_PayoffIsNotHeldBackByTheCooldown() public {
        _setState(6 * USD, 10 * USD); // HF 0.48, desired 7 USD
        uint256 id = _policy(3600);
        _execute(id); // the partial repayment: 7 USD, debt 3, HF 1.6
        assertEq(settable.positionState(POS).debt, 3 * USD);

        // inside the cooldown, a partial repayment is held back
        _setState(6 * USD, 10 * USD);
        assertEq(uint8(manager.quote(id).skip), uint8(ProtectionManager.Skip.Cooldown), "partial waits");

        // inside the cooldown, the whole remaining debt is payable (collateral value 0): it goes through
        _setState(0, 3 * USD);
        ProtectionManager.Quote memory q = manager.quote(id);
        assertEq(uint8(q.skip), uint8(ProtectionManager.Skip.None), "payoff is not held back");
        assertEq(q.amount, 3 * USD, "the whole debt");
        _execute(id);
        assertEq(settable.positionState(POS).debt, 0, "paid off inside the cooldown");
    }
}
