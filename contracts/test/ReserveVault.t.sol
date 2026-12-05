// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {BaseTest} from "./Base.t.sol";
import {ReserveVault} from "../src/ReserveVault.sol";
import {MockERC20} from "../src/mocks/MockERC20.sol";

contract ReserveVaultTest is BaseTest {
    function test_DepositAndWithdrawPerToken() public {
        _fundReserve(alice, usdc, 1_000 * USD);
        _fundReserve(alice, eurc, 300 * USD);
        assertEq(vault.freeBalance(alice, address(usdc)), 1_000 * USD);
        assertEq(vault.freeBalance(alice, address(eurc)), 300 * USD);

        vm.prank(alice);
        vault.withdraw(address(usdc), 400 * USD);
        assertEq(vault.freeBalance(alice, address(usdc)), 600 * USD);
        assertEq(vault.freeBalance(alice, address(eurc)), 300 * USD, "ledgers are separate");
        assertEq(usdc.balanceOf(alice), 400 * USD);
    }

    function test_CannotWithdrawMoreThanFree() public {
        _fundReserve(alice, usdc, 100 * USD);
        vm.prank(alice);
        vm.expectRevert(ReserveVault.InsufficientFree.selector);
        vault.withdraw(address(usdc), 101 * USD);
    }

    function test_CannotWithdrawSomeoneElsesFunds() public {
        _fundReserve(alice, usdc, 100 * USD);
        vm.prank(bob);
        vm.expectRevert(ReserveVault.InsufficientFree.selector);
        vault.withdraw(address(usdc), 1);
    }

    function test_RejectsUnsupportedToken() public {
        MockERC20 other = new MockERC20("Other", "OTH", 18);
        other.mint(alice, 1e18);
        vm.startPrank(alice);
        other.approve(address(vault), 1e18);
        vm.expectRevert(ReserveVault.UnsupportedToken.selector);
        vault.deposit(address(other), 1e18);
        vm.stopPrank();
    }

    function test_BookkeepingIsManagerOnly() public {
        _fundReserve(alice, usdc, 100 * USD);
        vm.startPrank(alice);
        vm.expectRevert(ReserveVault.NotManager.selector);
        vault.allocate(alice, address(usdc), 1, 50 * USD);
        vm.expectRevert(ReserveVault.NotManager.selector);
        vault.spend(alice, address(usdc), 1, 1);
        vm.stopPrank();
    }

    function testFuzz_DepositWithdrawRoundTrip(uint256 amount, uint256 out) public {
        amount = bound(amount, 1, 1e15);
        out = bound(out, 1, amount);
        _fundReserve(alice, usdc, amount);
        vm.prank(alice);
        vault.withdraw(address(usdc), out);
        assertEq(vault.freeBalance(alice, address(usdc)), amount - out);
        assertEq(usdc.balanceOf(address(vault)), amount - out);
    }
}
