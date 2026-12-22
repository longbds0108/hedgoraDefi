// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {BaseTest} from "./Base.t.sol";
import {AdminOps} from "./helpers/AdminOps.sol";
import {SettableAdapter} from "./helpers/SettableAdapter.sol";
import {ProtectionManager} from "../src/ProtectionManager.sol";
import {ILendingAdapter} from "../src/interfaces/ILendingAdapter.sol";

/// @dev A policy that has expired but was never revoked. Until v5 its record kept the position "protected" forever:
///      a new policy on the same position was refused, and top-ups kept landing in a dead policy. v5 closes an expired
///      policy as part of the next createPolicy (its allocation goes back to its own owner's free balance), refuses
///      top-ups and increases once it has expired, and still lets updatePolicy extend an expired policy.
contract PolicyRenewalTest is BaseTest {
    uint256 internal id;

    function setUp() public override {
        super.setUp();
        _openPosition(alice, marketUsd, 0.1e8, 4_000 * USD);
        _fundReserve(alice, usdc, 2_500 * USD);
        id = _create(alice, _params(adapterUsd, alice), 1_500 * USD);
    }

    /// top-ups pull from the wallet (depositAndAllocate), so the owner must hold and approve the tokens
    function _wallet(address user, uint256 amount) internal {
        usdc.mint(user, amount);
        vm.prank(user);
        usdc.approve(address(vault), type(uint256).max);
    }

    function _expire() internal {
        _warpFresh(91 days); // the policy's expiry is 90 days from creation (Base._params)
    }

    // ------------------------------------------------------------------ re-protecting an expired position

    function test_RecreateAfterExpiry_ClosesTheOldPolicy() public {
        _expire();
        uint256 freeBefore = vault.freeBalance(alice, address(usdc));
        bytes32 pid = adapterUsd.positionIdOf(alice);

        uint256 id2 = _create(alice, _params(adapterUsd, alice), 500 * USD);

        assertGt(id2, id, "a new policy");
        assertEq(manager.livePolicyOf(address(adapterUsd), pid), id2, "the position now points at the new policy");
        assertEq(uint8(manager.policy(id).status), uint8(ProtectionManager.Status.Revoked), "the old one is closed");
        assertEq(vault.allocation(id), 0, "the old allocation is released");
        assertEq(vault.freeBalance(alice, address(usdc)), freeBefore + 1_500 * USD - 500 * USD, "and returned to alice's free balance");
    }

    function test_RecreateBeforeExpiry_StillRefused() public {
        _fundReserve(alice, usdc, 500 * USD);
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.PositionAlreadyProtected.selector, id));
        manager.createPolicy(p, 500 * USD);
    }

    // ------------------------------------------------------------------ funding an expired policy

    function test_TopUpAfterExpiry_Refused() public {
        _expire();
        _wallet(alice, 100 * USD);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.InvalidParams.selector, "expired"));
        manager.topUpPolicy(id, 100 * USD);
    }

    function test_IncreaseAllocationAfterExpiry_Refused() public {
        _expire();
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.InvalidParams.selector, "expired"));
        manager.increaseAllocation(id, 100 * USD);
    }

    function test_TopUpWithPermitAfterExpiry_Refused() public {
        _expire();
        _wallet(alice, 100 * USD);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.InvalidParams.selector, "expired"));
        manager.topUpPolicyWithPermit(id, 100 * USD, block.timestamp, 27, bytes32(0), bytes32(0));
    }

    /// updatePolicy may extend an expired policy (new expiry in the future); after that top-ups work again.
    function test_UpdateExtendsAnExpiredPolicy_ThenTopUpWorks() public {
        _expire();
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        p.expiry = uint64(block.timestamp + 30 days);
        vm.prank(alice);
        manager.updatePolicy(id, p);

        _wallet(alice, 100 * USD);
        uint256 before = vault.allocation(id);
        vm.prank(alice);
        manager.topUpPolicy(id, 100 * USD);
        assertEq(vault.allocation(id), before + 100 * USD, "the extended policy takes the top-up");
    }

    // ------------------------------------------------------------------ who gets the expired allocation

    /// The position changed owner after the policy expired. The new owner re-protects it; the old allocation goes
    /// back to the old owner (the owner of the policy), never to the caller.
    function test_ExpiredAllocationGoesBackToItsOwner_NotTheNewOne() public {
        SettableAdapter a = new SettableAdapter();
        a.set(_state(alice));
        AdminOps.setAdapter(manager, admin, address(a), true);
        _fundReserve(alice, usdc, 1_000 * USD);
        vm.prank(alice);
        uint256 oldId = manager.createPolicy(_settableParams(a, alice), 1_000 * USD);

        vm.warp(block.timestamp + 91 days);
        a.set(_state(bob)); // the position is now bob's
        _fundReserve(bob, usdc, 500 * USD);
        vm.prank(bob);
        uint256 newId = manager.createPolicy(_settableParams(a, bob), 500 * USD);

        assertGt(newId, oldId);
        assertEq(uint8(manager.policy(oldId).status), uint8(ProtectionManager.Status.Revoked));
        assertEq(vault.allocation(oldId), 0);
        // setUp left alice 1_000 free (2_500 funded, 1_500 allocated); her 1_000 policy comes back on top of that
        assertEq(vault.freeBalance(alice, address(usdc)), 2_000 * USD, "alice gets her whole allocation back");
        assertEq(vault.allocation(newId), 500 * USD);
        assertEq(vault.freeBalance(bob, address(usdc)), 0, "bob's free balance went into his own policy only");
    }

    /// Across a close, a re-create and a refused top-up: every owner's free + allocated balance stays within what the
    /// vault holds. (Invariant.t.sol checks the exact equality over random sequences.)
    function test_Conservation_AcrossExpiryAndRecreate() public {
        _expire();
        _wallet(alice, 100 * USD);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.InvalidParams.selector, "expired"));
        manager.topUpPolicy(id, 100 * USD);

        _fundReserve(alice, usdc, 500 * USD);
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        vm.prank(alice);
        manager.createPolicy(p, 500 * USD);

        uint256 held = usdc.balanceOf(address(vault));
        uint256 owned = vault.freeBalance(alice, address(usdc)) + vault.allocatedBalance(alice, address(usdc))
            + vault.freeBalance(bob, address(usdc)) + vault.allocatedBalance(bob, address(usdc));
        assertLe(owned, held);
    }

    function _state(address owner_) internal view returns (ILendingAdapter.PositionState memory) {
        return ILendingAdapter.PositionState({
            owner: owner_,
            debtToken: address(usdc),
            debt: 4_000 * USD,
            collateralValue: 8_000 * USD,
            lt: 0.8e18,
            priceUpdatedAt: block.timestamp
        });
    }

    function _settableParams(SettableAdapter a, address user) internal view returns (ProtectionManager.Params memory) {
        return ProtectionManager.Params({
            adapter: address(a),
            positionId: bytes32(uint256(7)),
            trigger: 1.3e18,
            target: 1.6e18,
            maxPerExecution: 1_000 * USD,
            dailyLimit: 1_500 * USD,
            cooldown: 60,
            expiry: uint64(block.timestamp + 90 days),
            tipBps: 0,
            tipMax: 0,
            keeperOnly: false
        });
    }
}
