// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {BaseTest} from "./Base.t.sol";
import {ProtectionManager} from "../src/ProtectionManager.sol";
import {ReserveVault} from "../src/ReserveVault.sol";
import {RepayExecutor} from "../src/RepayExecutor.sol";
import {AdminOps} from "./helpers/AdminOps.sol";

contract ProtectionManagerTest is BaseTest {
    uint256 internal id;

    /// Blueprint §4 setup: 0.1 cirBTC at $80,000, 4,000 USDC debt, LT 80% -> HF 1.60.
    /// Reserve 2,500 USDC, policy allocation 1,500.
    function setUp() public override {
        super.setUp();
        _openPosition(alice, marketUsd, 0.1e8, 4_000 * USD);
        _fundReserve(alice, usdc, 2_500 * USD);
        id = _create(alice, _params(adapterUsd, alice), 1_500 * USD);
    }

    // ------------------------------------------------------------------ happy path

    function test_BlueprintExample() public {
        assertEq(marketUsd.healthFactor(alice), 1.6e18);
        feedUsd.setPrice(60_000e8); // BTC drops 25%
        assertEq(marketUsd.healthFactor(alice), 1.2e18);

        ProtectionManager.Quote memory q = manager.quote(id);
        assertEq(uint8(q.skip), uint8(ProtectionManager.Skip.None));
        assertEq(q.desired, 1_000 * USD);
        assertEq(q.amount, 1_000 * USD);

        vm.expectEmit(true, true, true, true, address(manager));
        emit ProtectionManager.ProtectionExecuted(
            id, keeper, address(usdc), 1_000 * USD, 1.2e18, 1.6e18, 4_000 * USD, 3_000 * USD, 0
        );
        uint256 paid = _execute(id);

        assertEq(paid, 1_000 * USD);
        assertEq(marketUsd.debtOf(alice), 3_000 * USD);
        assertEq(marketUsd.healthFactor(alice), 1.6e18);
        assertEq(vault.allocation(id), 500 * USD);
        assertEq(vault.freeBalance(alice, address(usdc)), 1_000 * USD);
        assertEq(usdc.balanceOf(address(executor)), 0, "executor keeps nothing");
    }

    // ------------------------------------------------------------------ limits

    function test_AboveTrigger_NotExecutable() public {
        feedUsd.setPrice(70_000e8); // HF 1.40 > 1.30
        assertEq(uint8(manager.quote(id).skip), uint8(ProtectionManager.Skip.AboveTrigger));
        uint32 ver = manager.policy(id).version;
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.NotExecutable.selector, ProtectionManager.Skip.AboveTrigger));
        manager.executeProtection(id, ver);
    }

    function test_ClampedByMaxPerExecution() public {
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        p.maxPerExecution = 400 * USD;
        vm.prank(alice);
        manager.updatePolicy(id, p);
        feedUsd.setPrice(60_000e8);
        assertEq(_execute(id), 400 * USD);
        assertEq(marketUsd.debtOf(alice), 3_600 * USD);
    }

    function test_ClampedByAllocation() public {
        vm.prank(alice);
        manager.decreaseAllocation(id, 1_200 * USD); // 300 left
        feedUsd.setPrice(60_000e8);
        assertEq(_execute(id), 300 * USD);
        assertEq(vault.allocation(id), 0);
        assertEq(uint8(manager.quote(id).skip), uint8(ProtectionManager.Skip.Cooldown));
    }

    function test_DailyLimitRefillsAfter24Hours() public {
        vm.prank(alice);
        manager.increaseAllocation(id, 1_000 * USD); // allocation 2,500, free 0
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        p.cooldown = 60;
        vm.prank(alice);
        manager.updatePolicy(id, p);

        feedUsd.setPrice(60_000e8);
        assertEq(_execute(id), 1_000 * USD); // debt 3,000
        vm.warp(block.timestamp + 60); // cooldown

        feedUsd.setPrice(40_000e8); // HF 1.0667, desired 1,000
        ProtectionManager.Quote memory q = manager.quote(id);
        assertEq(q.desired, 1_000 * USD);
        assertEq(q.amount, 500 * USD, "daily limit leaves 500");
        assertEq(_execute(id), 500 * USD);
        vm.warp(block.timestamp + 60); // cooldown
        assertEq(uint8(manager.quote(id).skip), uint8(ProtectionManager.Skip.NothingToRepay));

        _warpFresh(1 days); // 24 hours after both spends: the window is empty again
        assertEq(manager.remainingDaily(id), 1_500 * USD);
        assertEq(_execute(id), 500 * USD); // reaches target: debt 2,000 at HF 1.60
        assertEq(marketUsd.debtOf(alice), 2_000 * USD);
    }

    function test_Cooldown() public {
        feedUsd.setPrice(55_000e8); // HF 1.10; after 400 repaid, HF 1.22 is still under the trigger
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        p.maxPerExecution = 400 * USD;
        vm.prank(alice);
        manager.updatePolicy(id, p);
        _execute(id);
        assertEq(uint8(manager.quote(id).skip), uint8(ProtectionManager.Skip.Cooldown));
        _warpFresh(1 hours);
        assertEq(_execute(id), 400 * USD);
    }

    function test_StalePriceReverts() public {
        feedUsd.setPrice(60_000e8);
        vm.warp(block.timestamp + 1 hours + 1);
        assertEq(uint8(manager.quote(id).skip), uint8(ProtectionManager.Skip.StalePrice));
        uint32 ver = manager.policy(id).version;
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.NotExecutable.selector, ProtectionManager.Skip.StalePrice));
        manager.executeProtection(id, ver);
    }

    function test_Expired() public {
        vm.warp(block.timestamp + 91 days);
        feedUsd.setPrice(60_000e8);
        assertEq(uint8(manager.quote(id).skip), uint8(ProtectionManager.Skip.Expired));
    }

    // ------------------------------------------------------------------ roles

    /// Execution is open by default (see Permissionless.t.sol); a keeperOnly policy still refuses other callers.
    function test_OnlyKeeperCanExecute() public {
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        p.keeperOnly = true;
        vm.prank(alice);
        manager.updatePolicy(id, p);
        feedUsd.setPrice(60_000e8);
        uint32 ver = manager.policy(id).version;
        vm.prank(alice);
        vm.expectRevert(ProtectionManager.NotKeeper.selector);
        manager.executeProtection(id, ver);
    }

    function test_OnlyManagerMovesReserveAndRepays() public {
        vm.prank(keeper);
        vm.expectRevert(ReserveVault.NotManager.selector);
        vault.spend(alice, address(usdc), id, 1);

        vm.prank(admin);
        vm.expectRevert(ReserveVault.NotManager.selector);
        vault.release(alice, address(usdc), id, 1);

        bytes32 pos = adapterUsd.positionIdOf(alice);
        vm.prank(keeper);
        vm.expectRevert(RepayExecutor.NotManager.selector);
        executor.repay(adapterUsd, pos, address(usdc), 1);
    }

    function test_OwnerIsolation() public {
        // bob cannot protect alice's position, nor manage her policy
        _fundReserve(bob, usdc, 1_000 * USD);
        ProtectionManager.Params memory aliceParams = _params(adapterUsd, alice); // build before prank/expectRevert
        vm.prank(bob);
        vm.expectRevert(ProtectionManager.NotPositionOwner.selector);
        manager.createPolicy(aliceParams, 0);

        vm.startPrank(bob);
        vm.expectRevert(ProtectionManager.NotPolicyOwner.selector);
        manager.pausePolicy(id);
        vm.expectRevert(ProtectionManager.NotPolicyOwner.selector);
        manager.revokePolicy(id);
        vm.stopPrank();

        feedUsd.setPrice(60_000e8);
        _execute(id);
        assertEq(vault.freeBalance(bob, address(usdc)), 1_000 * USD, "bob untouched");
    }

    function test_PausedPolicyNotExecutable_ResumeWorks() public {
        vm.prank(alice);
        manager.pausePolicy(id);
        feedUsd.setPrice(60_000e8);
        uint32 ver = manager.policy(id).version;
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.NotExecutable.selector, ProtectionManager.Skip.NotActive));
        manager.executeProtection(id, ver);
        vm.prank(alice);
        manager.resumePolicy(id);
        assertEq(_execute(id), 1_000 * USD);
    }

    function test_GlobalPauseKeepsExecution_OwnerCanStillExit() public {
        vm.prank(admin);
        manager.pause();
        feedUsd.setPrice(60_000e8);
        // protection is never blocked by the admin pause
        uint32 ver = manager.policy(id).version;
        vm.prank(keeper);
        assertEq(manager.executeProtection(id, ver), 1_000 * USD);

        vm.startPrank(alice);
        manager.revokePolicy(id);
        vault.withdraw(address(usdc), 1_500 * USD);
        vm.stopPrank();
        assertEq(usdc.balanceOf(alice), 4_000 * USD + 1_500 * USD);
    }

    function test_RevokeReleasesAllocation() public {
        vm.prank(alice);
        manager.revokePolicy(id);
        assertEq(vault.allocation(id), 0);
        assertEq(vault.freeBalance(alice, address(usdc)), 2_500 * USD);
        assertEq(manager.livePolicyOf(address(adapterUsd), adapterUsd.positionIdOf(alice)), 0);
        // a new policy can now be created for the same position
        _create(alice, _params(adapterUsd, alice), 0);
    }

    function test_DisabledAdapterNotExecutable() public {
        AdminOps.setAdapter(manager, admin, address(adapterUsd), false);
        feedUsd.setPrice(60_000e8);
        assertEq(uint8(manager.quote(id).skip), uint8(ProtectionManager.Skip.AdapterDisabled));
    }

    function test_AdminCannotReachReserves() public {
        // The vault has no admin role at all; the deployer can only bind once.
        vm.expectRevert(ReserveVault.AlreadyBound.selector);
        vault.bind(admin, admin);
        vm.prank(admin);
        vm.expectRevert(ReserveVault.NotDeployer.selector);
        vault.bind(admin, admin);
    }

    // ------------------------------------------------------------------ same-asset (EURC)

    function test_EurcPolicyUsesEurcReserveOnly() public {
        _openPosition(alice, marketEur, 0.05e8, 1_500 * USD); // 0.05 BTC at €74,000, 1,500 EURC: HF 1.9733
        // no EURC in the reserve yet: allocation must fail, USDC cannot be used instead
        ProtectionManager.Params memory eurParams = _params(adapterEur, alice);
        vm.prank(alice);
        vm.expectRevert(ReserveVault.InsufficientFree.selector);
        manager.createPolicy(eurParams, 600 * USD);

        _fundReserve(alice, eurc, 600 * USD);
        uint256 eid = _create(alice, _params(adapterEur, alice), 600 * USD);
        assertEq(manager.policy(eid).token, address(eurc));

        feedEur.setPrice(45_000e8); // HF = 2,250 * 0.8 / 1,500 = 1.20
        uint256 usdcFreeBefore = vault.freeBalance(alice, address(usdc));
        uint256 usdcAllocBefore = vault.allocation(id);
        assertEq(_execute(eid), 375 * USD); // 1,500 - 1,800/1.6 = 375 EURC
        assertEq(marketEur.debtOf(alice), 1_125 * USD);
        assertEq(vault.allocation(eid), 225 * USD);
        assertEq(vault.freeBalance(alice, address(usdc)), usdcFreeBefore, "USDC free untouched");
        assertEq(vault.allocation(id), usdcAllocBefore, "USDC policy untouched");
    }

    // ------------------------------------------------------------------ validation

    function test_ValidationRejectsBadParams() public {
        _openPosition(bob, marketUsd, 0.1e8, 1_000 * USD);
        ProtectionManager.Params memory p = _params(adapterUsd, bob);

        p.trigger = 1e18;
        _expectInvalid(p, "trigger");
        p = _params(adapterUsd, bob);
        p.target = 1.3e18;
        _expectInvalid(p, "target");
        p = _params(adapterUsd, bob);
        p.dailyLimit = 999 * USD;
        _expectInvalid(p, "dailyLimit");
        p = _params(adapterUsd, bob);
        p.expiry = uint64(block.timestamp);
        _expectInvalid(p, "expiry");
        p = _params(adapterUsd, bob);
        p.adapter = address(0xBEEF);
        _expectInvalid(p, "adapter");
    }

    function test_OnePolicyPerPosition() public {
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.PositionAlreadyProtected.selector, id));
        manager.createPolicy(p, 0);
    }

    function _expectInvalid(ProtectionManager.Params memory p, string memory reason) internal {
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.InvalidParams.selector, reason));
        manager.createPolicy(p, 0);
    }

    // ------------------------------------------------------------------ fuzz

    /// The amount never exceeds any bound, the HF always improves, and a full repayment reaches the target.
    function testFuzz_AmountWithinEveryBound(uint256 price, uint256 alloc, uint256 maxPer, uint256 daily) public {
        price = bound(price, 41_000e8, 65_000e8); // HF between ~0.82 and 1.30
        alloc = bound(alloc, 1 * USD, 2_500 * USD);
        maxPer = bound(maxPer, 2 * USD, 5_000 * USD);
        daily = bound(daily, maxPer, 10_000 * USD);

        vm.startPrank(alice);
        manager.revokePolicy(id);
        vm.stopPrank();
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        p.maxPerExecution = maxPer;
        p.dailyLimit = daily;
        uint256 pid = _create(alice, p, alloc);

        feedUsd.setPrice(int256(price));
        ProtectionManager.Quote memory q = manager.quote(pid);
        if (q.skip != ProtectionManager.Skip.None) return;
        uint256 hfBefore = marketUsd.healthFactor(alice);
        uint256 paid = _execute(pid);

        assertLe(paid, q.desired);
        assertLe(paid, alloc);
        assertLe(paid, maxPer);
        assertLe(paid, daily);
        assertGt(marketUsd.healthFactor(alice), hfBefore);
        if (paid == q.desired) assertGe(marketUsd.healthFactor(alice), p.target);
    }
}
