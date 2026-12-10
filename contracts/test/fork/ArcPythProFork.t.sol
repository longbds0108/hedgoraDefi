// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ForkBase} from "./ForkBase.sol";
import {MockPriceFeed} from "../../src/mocks/MockPriceFeed.sol";
import {PythProFeedRelay, IPythLazer, IOwnedPriceFeed} from "../../src/oracles/PythProFeedRelay.sol";

/// @dev Against the real Pyth Pro verifier on Arc Testnet (docs.pyth.network/pro/contract-addresses), with two
///      updates signed by Pyth Pro and captured from its API on 2026-12-10, and Hedgora's live testnet feeds.
contract ArcPythProForkTest is ForkBase {
    IPythLazer internal constant PYTH_PRO = IPythLazer(0xACeA761c27A909d4D3895128EBe6370FDE2dF481);
    MockPriceFeed internal constant FEED_USD = MockPriceFeed(0x5B234eFa8e6A9A2De78C123B4db39c147711263C);
    MockPriceFeed internal constant FEED_EUR = MockPriceFeed(0x629B6C38b64Edf89b67A1AD23E4054Ca318028D5);
    address internal constant SIGNER = 0x26FB61A864c758AE9fBA027a96010480658385B9;

    /// BTC/USD (feed 1) 47,625.04229200 at 1796915458.6 s
    bytes internal constant BTC_USD =
        hex"2a22999a056eb18b8d752015daa8620ba8d534f98d97422b6a5dda078dc6529ba86e5dea29db940e5825344512a47b642c6eb9a95c707dba7be239d7be8505fa3fd0ddf100002993c7d37500066248fb99ec40030100000001030000000454db5f715004fff80c0100066248fb99ec40";
    /// BTC/USD 47,623.28649947 and EUR/USD (feed 327) 1.07984 at 1796915459.0 s
    bytes internal constant BTC_USD_EUR_USD =
        hex"2a22999a59b978bf109b7679c91fd137d6f999e4401e4ae3c8de66b64999751c3e065c09279bee0b1d882c67ba0f0cd4f6dfae19d35f0224c481d4cd3367f839d2774e7201004493c7d37500066248fba006c0030200000001030000000454d0e850db04fff80c0100066248fba006c0000001470300000000000001a5d004fffb0c0100066248fba006c0";

    PythProFeedRelay internal usd;
    PythProFeedRelay internal eur;

    function setUp() public {
        if (!_fork("ARC_TESTNET_RPC_URL", "https://rpc.testnet.arc.io")) return;
        vm.warp(1_796_915_470);
        usd = new PythProFeedRelay(PYTH_PRO, IOwnedPriceFeed(address(FEED_USD)), 1, 0, 120, 0, admin);
        eur = new PythProFeedRelay(PYTH_PRO, IOwnedPriceFeed(address(FEED_EUR)), 1, 327, 120, 3 days, admin);
        vm.prank(FEED_USD.owner());
        FEED_USD.transferOwnership(address(usd));
        vm.prank(FEED_EUR.owner());
        FEED_EUR.transferOwnership(address(eur));
    }

    function test_RealVerifierAcceptsTheSignedUpdates() public {
        assertEq(PYTH_PRO.verification_fee(), 0);
        (bytes memory payload, address signer) = PYTH_PRO.verifyUpdate(BTC_USD);
        assertEq(signer, SIGNER);
        assertEq(payload.length, 41);
    }

    function test_RelaysSignedPricesIntoTheLiveFeeds() public {
        usd.relay(BTC_USD);
        eur.relay(BTC_USD_EUR_USD);
        (, int256 a,, uint256 at,) = FEED_USD.latestRoundData();
        assertEq(a, 4_762_504_229_200);
        assertEq(at, block.timestamp);
        (, int256 e,,,) = FEED_EUR.latestRoundData();
        assertEq(e, 4_410_216_930_236); // 47,623.28649947 / 1.07984
    }

    function test_RealVerifierRejectsATamperedPrice() public {
        bytes memory u = BTC_USD;
        u[u.length - 20] = bytes1(uint8(u[u.length - 20]) ^ 0x01); // one bit of the price
        vm.expectRevert();
        usd.relay(u);
    }

    function test_TooLateOnceMaxDelayPasses() public {
        vm.warp(1_796_915_458 + 121);
        vm.expectRevert(abi.encodeWithSelector(PythProFeedRelay.StaleUpdate.selector, uint64(1_796_915_458_600_000)));
        usd.relay(BTC_USD);
    }
}
