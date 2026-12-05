// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ForkBase} from "./ForkBase.sol";
import {StorkPriceAdapter} from "../../src/oracles/StorkPriceAdapter.sol";
import {IStork, StorkStructs} from "../../src/oracles/IStork.sol";

/// @dev Against the real Stork contract on Arc Testnet (docs.stork.network/resources/contract-addresses/evm#arc).
contract ArcStorkForkTest is ForkBase {
    IStork internal constant STORK = IStork(0xacC0a0cF13571d30B4b8637996F5D6D774d4fd62);
    StorkPriceAdapter internal feed;

    function setUp() public {
        if (!_fork("ARC_TESTNET_RPC_URL", "https://rpc.testnet.arc.io")) return;
        feed = new StorkPriceAdapter(STORK, "BTCUSD");
    }

    function test_ReadsRealStorkBtcUsd_WhichIsStaleOnTestnet() public view {
        (, int256 answer,, uint256 updatedAt,) = feed.latestRoundData();
        StorkStructs.TemporalNumericValue memory v = STORK.getTemporalNumericValueUnsafeV1(keccak256("BTCUSD"));
        assertEq(answer, int256(v.quantizedValue));
        assertEq(updatedAt, v.timestampNs / 1e9);
        assertGt(answer, 1_000e18, "a BTC price with 18 decimals");
        // the reason Hedgora's testnet markets keep a labelled mock feed: no one pushes BTCUSD here
        assertGt(block.timestamp - updatedAt, 30 days, "stale on Arc Testnet");
    }

    function test_RealStorkRejectsAForgedUpdate() public {
        StorkStructs.TemporalNumericValueInput[] memory a = new StorkStructs.TemporalNumericValueInput[](1);
        a[0].temporalNumericValue = StorkStructs.TemporalNumericValue(uint64(block.timestamp * 1e9), 60_000e18);
        a[0].id = keccak256("BTCUSD");
        bytes32 h = keccak256("not signed by Stork");
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(0xBAD, h);
        (a[0].v, a[0].r, a[0].s) = (v, r, s);
        vm.deal(address(this), 1 ether);
        vm.expectRevert(bytes4(0x8baa579f)); // StorkErrors.InvalidSignature
        feed.updatePrice{value: 1}(abi.encode(a));
    }

    function test_FeeIsOneWeiPerUpdate() public view {
        StorkStructs.TemporalNumericValueInput[] memory a = new StorkStructs.TemporalNumericValueInput[](1);
        assertEq(STORK.getUpdateFeeV1(a), 1);
    }
}
