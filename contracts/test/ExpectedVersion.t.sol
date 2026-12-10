// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {BaseTest} from "./Base.t.sol";
import {ProtectionManager} from "../src/ProtectionManager.sol";

/// FIX 6: an executor passes the policy version it read with its quote. If the owner changed the policy in between
/// (updatePolicy bumps the version), the execution reverts VersionChanged and nothing moves.
contract ExpectedVersionTest is BaseTest {
    uint256 internal id;
    address internal carol = makeAddr("carol");

    function setUp() public override {
        super.setUp();
        _openPosition(alice, marketUsd, 0.1e8, 4_000 * USD);
        _fundReserve(alice, usdc, 3_000 * USD);
        id = _create(alice, _params(adapterUsd, alice), 3_000 * USD);
        feedUsd.setPrice(60_000e8); // HF 1.2, executable
    }

    function test_NewPolicyStartsAtVersionOne() public view {
        assertEq(manager.policy(id).version, 1);
    }

    function test_OwnerUpdateBetweenQuoteAndExecute_Reverts() public {
        // the executor reads quote and version in one snapshot
        uint32 seen = manager.policy(id).version;
        ProtectionManager.Quote memory q = manager.quote(id);
        assertEq(q.amount, 1_000 * USD);

        // the owner changes the policy before the executor's transaction lands
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        p.maxPerExecution = 200 * USD;
        vm.prank(alice);
        manager.updatePolicy(id, p);
        assertEq(manager.policy(id).version, seen + 1);

        uint256 allocBefore = vault.allocation(id);
        uint256 debtBefore = marketUsd.debtOf(alice);
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.VersionChanged.selector, seen, seen + 1));
        manager.executeProtection(id, seen);
        assertEq(vault.allocation(id), allocBefore, "nothing spent");
        assertEq(marketUsd.debtOf(alice), debtBefore, "nothing repaid");

        // re-reading gives the new terms, and they run
        vm.prank(carol);
        assertEq(manager.executeProtection(id, seen + 1), 200 * USD);
    }

    function test_MatchingVersionRuns() public {
        vm.prank(carol);
        assertEq(manager.executeProtection(id, 1), 1_000 * USD);
    }

    function test_FutureVersionRejected() public {
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.VersionChanged.selector, 2, 1));
        manager.executeProtection(id, 2);
    }

    /// Pause and resume change the status, not the terms: the version stays and an earlier read still executes.
    /// Pause, resume and adding funds keep the version (none of them can make an executor's call repay less than
    /// it quoted); a decrease bumps it (v4).
    function test_PauseResumeAndIncreaseKeepTheVersion_DecreaseBumpsIt() public {
        _fundReserve(alice, usdc, 50 * USD);
        vm.startPrank(alice);
        manager.pausePolicy(id);
        manager.resumePolicy(id);
        manager.increaseAllocation(id, 50 * USD);
        vm.stopPrank();
        assertEq(manager.policy(id).version, 1);
        vm.prank(alice);
        manager.decreaseAllocation(id, 100 * USD);
        assertEq(manager.policy(id).version, 2);
        vm.prank(carol);
        assertEq(manager.executeProtection(id, 2), 1_000 * USD);
    }

    /// The version is checked before anything else about the policy: a stale read never reaches the adapter.
    function test_VersionCheckedBeforeStatus() public {
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        vm.startPrank(alice);
        manager.updatePolicy(id, p);
        manager.pausePolicy(id);
        vm.stopPrank();
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.VersionChanged.selector, 1, 2));
        manager.executeProtection(id, 1);
    }

    function testFuzz_AnyOtherVersionReverts(uint32 expected, uint8 updates) public {
        updates = uint8(bound(updates, 0, 5));
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        for (uint256 i; i < updates; ++i) {
            vm.prank(alice);
            manager.updatePolicy(id, p);
        }
        uint32 actual = manager.policy(id).version;
        assertEq(actual, 1 + updates);
        if (expected == actual) {
            vm.prank(carol);
            assertEq(manager.executeProtection(id, expected), 1_000 * USD);
        } else {
            vm.prank(carol);
            vm.expectRevert(abi.encodeWithSelector(ProtectionManager.VersionChanged.selector, expected, actual));
            manager.executeProtection(id, expected);
        }
    }

    /// v4 (docs/THREAT_MODEL.md T18, docs/NEXT_CONTRACT_VERSION.md #3): decreaseAllocation bumps the version, so an
    /// owner who empties the allocation after an executor's quote makes the executor's call revert VersionChanged in
    /// the version check, before any external call, instead of NothingToRepay after the market reads.
    function test_DecreaseAllocation_BumpsVersion() public {
        uint32 seen = manager.policy(id).version;
        ProtectionManager.Quote memory q = manager.quote(id);
        assertEq(q.amount, 1_000 * USD, "the executor quoted a repayment");

        uint256 all = vault.allocation(id);
        vm.expectEmit(address(manager));
        emit ProtectionManager.PolicyUpdated(id, seen + 1);
        vm.prank(alice);
        manager.decreaseAllocation(id, all);
        assertEq(manager.policy(id).version, seen + 1, "the version moved");

        uint256 debtBefore = marketUsd.debtOf(alice);
        uint256 carolBefore = usdc.balanceOf(carol);
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.VersionChanged.selector, seen, seen + 1));
        manager.executeProtection(id, seen);
        assertEq(marketUsd.debtOf(alice), debtBefore, "nothing repaid");
        assertEq(usdc.balanceOf(carol), carolBefore, "no tip");
    }

    /// Partial decrease: the executor's stale call reverts VersionChanged; with the new version it repays what is left.
    function test_PartialDecreaseAllocation_StaleQuoteReverts_NewVersionRepaysTheRest() public {
        uint32 seen = manager.policy(id).version;
        assertEq(manager.quote(id).amount, 1_000 * USD);

        uint256 all = vault.allocation(id);
        vm.prank(alice);
        manager.decreaseAllocation(id, all - 300 * USD);

        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.VersionChanged.selector, seen, seen + 1));
        manager.executeProtection(id, seen);

        assertEq(manager.quote(id).amount, 300 * USD, "the new quote shows the smaller repayment");
        vm.prank(carol);
        uint256 repaid = manager.executeProtection(id, seen + 1);
        assertEq(repaid, 300 * USD, "it took what was left (these test params offer no tip)");
    }
}
