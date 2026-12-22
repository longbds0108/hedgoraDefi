// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ForkBase} from "./ForkBase.sol";
import {ChroniclePriceAdapter} from "../../src/oracles/ChroniclePriceAdapter.sol";
import {AggregatorV3Interface} from "../../src/interfaces/AggregatorV3Interface.sol";
import {Vm} from "forge-std/Vm.sol";

/// @dev The real Chronicle feeds on Arc Testnet (docs.chroniclelabs.org/Developers/testnet, read 2026-12-22).
///      Chronicle reads are whitelisted per caller. The fork simulates the whitelisting (`selfKiss`) for the adapter
///      address on this local fork only: nothing is sent to the network.
contract ArcChronicleForkTest is ForkBase {
    address internal constant SELF_KISSER = 0xDecd203Ef38DEce4553Fc9fD5C570c26bD34B07F;
    address internal constant CIRBTC_USD = 0x791CdfE4251B55D89081a45A1cbBEA521767097d;
    address internal constant CIRBTC_EUR = 0xA86aa49C9533F87Da825A37635afcA2e53F6DF28;

    function _whitelist(address oracle, address who) internal {
        (bool ok,) = SELF_KISSER.call(abi.encodeWithSignature("selfKiss(address,address)", oracle, who));
        require(ok, "selfKiss");
    }

    function test_AdapterForwardsTheRealCirBtcUsdFeed() public {
        if (!_fork("ARC_TESTNET_RPC_URL", "https://rpc.testnet.arc.io")) return;
        ChroniclePriceAdapter a = new ChroniclePriceAdapter(AggregatorV3Interface(CIRBTC_USD), "CIRBTC/USD (Chronicle)", 18);
        _whitelist(CIRBTC_USD, address(a));
        assertEq(a.decimals(), 18);
        (, int256 answer,, uint256 updatedAt,) = a.latestRoundData();
        vm.prank(address(a)); // the raw read is whitelisted for the adapter only
        (, int256 raw,, uint256 rawUpdated,) = AggregatorV3Interface(CIRBTC_USD).latestRoundData();
        assertEq(answer, raw);
        assertEq(updatedAt, rawUpdated);
        assertGt(answer, 1_000e18, "a BTC price with 18 decimals");
        // The feed's age is an observation, not a requirement: testnet feeds can stop updating.
        emit log_named_uint("cirBTC/USD age (s)", block.timestamp - updatedAt);
    }

    /// @dev The EUR market prices cirBTC in EUR, so its Chronicle pair is CIRBTC/EUR (decision 2026-12-22), not EURC/USD.
    function test_AdapterForwardsTheRealCirBtcEurFeed() public {
        if (!_fork("ARC_TESTNET_RPC_URL", "https://rpc.testnet.arc.io")) return;
        ChroniclePriceAdapter a = new ChroniclePriceAdapter(AggregatorV3Interface(CIRBTC_EUR), "CIRBTC/EUR (Chronicle)", 18);
        _whitelist(CIRBTC_EUR, address(a));
        (, int256 answer,,,) = a.latestRoundData();
        assertGt(answer, 1_000e18, "a BTC price in EUR with 18 decimals");
        assertLt(answer, 1_000_000e18);
    }

    function test_UnwhitelistedAdapterIsRefusedByChronicle() public {
        if (!_fork("ARC_TESTNET_RPC_URL", "https://rpc.testnet.arc.io")) return;
        ChroniclePriceAdapter a = new ChroniclePriceAdapter(AggregatorV3Interface(CIRBTC_EUR), "CIRBTC/EUR (Chronicle)", 18);
        vm.expectRevert();
        a.latestRoundData();
    }
}
