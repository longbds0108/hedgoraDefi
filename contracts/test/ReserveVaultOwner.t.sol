// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {BaseTest} from "./Base.t.sol";
import {ReserveVault} from "../src/ReserveVault.sol";

/// Item 7 (v5.x): an allocation belongs to the owner it was funded for. The manager cannot move it for anyone else.
contract ReserveVaultOwnerTest is BaseTest {
    ReserveVault internal v;

    function setUp() public override {
        super.setUp();
        address[] memory tokens = new address[](1);
        tokens[0] = address(usdc);
        v = new ReserveVault(tokens);
        v.bind(address(this), address(this)); // this test plays the manager and the executor
        usdc.mint(alice, 100 * USD);
        vm.prank(alice);
        usdc.approve(address(v), type(uint256).max);
        v.depositAndAllocate(alice, address(usdc), 1, 100 * USD);
    }

    function test_FirstAllocationFixesTheOwner() public view {
        assertEq(v.allocationOwner(1), alice);
        assertEq(v.allocation(1), 100 * USD);
    }

    function test_AnotherOwnerCannotAllocateToTheSamePolicy() public {
        vm.expectRevert(ReserveVault.WrongOwner.selector);
        v.allocate(bob, address(usdc), 1, 0);
    }

    function test_AnotherOwnerCannotReleaseOrSpendOrTip() public {
        vm.expectRevert(ReserveVault.WrongOwner.selector);
        v.release(bob, address(usdc), 1, 10 * USD);
        vm.expectRevert(ReserveVault.WrongOwner.selector);
        v.spend(bob, address(usdc), 1, 10 * USD);
        vm.expectRevert(ReserveVault.WrongOwner.selector);
        v.payTip(bob, address(usdc), 1, 1, bob);
        assertEq(v.allocation(1), 100 * USD, "nothing moved");
        assertEq(v.freeBalance(bob, address(usdc)), 0, "bob got nothing");
    }

    function test_TheOwnerCanStillReleaseItsOwnAllocation() public {
        v.release(alice, address(usdc), 1, 40 * USD);
        assertEq(v.freeBalance(alice, address(usdc)), 40 * USD);
        assertEq(v.allocation(1), 60 * USD);
    }
}
