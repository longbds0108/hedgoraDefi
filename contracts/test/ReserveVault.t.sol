// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {BaseTest} from "./Base.t.sol";
import {ReserveVault} from "../src/ReserveVault.sol";
import {MockERC20} from "../src/mocks/MockERC20.sol";
import {FeeToken} from "./helpers/FeeToken.sol";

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

    function test_FeeOnTransferCreditsOnlyWhatArrived() public {
        FeeToken fee = new FeeToken();
        address[] memory tokens = new address[](1);
        tokens[0] = address(fee);
        ReserveVault v = new ReserveVault(tokens);
        fee.mint(alice, 100 * USD);
        vm.startPrank(alice);
        fee.approve(address(v), 100 * USD);
        vm.expectEmit(address(v));
        emit ReserveVault.Deposited(alice, address(fee), 99 * USD);
        v.deposit(address(fee), 100 * USD);
        vm.stopPrank();
        assertEq(v.freeBalance(alice, address(fee)), 99 * USD, "credited what arrived, not what was sent");
        assertEq(fee.balanceOf(address(v)), 99 * USD);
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
