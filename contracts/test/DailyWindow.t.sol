// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {BaseTest} from "./Base.t.sol";
import {ProtectionManager} from "../src/ProtectionManager.sol";

/// v5 1.5: the daily limit resets at 00:00 UTC, as in v4. A 24-hour window can straddle two UTC days, so it can
/// spend up to 2 × dailyLimit. The allocation stays the absolute cap; cooldown and maxPerExecution limit the speed.
contract DailyWindowTest is BaseTest {
    uint256 internal id;
    uint256 internal daily;
    uint256 internal allocation;

    function setUp() public override {
        super.setUp();
        _openPosition(alice, marketUsd, 1e8, 10_000 * USD); // 1 cirBTC, debt 10,000
        feedUsd.setPrice(6_000e8); // collateral 6,000 at lt 0.8: HF 0.48, desired repayment 7,000 (price / 2 below the debt)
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
        p.cooldown = 0;
        return _create(alice, p, alloc);
    }

    // ------------------------------------------------------------------ the 2 × dailyLimit case

    /// 23:59:40 UTC: the day's limit is used up (1,000 + 500). 30 seconds later, on the next UTC day: another 1,500.
    /// Both within 30 seconds, so the 24-hour window holds 2 × dailyLimit. The allocation (3,500) still caps the total.
    function test_TwoDailyLimitsWithinTwentySeconds_AcrossMidnight() public {
        id = _policy(1_000 * USD, 1_500 * USD, 3_500 * USD);
        uint256 nextMidnight = (block.timestamp / 1 days + 1) * 1 days;
        vm.warp(nextMidnight - 20 seconds);
        feedUsd.setPrice(6_000e8); // refresh: the price set in setUp is older than maxOracleAge now

        assertEq(_spend(id), 1_000 * USD, "maxPerExecution");
        assertEq(_spend(id), 500 * USD, "rest of the day's limit");
        assertEq(_spend(id), 0, "day used up");
        assertEq(manager.remainingDaily(id), 0);

        _warpFresh(30 seconds); // 00:00:10 UTC
        assertEq(manager.remainingDaily(id), 1_500 * USD, "new UTC day");
        uint256 a = _spend(id);
        uint256 b = _spend(id);
        assertEq(a + b, 1_500 * USD, "the new day's limit");
        assertEq(a + b + 1_000 * USD + 500 * USD, 3_000 * USD, "2 x dailyLimit inside one 24-hour window");
        assertEq(vault.allocation(id), 500 * USD, "the allocation (3,500) is the absolute cap: 500 left");
    }

    // ------------------------------------------------------------------ the bound, for random sequences

    /// For any sequence of executions over ~40 random waits (some short, some across midnight):
    ///  - within every UTC day the spend is at most dailyLimit;
    ///  - within every 24-hour window the spend is at most min(2 × dailyLimit, the allocation).
    function testFuzz_SpendInAnyTwentyFourHoursAtMostTwoDailyLimits(uint64 seed, uint8 rounds) public {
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
            uint256 wait = r % 3 == 0 ? (r >> 8) % 1 hours : (r >> 8) % 26 hours;
            _warpFresh(wait);
            uint256 sp = _spend(id);
            if (sp > 0) {
                ts[n] = block.timestamp;
                amt[n] = sp;
                ++n;
            }
        }

        uint256 window = 2 * daily < allocation ? 2 * daily : allocation;
        for (uint256 i; i < n; ++i) {
            uint256 inWindow;
            uint256 inDay;
            for (uint256 j; j <= i; ++j) {
                // ts is increasing: j <= i are the executions at or before ts[i]
                if (ts[i] - ts[j] < 1 days) inWindow += amt[j];
                if (ts[j] / 1 days == ts[i] / 1 days) inDay += amt[j];
            }
            assertLe(inWindow, window, "24-hour window above min(2 x dailyLimit, allocation)");
            assertLe(inDay, daily, "UTC day above dailyLimit");
        }
        assertLe(vault.allocation(id), allocation, "never above the allocation");
    }
}
