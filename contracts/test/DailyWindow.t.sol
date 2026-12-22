// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {BaseTest} from "./Base.t.sol";
import {ProtectionManager} from "../src/ProtectionManager.sol";

/// v5.x: the daily limit is a rolling 24-hour window. A repayment (with its tip) counts against dailyLimit from the
/// moment it is made until WINDOW seconds later, whatever the UTC day. Any 24 hours hold at most dailyLimit; the
/// allocation stays the absolute cap across all time.
contract DailyWindowTest is BaseTest {
    uint256 internal id;
    uint256 internal daily;
    uint256 internal allocation;

    function setUp() public override {
        super.setUp();
        _openPosition(alice, marketUsd, 1e8, 10_000 * USD); // 1 cirBTC, debt 10,000
        feedUsd.setPrice(6_000e8); // collateral 6,000 at lt 0.8: HF 0.48, desired repayment 7,000
    }

    /// @dev One execution; returns how much left the allocation (repayment + tip). 0 if the policy has nothing to do.
    function _spend(uint256 policyId) internal returns (uint256 spent) {
        if (manager.quote(policyId).skip != ProtectionManager.Skip.None) return 0;
        uint256 before = vault.allocation(policyId);
        _execute(policyId);
        spent = before - vault.allocation(policyId);
    }

    function _policy(uint256 maxPer, uint256 dailyLimit, uint256 alloc) internal returns (uint256) {
        _fundReserve(alice, usdc, alloc);
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        p.maxPerExecution = maxPer;
        p.dailyLimit = dailyLimit;
        p.cooldown = 60;
        return _create(alice, p, alloc);
    }

    // ------------------------------------------------------------------ across midnight

    /// 23:59:00 UTC: 1,000 is spent. One minute later (00:00:00, a new UTC day) 500 more: the 24-hour window holds
    /// 1,500 = dailyLimit, not 2 x dailyLimit. The first 1,000 leaves the window exactly 24 hours after it was spent.
    function test_RollingWindowHoldsAcrossMidnight() public {
        id = _policy(1_000 * USD, 1_500 * USD, 3_500 * USD);
        uint256 nextMidnight = (block.timestamp / 1 days + 1) * 1 days;
        vm.warp(nextMidnight - 60 seconds);
        feedUsd.setPrice(6_000e8);

        uint256 first = block.timestamp;
        assertEq(_spend(id), 1_000 * USD, "maxPerExecution, 23:59");
        assertEq(manager.remainingDaily(id), 500 * USD, "the window holds 1,000");

        _warpFresh(60 seconds); // 00:00 UTC, the next day, 60 s after the first spend (cooldown)
        assertEq(block.timestamp / 1 days, first / 1 days + 1, "a new UTC day");
        assertEq(_spend(id), 500 * USD, "the rest of the 24-hour limit, not a new day's 1,500");
        assertEq(manager.remainingDaily(id), 0, "24 hours hold dailyLimit");
        assertEq(_spend(id), 0, "no more inside the window");

        vm.warp(first + 1 days - 1); // 23:59:59 the next day: the first spend is still inside the window
        assertEq(manager.remainingDaily(id), 0, "still inside");
        vm.warp(first + 1 days); // exactly 24 hours after the first spend: it leaves the window
        assertEq(manager.remainingDaily(id), 1_000 * USD, "1,000 released");
        assertEq(vault.allocation(id), 2_000 * USD, "the allocation (3,500) is the absolute cap: 1,500 spent in all");
    }

    // ------------------------------------------------------------------ release after 24 hours

    /// A spend made at T is released at T + 24 h, not at the next UTC midnight.
    function test_SpendOlderThan24HoursIsReleased() public {
        id = _policy(1_000 * USD, 1_000 * USD, 5_000 * USD);
        // 13:00 UTC of the next day: forward from setUp (warping back would make the loan's accrual negative)
        vm.warp((block.timestamp / 1 days + 1) * 1 days + 13 hours);
        feedUsd.setPrice(6_000e8);
        uint256 t = block.timestamp;
        assertEq(_spend(id), 1_000 * USD);
        vm.warp(t + 23 hours);
        assertEq(manager.remainingDaily(id), 0, "23 hours later: still inside");
        vm.warp(t + 24 hours);
        assertEq(manager.remainingDaily(id), 1_000 * USD, "24 hours later: released");
    }

    // ------------------------------------------------------------------ the bound, for random sequences

    /// For any sequence of executions over ~40 random waits (some short, some across days):
    ///  - within every 24-hour window (counted from each spend) the spend is at most dailyLimit;
    ///  - the allocation is never exceeded.
    function testFuzz_SpendInAnyTwentyFourHoursAtMostDailyLimit(uint64 seed, uint8 rounds) public {
        rounds = uint8(bound(rounds, 1, 40));
        daily = bound(uint256(seed), 2 * USD, 2_000 * USD);
        uint256 maxPer = bound(uint256(keccak256(abi.encode(seed, "maxPer"))), 2 * USD, daily);
        allocation = bound(uint256(keccak256(abi.encode(seed, "alloc"))), 2 * USD, 10_000 * USD);
        id = _policy(maxPer, daily, allocation);

        uint256[] memory ts = new uint256[](rounds);
        uint256[] memory amt = new uint256[](rounds);
        uint256 n;
        for (uint256 i; i < rounds; ++i) {
            uint256 r = uint256(keccak256(abi.encode(seed, i)));
            uint256 wait = r % 3 == 0 ? 60 + (r >> 8) % 1 hours : 60 + (r >> 8) % 30 hours;
            _warpFresh(wait);
            uint256 sp = _spend(id);
            if (sp > 0) {
                ts[n] = block.timestamp;
                amt[n] = sp;
                ++n;
            }
        }

        for (uint256 i; i < n; ++i) {
            uint256 inWindow;
            for (uint256 j; j <= i; ++j) {
                // an entry at ts[j] counts for the instants before ts[j] + 1 day
                if (ts[i] - ts[j] < 1 days) inWindow += amt[j];
            }
            assertLe(inWindow, daily, "24-hour window above dailyLimit");
        }
        assertLe(vault.allocation(id), allocation, "never above the allocation");
    }
}
