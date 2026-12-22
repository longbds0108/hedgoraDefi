// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Vm} from "forge-std/Vm.sol";
import {ProtectionManager} from "../../src/ProtectionManager.sol";

/// @notice Test shortcut for timelocked admin changes: applies the change as if it had been queued
///         ADMIN_DELAY earlier, then returns to the current time, so the surrounding scenario keeps its clock.
///         The timelock itself (delay, grace window, cancel, owner-only) is tested in AdminTimelock.t.sol.
library AdminOps {
    Vm private constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    function setAdapter(ProtectionManager m, address admin, address adapter, bool allowed) internal {
        uint256 t = block.timestamp;
        VM.prank(admin);
        m.queueSetAdapter(adapter, allowed);
        VM.warp(t + m.ADMIN_DELAY());
        VM.prank(admin);
        m.executeSetAdapter(adapter, allowed);
        VM.warp(t);
    }

    function setKeeper(ProtectionManager m, address admin, address keeper, bool allowed) internal {
        uint256 t = block.timestamp;
        VM.prank(admin);
        m.queueSetKeeper(keeper, allowed);
        VM.warp(t + m.ADMIN_DELAY());
        VM.prank(admin);
        m.executeSetKeeper(keeper, allowed);
        VM.warp(t);
    }

    function setMaxOracleAge(ProtectionManager m, address admin, uint256 maxAge) internal {
        uint256 t = block.timestamp;
        VM.prank(admin);
        m.queueSetMaxOracleAge(maxAge);
        VM.warp(t + m.ADMIN_DELAY());
        VM.prank(admin);
        m.executeSetMaxOracleAge(maxAge);
        VM.warp(t);
    }
}
