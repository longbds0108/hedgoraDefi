// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {MockPriceFeed} from "../src/mocks/MockPriceFeed.sol";
import {PythProFeedRelay, IOwnedPriceFeed} from "../src/oracles/PythProFeedRelay.sol";
import {FakePythLazer} from "./PythProFeedRelay.t.sol";

/// Item 4 (v5.x): a payload that lists one feed id twice is refused, a quote timestamp in the future is refused, and a
/// feed release waits 24 hours.
contract RelayHardeningTest is Test {
    uint32 constant BTC = 1;
    uint32 constant EUR = 327;
    uint256 constant T0 = 1_796_915_459;

    FakePythLazer pyth;
    MockPriceFeed usdFeed;
    MockPriceFeed eurFeed;
    PythProFeedRelay usd; // BTC only
    PythProFeedRelay eur; // BTC / EUR
    address owner = makeAddr("owner");

    function setUp() public {
        vm.warp(T0);
        pyth = new FakePythLazer();
        usdFeed = new MockPriceFeed(8, 47_000e8);
        eurFeed = new MockPriceFeed(8, 43_000e8);
        usd = new PythProFeedRelay(pyth, IOwnedPriceFeed(address(usdFeed)), BTC, 0, 120, 0, owner);
        eur = new PythProFeedRelay(pyth, IOwnedPriceFeed(address(eurFeed)), BTC, EUR, 120, 3 days, owner);
        usdFeed.transferOwnership(address(usd));
        eurFeed.transferOwnership(address(eur));
    }

    // ---- payload builders (same layout as PythProFeedRelay.t.sol)

    function _feed(uint32 id, int64 price, int16 expo, uint64 updatedUs) internal pure returns (bytes memory) {
        return abi.encodePacked(id, uint8(3), uint8(0), price, uint8(4), expo, uint8(12), uint8(1), updatedUs);
    }

    function _payload(uint64 tsUs, bytes memory feeds, uint8 n) internal pure returns (bytes memory) {
        bytes memory raw = abi.encodePacked(uint32(0x93C7D375), tsUs, uint8(3), n, feeds);
        return abi.encodePacked(bytes4(0x2A22999A), new bytes(65), uint16(raw.length), raw);
    }

    // ---- duplicate feed ids

    function test_RefusesTheSameBtcFeedTwice() public {
        uint64 us = uint64(T0 * 1e6);
        bytes memory u = _payload(us, abi.encodePacked(_feed(BTC, 47_000e8, -8, us), _feed(BTC, 1e8, -8, us)), 2);
        vm.expectRevert(abi.encodeWithSelector(PythProFeedRelay.DuplicateFeed.selector, BTC));
        eur.relay(u);
    }

    function test_RefusesAnyFeedIdTwice() public {
        uint64 us = uint64(T0 * 1e6);
        bytes memory u = _payload(us, abi.encodePacked(_feed(BTC, 47_000e8, -8, us), _feed(999, 1, -8, us), _feed(999, 2, -8, us)), 3);
        vm.expectRevert(abi.encodeWithSelector(PythProFeedRelay.DuplicateFeed.selector, uint32(999)));
        usd.relay(u);
    }

    function test_RefusesTheQuoteFeedTwice() public {
        uint64 us = uint64(T0 * 1e6);
        bytes memory u = _payload(us, abi.encodePacked(_feed(BTC, 47_000e8, -8, us), _feed(EUR, 1e5, -5, us), _feed(EUR, 2e5, -5, us)), 3);
        vm.expectRevert(abi.encodeWithSelector(PythProFeedRelay.DuplicateFeed.selector, EUR));
        eur.relay(u);
    }

    // ---- future quote timestamps

    function test_RefusesABaseQuoteFromTheFuture() public {
        uint64 future = uint64((T0 + 61) * 1e6);
        bytes memory u = _payload(uint64(T0 * 1e6), _feed(BTC, 47_000e8, -8, future), 1);
        vm.expectRevert(abi.encodeWithSelector(PythProFeedRelay.FutureQuote.selector, future));
        usd.relay(u);
    }

    function test_RefusesAQuoteFeedFromTheFuture() public {
        uint64 us = uint64(T0 * 1e6);
        uint64 future = uint64((T0 + 61) * 1e6);
        bytes memory u = _payload(us, abi.encodePacked(_feed(BTC, 47_000e8, -8, us), _feed(EUR, 1e5, -5, future)), 2);
        vm.expectRevert(abi.encodeWithSelector(PythProFeedRelay.FutureQuote.selector, future));
        eur.relay(u);
    }

    function test_AQuoteSixtySecondsAheadIsStillAccepted() public {
        uint64 us = uint64(T0 * 1e6);
        uint64 ahead = uint64((T0 + 60) * 1e6);
        eur.relay(_payload(us, abi.encodePacked(_feed(BTC, 47_000e8, -8, us), _feed(EUR, 1e5, -5, ahead)), 2));
        (, int256 a,,,) = eurFeed.latestRoundData();
        assertEq(a, 47_000e8, "BTC in EUR: 47,000 at a 1.0 EUR/USD quote, relayed");
    }

    // ---- feed release timelock

    function test_FeedReleaseWaitsTwentyFourHours() public {
        uint256 t = block.timestamp;
        vm.prank(owner);
        usd.queueReleaseFeed(owner);
        vm.warp(t + 1 days - 1);
        vm.prank(owner);
        vm.expectRevert();
        usd.executeReleaseFeed(owner);
        vm.warp(t + 1 days);
        vm.prank(owner);
        usd.executeReleaseFeed(owner);
        assertEq(usdFeed.owner(), owner);
    }

    function test_QueuedReleaseCanBeCancelled() public {
        vm.prank(owner);
        bytes32 opId = usd.queueReleaseFeed(owner);
        vm.prank(owner);
        usd.cancelRelease(opId);
        vm.warp(block.timestamp + 1 days);
        vm.prank(owner);
        vm.expectRevert();
        usd.executeReleaseFeed(owner);
        assertEq(usdFeed.owner(), address(usd), "still relayed");
    }

    function test_ReleaseQueueIsOwnerOnly() public {
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, address(this)));
        usd.queueReleaseFeed(address(this));
    }
}
