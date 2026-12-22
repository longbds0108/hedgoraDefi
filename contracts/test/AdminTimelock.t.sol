// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {BaseTest} from "./Base.t.sol";
import {ProtectionManager} from "../src/ProtectionManager.sol";
import {ReserveVault} from "../src/ReserveVault.sol";
import {MockLendingMarket} from "../src/mocks/MockLendingMarket.sol";
import {MockLendingAdapter} from "../src/mocks/MockLendingAdapter.sol";

/// FIX 4: 24-hour timelock on adapter changes and the oracle window; an admin pause that only blocks new
/// exposure; each pause ends by itself after 7 days, and the admin can pause again after 30 days.
contract AdminTimelockTest is BaseTest {
    uint256 internal id;
    MockLendingAdapter internal extra;

    event AdapterSet(address indexed adapter, bool allowed);
    event MaxOracleAgeSet(uint256 maxAge);
    event Paused(address indexed account, uint64 until);
    event Unpaused(address indexed account);
    event AdminChangeQueued(bytes32 indexed opId, bytes4 indexed action, bytes args, uint256 readyAt);
    event AdminChangeExecuted(bytes32 indexed opId);
    event AdminChangeCancelled(bytes32 indexed opId);

    function setUp() public override {
        super.setUp();
        _openPosition(alice, marketUsd, 0.1e8, 4_000 * USD);
        _fundReserve(alice, usdc, 2_500 * USD);
        id = _create(alice, _params(adapterUsd, alice), 1_500 * USD);
        extra = new MockLendingAdapter(new MockLendingMarket(mbtc, usdc, feedUsd, 0.8e18));
    }

    // ------------------------------------------------------------------ constructor

    function test_ConstructorEnablesInitialAdaptersOnly() public view {
        assertTrue(manager.isAdapter(address(adapterUsd)));
        assertTrue(manager.isAdapter(address(adapterEur)));
        assertFalse(manager.isAdapter(address(extra)));
        assertEq(manager.ADMIN_DELAY(), 24 hours);
        assertEq(manager.PAUSE_DURATION(), 7 days);
    }

    // ------------------------------------------------------------------ setAdapter (enable)

    function test_EnableAdapter_BeforeDelayReverts_AfterDelayApplies() public {
        bytes32 op = manager.setAdapterOpId(address(extra), true);
        uint256 ready = block.timestamp + 24 hours;
        vm.expectEmit(address(manager));
        emit AdminChangeQueued(op, manager.executeSetAdapter.selector, abi.encode(address(extra), true), ready);
        vm.prank(admin);
        assertEq(manager.queueSetAdapter(address(extra), true), op);
        assertEq(manager.readyAt(op), ready);
        assertFalse(manager.isAdapter(address(extra)), "nothing changes at queue time");

        vm.warp(ready - 1);
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.TooEarly.selector, op, ready));
        manager.executeSetAdapter(address(extra), true);

        vm.warp(ready);
        vm.expectEmit(address(manager));
        emit AdminChangeExecuted(op);
        vm.expectEmit(address(manager));
        emit AdapterSet(address(extra), true);
        vm.prank(admin);
        manager.executeSetAdapter(address(extra), true);
        assertTrue(manager.isAdapter(address(extra)));
        assertEq(manager.readyAt(op), 0, "consumed");

        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.NotQueued.selector, op));
        manager.executeSetAdapter(address(extra), true);
    }

    function test_EnableAdapter_RejectsZeroAddress() public {
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.InvalidParams.selector, "adapter"));
        manager.queueSetAdapter(address(0), true);
    }

    function test_NewAdapterCannotBeUsedUntilExecuted() public {
        vm.prank(admin);
        manager.queueSetAdapter(address(extra), true);
        vm.warp(block.timestamp + 23 hours);
        assertFalse(manager.isAdapter(address(extra)));
    }

    // ------------------------------------------------------------------ setAdapter (disable)

    function test_DisableAdapter_PolicyKeepsWorkingDuringTheDelay() public {
        vm.prank(admin);
        bytes32 op = manager.queueSetAdapter(address(adapterUsd), false);
        assertEq(op, manager.setAdapterOpId(address(adapterUsd), false));
        assertTrue(op != manager.setAdapterOpId(address(adapterUsd), true), "enable and disable are distinct");

        // the owner sees the queued change and the policy still protects meanwhile
        _warpFresh(12 hours);
        feedUsd.setPrice(60_000e8);
        assertEq(_execute(id), 1_000 * USD);

        _warpFresh(12 hours);
        vm.prank(admin);
        manager.executeSetAdapter(address(adapterUsd), false);
        assertFalse(manager.isAdapter(address(adapterUsd)));
        assertEq(uint8(manager.quote(id).skip), uint8(ProtectionManager.Skip.AdapterDisabled));
    }

    function test_DisableAdapter_OwnerCanExitImmediately() public {
        vm.prank(admin);
        manager.queueSetAdapter(address(adapterUsd), false);
        // no waiting for the owner: pause, revoke and withdraw all work at once
        vm.startPrank(alice);
        manager.pausePolicy(id);
        manager.revokePolicy(id);
        vault.withdraw(address(usdc), 2_500 * USD);
        vm.stopPrank();
        assertEq(vault.freeBalance(alice, address(usdc)), 0);
    }

    function test_ExecuteMustMatchTheQueuedArguments() public {
        vm.prank(admin);
        manager.queueSetAdapter(address(extra), true);
        vm.warp(block.timestamp + 24 hours);
        vm.startPrank(admin);
        bytes32 other = manager.setAdapterOpId(address(extra), false);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.NotQueued.selector, other));
        manager.executeSetAdapter(address(extra), false);
        bytes32 third = manager.setAdapterOpId(address(adapterEur), true);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.NotQueued.selector, third));
        manager.executeSetAdapter(address(adapterEur), true);
        vm.stopPrank();
    }

    function test_QueueTwiceReverts() public {
        vm.startPrank(admin);
        bytes32 op = manager.queueSetAdapter(address(extra), true);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.AlreadyQueued.selector, op));
        manager.queueSetAdapter(address(extra), true);
        vm.stopPrank();
    }

    // ------------------------------------------------------------------ cancel and grace

    function test_Cancel() public {
        vm.prank(admin);
        bytes32 op = manager.queueSetAdapter(address(extra), true);
        vm.expectEmit(address(manager));
        emit AdminChangeCancelled(op);
        vm.prank(admin);
        manager.cancel(op);
        assertEq(manager.readyAt(op), 0);

        vm.warp(block.timestamp + 24 hours);
        vm.startPrank(admin);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.NotQueued.selector, op));
        manager.executeSetAdapter(address(extra), true);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.NotQueued.selector, op));
        manager.cancel(op);
        // can be queued again, with a fresh delay
        manager.queueSetAdapter(address(extra), true);
        vm.stopPrank();
        assertEq(manager.readyAt(op), block.timestamp + 24 hours);
    }

    function test_QueuedChangeExpiresAfterGrace() public {
        vm.prank(admin);
        bytes32 op = manager.queueSetAdapter(address(extra), true);
        uint256 ready = manager.readyAt(op);

        vm.warp(ready + manager.ADMIN_GRACE() + 1);
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.ChangeExpired.selector, op));
        manager.executeSetAdapter(address(extra), true);

        vm.warp(ready + manager.ADMIN_GRACE());
        vm.prank(admin);
        manager.executeSetAdapter(address(extra), true); // the last second of the window still works
        assertTrue(manager.isAdapter(address(extra)));
    }

    // ------------------------------------------------------------------ setMaxOracleAge

    function test_MaxOracleAge_BeforeDelayReverts_AfterDelayApplies() public {
        vm.prank(admin);
        bytes32 op = manager.queueSetMaxOracleAge(45 minutes);
        assertEq(op, manager.maxOracleAgeOpId(45 minutes));
        assertEq(manager.maxOracleAge(), 1 hours, "unchanged while queued");

        vm.warp(block.timestamp + 24 hours - 1);
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.TooEarly.selector, op, block.timestamp + 1));
        manager.executeSetMaxOracleAge(45 minutes);

        vm.warp(block.timestamp + 1);
        vm.expectEmit(address(manager));
        emit MaxOracleAgeSet(45 minutes);
        vm.prank(admin);
        manager.executeSetMaxOracleAge(45 minutes);
        assertEq(manager.maxOracleAge(), 45 minutes);
    }

    function test_MaxOracleAge_Cancel() public {
        vm.startPrank(admin);
        bytes32 op = manager.queueSetMaxOracleAge(30 minutes);
        manager.cancel(op);
        vm.warp(block.timestamp + 24 hours);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.NotQueued.selector, op));
        manager.executeSetMaxOracleAge(30 minutes);
        vm.stopPrank();
        assertEq(manager.maxOracleAge(), 1 hours);
    }

    // ------------------------------------------------------------------ pause: what it blocks

    function test_Pause_BlocksOnlyNewExposure() public {
        vm.prank(alice);
        manager.pausePolicy(id);
        vm.prank(admin);
        manager.pause();
        assertTrue(manager.paused());

        vm.startPrank(alice);
        vm.expectRevert(ProtectionManager.EnforcedPause.selector);
        manager.resumePolicy(id);
        vm.expectRevert(ProtectionManager.EnforcedPause.selector);
        manager.increaseAllocation(id, 100 * USD);
        vm.stopPrank();

        _openPosition(bob, marketUsd, 0.1e8, 1_000 * USD);
        ProtectionManager.Params memory p = _params(adapterUsd, bob);
        vm.prank(bob);
        vm.expectRevert(ProtectionManager.EnforcedPause.selector);
        manager.createPolicy(p, 0);
    }

    function test_Pause_DoesNotBlockExecuteRevokeDecreaseOrWithdraw() public {
        vm.prank(admin);
        manager.pause();
        feedUsd.setPrice(60_000e8);

        // permissionless execution still protects the position
        uint32 ver = manager.policy(id).version;
        vm.prank(bob);
        assertEq(manager.executeProtection(id, ver), 1_000 * USD);

        vm.startPrank(alice);
        manager.decreaseAllocation(id, 100 * USD);
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        p.maxPerExecution = 500 * USD;
        manager.updatePolicy(id, p);
        manager.pausePolicy(id);
        manager.revokePolicy(id);
        vault.withdraw(address(usdc), 1_500 * USD); // 1,000 free + 100 + 400 released
        vm.stopPrank();
        assertEq(vault.freeBalance(alice, address(usdc)), 0);
        assertEq(vault.allocation(id), 0);
    }

    // ------------------------------------------------------------------ pause: expiry

    function test_Pause_EndsByItselfAfterSevenDays() public {
        uint64 until = uint64(block.timestamp + 7 days);
        vm.expectEmit(address(manager));
        emit Paused(admin, until);
        vm.prank(admin);
        manager.pause();
        assertEq(manager.pausedUntil(), until);

        vm.warp(until - 1);
        assertTrue(manager.paused());
        _openPosition(bob, marketUsd, 0.1e8, 1_000 * USD);
        ProtectionManager.Params memory p = _params(adapterUsd, bob);
        vm.prank(bob);
        vm.expectRevert(ProtectionManager.EnforcedPause.selector);
        manager.createPolicy(p, 0);

        vm.warp(until);
        assertFalse(manager.paused());
        _warpFresh(0);
        vm.prank(bob);
        manager.createPolicy(p, 0);
    }

    function test_Pause_CannotBeExtendedWhileInForce() public {
        vm.startPrank(admin);
        manager.pause();
        vm.warp(block.timestamp + 6 days);
        vm.expectRevert(ProtectionManager.EnforcedPause.selector);
        manager.pause();
        vm.stopPrank();

        // after it ends, the next pause waits PAUSE_COOLDOWN (30 days) from the scheduled end
        vm.warp(block.timestamp + 1 days);
        assertFalse(manager.paused());
        vm.warp(block.timestamp + 30 days);
        vm.prank(admin);
        manager.pause();
        assertEq(manager.pausedUntil(), block.timestamp + 7 days);
    }

    function test_Unpause_EndsEarly_OnlyWhilePaused() public {
        vm.prank(admin);
        vm.expectRevert(ProtectionManager.ExpectedPause.selector);
        manager.unpause();

        vm.prank(admin);
        manager.pause();
        vm.expectEmit(address(manager));
        emit Unpaused(admin);
        vm.prank(admin);
        manager.unpause();
        assertFalse(manager.paused());
        assertEq(manager.pausedUntil(), block.timestamp, "pausedUntil records when the pause ended");

        // the cooldown still runs from the scheduled end (start + 7 days), so the next pause is at start + 37 days
        vm.warp(block.timestamp + 36 days);
        uint256 readyAt = manager.nextPauseAt();
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.PauseCooldown.selector, readyAt));
        manager.pause();
        vm.warp(block.timestamp + 1 days);
        vm.prank(admin);
        manager.pause();
        assertTrue(manager.paused());
        vm.warp(block.timestamp + 7 days);
        vm.prank(admin);
        vm.expectRevert(ProtectionManager.ExpectedPause.selector);
        manager.unpause(); // already over
    }

    /// v5 (docs/NEXT_CONTRACT_VERSION.md #4): a pause can follow another only PAUSE_COOLDOWN (30 days) after the
    /// previous one was scheduled to end. An early unpause() does not shorten the wait. In any 37 days, at most 7 are paused.
    function test_Pause_NeedsCooldownAfterUnpause() public {
        uint256 start = block.timestamp;
        assertEq(manager.PAUSE_COOLDOWN(), 30 days);
        assertEq(manager.nextPauseAt(), 0, "never paused: may pause at once");
        vm.startPrank(admin);
        manager.pause();
        vm.warp(start + 6 days);
        manager.unpause();
        assertEq(manager.nextPauseAt(), start + 37 days, "scheduled end (start + 7) + 30, not unpause + 30");
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.PauseCooldown.selector, start + 37 days));
        manager.pause(); // same block
        vm.warp(start + 37 days - 1);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.PauseCooldown.selector, start + 37 days));
        manager.pause();
        vm.warp(start + 37 days);
        manager.pause(); // the moment the cooldown ends
        vm.stopPrank();
        assertEq(manager.pausedUntil(), start + 44 days);
        assertTrue(manager.paused());
    }

    function test_Pause_NeedsCooldownAfterExpiry() public {
        uint256 start = block.timestamp;
        vm.startPrank(admin);
        manager.pause();
        vm.warp(start + 7 days);
        assertFalse(manager.paused(), "ended by itself");
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.PauseCooldown.selector, start + 37 days));
        manager.pause(); // the moment it ended
        vm.warp(start + 37 days);
        manager.pause();
        vm.stopPrank();
        assertEq(manager.pausedUntil(), start + 44 days);
    }

    /// For any sequence of pause, unpause and waiting: in every 37-day window at most 7 days are paused.
    /// Each pause is the interval [start, end), where end is pausedUntil after the call (unpause() moves it to now).
    function testFuzz_AtMost7DaysPausedInAny37Days(uint32 seed, uint8 rounds) public {
        rounds = uint8(bound(rounds, 1, 24));
        vm.warp(block.timestamp + 1000 days); // windows before the first pause exist, so no underflow below
        uint256[] memory ps = new uint256[](rounds);
        uint256[] memory pe = new uint256[](rounds);
        uint256 n;
        vm.startPrank(admin);
        for (uint256 i; i < rounds; ++i) {
            uint256 r = uint256(keccak256(abi.encode(seed, i)));
            if (manager.paused()) {
                uint256 left = manager.pausedUntil() - block.timestamp;
                if (r % 2 == 0) {
                    vm.warp(block.timestamp + (r >> 8) % left); // still paused, then lifted early
                    manager.unpause();
                } else {
                    vm.warp(manager.pausedUntil()); // runs out by itself
                }
                pe[n - 1] = manager.pausedUntil();
            } else {
                uint256 t = block.timestamp + (r >> 8) % 40 days;
                if (t < manager.nextPauseAt()) t = manager.nextPauseAt();
                vm.warp(t);
                manager.pause();
                ps[n] = block.timestamp;
                pe[n] = manager.pausedUntil();
                ++n;
            }
        }
        vm.stopPrank();

        // the most paused time in any window is attained when a window starts or ends at a pause boundary
        uint256 L = 37 days;
        for (uint256 i; i < n; ++i) {
            _assertWindowsAtMost7(ps[i], L, ps, pe, n);
            _assertWindowsAtMost7(pe[i], L, ps, pe, n);
            _assertWindowsAtMost7(ps[i] - L, L, ps, pe, n);
            _assertWindowsAtMost7(pe[i] - L, L, ps, pe, n);
        }
    }

    function _assertWindowsAtMost7(uint256 w, uint256 L, uint256[] memory ps, uint256[] memory pe, uint256 n)
        internal
        pure
    {
        uint256 total;
        for (uint256 j; j < n; ++j) {
            uint256 lo = ps[j] > w ? ps[j] : w;
            uint256 hi = pe[j] < w + L ? pe[j] : w + L;
            if (hi > lo) total += hi - lo;
        }
        assertLe(total, 7 days, "more than 7 days paused in a 37-day window");
    }

    // ------------------------------------------------------------------ free balance

    /// Whatever the admin does (pause, queued disable, executed disable), an owner's free balance can leave.
    function testFuzz_FreeBalanceAlwaysWithdrawable(uint96 extraDeposit, uint8 adminAction, uint32 later) public {
        uint256 amount = bound(uint256(extraDeposit), 1, 1_000_000 * USD);
        _fundReserve(alice, usdc, amount);
        adminAction = uint8(bound(adminAction, 0, 3));
        if (adminAction == 1) {
            vm.prank(admin);
            manager.pause();
        } else if (adminAction == 2) {
            vm.prank(admin);
            manager.queueSetAdapter(address(adapterUsd), false);
        } else if (adminAction == 3) {
            vm.prank(admin);
            manager.pause();
            vm.prank(admin);
            manager.queueSetAdapter(address(adapterUsd), false);
            vm.warp(block.timestamp + 24 hours);
            vm.prank(admin);
            manager.executeSetAdapter(address(adapterUsd), false);
        }
        vm.warp(block.timestamp + bound(uint256(later), 0, 30 days));

        uint256 free = vault.freeBalance(alice, address(usdc));
        assertEq(free, 1_000 * USD + amount);
        uint256 before = usdc.balanceOf(alice);
        vm.prank(alice);
        vault.withdraw(address(usdc), free);
        assertEq(usdc.balanceOf(alice) - before, free);

        // and the allocation comes back through revoke, also under any admin state
        vm.prank(alice);
        manager.revokePolicy(id);
        vm.prank(alice);
        vault.withdraw(address(usdc), 1_500 * USD);
        assertEq(vault.freeBalance(alice, address(usdc)), 0);
    }

    function test_VaultHasNoAdminPathToFunds() public {
        // nothing on the vault is owner-gated; the deployer can only bind once
        vm.prank(address(this));
        vm.expectRevert(ReserveVault.AlreadyBound.selector);
        vault.bind(admin, admin);
    }
}
