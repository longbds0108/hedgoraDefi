// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {BaseTest} from "./Base.t.sol";
import {ProtectionManager} from "../src/ProtectionManager.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/// Item 12 (v5.x): keepers are allowed and removed through the same 24-hour timelock as adapters.
contract KeeperTimelockTest is BaseTest {
    function test_KeeperAllowedOnlyAfterTheDelay() public {
        address k2 = makeAddr("k2");
        uint256 t = block.timestamp;
        vm.prank(admin);
        bytes32 opId = manager.queueSetKeeper(k2, true);
        assertFalse(manager.isKeeper(k2), "not before the delay");
        vm.warp(t + 1 days - 1);
        vm.prank(admin);
        vm.expectRevert();
        manager.executeSetKeeper(k2, true);
        vm.warp(t + 1 days);
        vm.prank(admin);
        manager.executeSetKeeper(k2, true);
        assertTrue(manager.isKeeper(k2));
        assertEq(manager.readyAt(opId), 0, "consumed");
    }

    function test_KeeperRemovalIsTimelockedToo() public {
        uint256 t = block.timestamp;
        vm.prank(admin);
        manager.queueSetKeeper(keeper, false);
        assertTrue(manager.isKeeper(keeper), "still allowed until the change executes");
        vm.warp(t + 1 days);
        vm.prank(admin);
        manager.executeSetKeeper(keeper, false);
        assertFalse(manager.isKeeper(keeper));
    }

    function test_QueuedKeeperExpiresAfterTheGrace() public {
        address k2 = makeAddr("k2");
        uint256 t = block.timestamp;
        vm.prank(admin);
        manager.queueSetKeeper(k2, true);
        vm.warp(t + 1 days + 14 days + 1);
        vm.prank(admin);
        vm.expectRevert();
        manager.executeSetKeeper(k2, true);
    }

    function test_OnlyTheOwnerQueuesKeepers() public {
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, bob));
        manager.queueSetKeeper(bob, true);
    }
}
