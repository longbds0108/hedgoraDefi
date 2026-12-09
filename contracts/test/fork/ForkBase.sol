// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {ReserveVault} from "../../src/ReserveVault.sol";
import {RepayExecutor} from "../../src/RepayExecutor.sol";
import {ProtectionManager} from "../../src/ProtectionManager.sol";

/// @dev Fork tests read live chains, so they only run with FORK_TESTS=true:
///        FORK_TESTS=true forge test --match-path 'test/fork/*'
///      RPCs: ARC_TESTNET_RPC_URL (default https://rpc.testnet.arc.io), MAINNET_RPC_URL (default publicnode).
abstract contract ForkBase is Test {
    ReserveVault internal vault;
    ProtectionManager internal manager;
    RepayExecutor internal executor;
    address internal admin = makeAddr("admin");

    function _fork(string memory envKey, string memory fallbackUrl) internal returns (bool) {
        if (!vm.envOr("FORK_TESTS", false)) {
            vm.skip(true);
            return false;
        }
        vm.createSelectFork(vm.envOr(envKey, fallbackUrl));
        return true;
    }

    /// @dev Hedgora wired exactly like the deploy script, on the forked chain.
    function _deployHedgora(address token, uint256 maxOracleAge) internal {
        address[] memory tokens = new address[](1);
        tokens[0] = token;
        vault = new ReserveVault(tokens);
        manager = new ProtectionManager(vault, admin, maxOracleAge, new address[](0));
        executor = new RepayExecutor(address(manager));
        vm.prank(admin);
        manager.bindExecutor(executor);
        vault.bind(address(manager), address(executor));
    }

    function _params(address adapter, address user, uint256 maxPer) internal view returns (ProtectionManager.Params memory) {
        return ProtectionManager.Params({
            adapter: adapter,
            positionId: bytes32(uint256(uint160(user))),
            trigger: 1.3e18,
            target: 1.6e18,
            maxPerExecution: maxPer,
            dailyLimit: maxPer * 2,
            cooldown: 1 hours,
            expiry: uint64(block.timestamp + 30 days),
            tipBps: 10,
            tipMax: 10e6,
            keeperOnly: false
        });
    }
}
