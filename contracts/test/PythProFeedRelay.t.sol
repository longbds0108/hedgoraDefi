// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {MockPriceFeed} from "../src/mocks/MockPriceFeed.sol";
import {PythProFeedRelay, IPythLazer, IOwnedPriceFeed} from "../src/oracles/PythProFeedRelay.sol";

/// @dev Stands in for the Pyth Pro verifier: takes a fee, reads the EVM envelope (magic 0x2A22999A, 65-byte
///      signature, uint16 payload length) and returns the payload without checking the signature. The real
///      signature check runs in test/fork/ArcPythProFork.t.sol. Also deployed by keeper/test/feed-refresher-e2e.mjs.
contract FakePythLazer is IPythLazer {
    uint256 public fee;

    function setFee(uint256 f) external {
        fee = f;
    }

    function verification_fee() external view returns (uint256) {
        return fee;
    }

    function verifyUpdate(bytes calldata update) external payable returns (bytes memory, address) {
        require(msg.value >= fee, "Insufficient fee provided");
        require(update.length >= 71, "input too short");
        require(bytes4(update[0:4]) == 0x2A22999A, "invalid evm magic");
        uint256 len = uint16(bytes2(update[69:71]));
        require(update.length >= 71 + len, "input too short");
        return (update[71:71 + len], address(0xBEEF));
    }
}

contract RefuseEth {
    function go(PythProFeedRelay r, bytes calldata u) external payable {
        r.relay{value: msg.value}(u);
    }
}

contract PythProFeedRelayTest is Test {
    uint32 constant BTC = 1;
    uint32 constant EUR = 327;
    uint256 constant T0 = 1_796_915_459; // 2026-12-10, the time of the captured live update

    FakePythLazer pyth;
    MockPriceFeed usdFeed;
    MockPriceFeed eurFeed;
    PythProFeedRelay usd;
    PythProFeedRelay eur;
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

    /* ---------- payload builders (layout of docs.pyth.network/pro/payload-reference) ---------- */

    function _feed(uint32 id, int64 price, int16 expo, uint64 updatedUs) internal pure returns (bytes memory) {
        return abi.encodePacked(id, uint8(3), uint8(0), price, uint8(4), expo, uint8(12), uint8(1), updatedUs);
    }

    function _raw(uint64 tsUs, bytes memory feeds, uint8 n) internal pure returns (bytes memory) {
        return abi.encodePacked(uint32(0x93C7D375), tsUs, uint8(3), n, feeds);
    }

    /// @dev EVM envelope around a payload, with a zero signature (the fake verifier does not check it).
    function _wrap(bytes memory payload) internal pure returns (bytes memory) {
        return abi.encodePacked(bytes4(0x2A22999A), new bytes(65), uint16(payload.length), payload);
    }

    function _payload(uint64 tsUs, bytes memory feeds, uint8 n) internal pure returns (bytes memory) {
        return _wrap(_raw(tsUs, feeds, n));
    }

    function _btc(uint256 tSec, int64 price) internal pure returns (bytes memory) {
        uint64 us = uint64(tSec * 1e6);
        return _payload(us, _feed(BTC, price, -8, us), 1);
    }

    function _btcEur(uint256 tSec, int64 btc, int64 fx, uint256 fxSec) internal pure returns (bytes memory) {
        uint64 us = uint64(tSec * 1e6);
        return _payload(us, abi.encodePacked(_feed(BTC, btc, -8, us), _feed(EUR, fx, -5, uint64(fxSec * 1e6))), 2);
    }

    function _answer(MockPriceFeed f) internal view returns (int256 a, uint256 at) {
        (, a,, at,) = f.latestRoundData();
    }

    /* ---------- price maths ---------- */

    function test_UsdFeedTakesTheBtcPriceInEightDecimals() public {
        usd.relay(_btc(T0, 4_762_504_229_200));
        (int256 a, uint256 at) = _answer(usdFeed);
        assertEq(a, 4_762_504_229_200);
        assertEq(at, T0);
        assertEq(usd.lastTimestampUs(), T0 * 1e6);
    }

    function test_EurFeedDividesBtcUsdByEurUsd() public {
        // the live pair captured on 2026-12-10: BTC/USD 47,623.28649947 and EUR/USD 1.07984
        eur.relay(_btcEur(T0, 4_762_328_649_947, 107_984, T0));
        (int256 a,) = _answer(eurFeed);
        assertEq(a, 4_410_216_930_236); // 44,102.16930236 EUR
    }

    function test_ScalesOtherExponents() public {
        MockPriceFeed f18 = new MockPriceFeed(18, 1);
        PythProFeedRelay r = new PythProFeedRelay(pyth, IOwnedPriceFeed(address(f18)), BTC, 0, 120, 0, owner);
        f18.transferOwnership(address(r));
        r.relay(_btc(T0, 4_762_504_229_200));
        (int256 a,) = _answer(f18);
        assertEq(a, 47_625.042292e18);
    }

    /* ---------- order and freshness ---------- */

    function test_SkipsAnUpdateThatIsNotNewer() public {
        usd.relay(_btc(T0, 47_000e8));
        vm.expectEmit(address(usd));
        emit PythProFeedRelay.Skipped(uint64(T0 * 1e6), uint64(T0 * 1e6));
        usd.relay(_btc(T0, 46_000e8));
        usd.relay(_btc(T0 - 1, 45_000e8));
        (int256 a,) = _answer(usdFeed);
        assertEq(a, 47_000e8);
    }

    function test_RevertsWhenTheUpdateIsTooOld() public {
        vm.warp(T0 + 121);
        vm.expectRevert(abi.encodeWithSelector(PythProFeedRelay.StaleUpdate.selector, uint64(T0 * 1e6)));
        usd.relay(_btc(T0, 47_000e8));
    }

    function test_RevertsWhenTheUpdateIsInTheFuture() public {
        vm.expectRevert(abi.encodeWithSelector(PythProFeedRelay.FutureUpdate.selector, uint64((T0 + 61) * 1e6)));
        usd.relay(_btc(T0 + 61, 47_000e8));
    }

    function test_RevertsWhenTheBaseFeedItselfIsOld() public {
        uint64 us = uint64(T0 * 1e6);
        uint64 old = uint64((T0 - 600) * 1e6);
        vm.expectRevert(abi.encodeWithSelector(PythProFeedRelay.StaleUpdate.selector, old));
        usd.relay(_payload(us, _feed(BTC, 47_000e8, -8, old), 1));
    }

    function test_AcceptsAWeekendEurQuoteUpToMaxQuoteAge() public {
        eur.relay(_btcEur(T0, 47_000e8, 108_000, T0 - 2 days)); // FX closed since Friday
        (int256 a,) = _answer(eurFeed);
        assertEq(a, 43_518.51851851e8);
        vm.warp(T0 + 30);
        vm.expectRevert(abi.encodeWithSelector(PythProFeedRelay.StaleQuote.selector, uint64((T0 - 3 days - 1) * 1e6)));
        eur.relay(_btcEur(T0 + 30, 47_000e8, 108_000, T0 - 3 days - 1));
    }

    /* ---------- parser ---------- */

    function test_RevertsOnAMissingFeed() public {
        vm.expectRevert(abi.encodeWithSelector(PythProFeedRelay.MissingFeed.selector, EUR));
        eur.relay(_btc(T0, 47_000e8));
        uint64 us = uint64(T0 * 1e6);
        vm.expectRevert(abi.encodeWithSelector(PythProFeedRelay.MissingFeed.selector, BTC));
        usd.relay(_payload(us, _feed(7, 1e8, -8, us), 1));
    }

    function test_RevertsOnAMissingPrice() public {
        uint64 us = uint64(T0 * 1e6);
        bytes memory noPrice = abi.encodePacked(BTC, uint8(2), uint8(4), int16(-8), uint8(12), uint8(1), us);
        vm.expectRevert(abi.encodeWithSelector(PythProFeedRelay.MissingValue.selector, BTC));
        usd.relay(_payload(us, noPrice, 1));
        bytes memory noTime =
            abi.encodePacked(BTC, uint8(3), uint8(0), int64(47_000e8), uint8(4), int16(-8), uint8(12), uint8(0));
        vm.expectRevert(abi.encodeWithSelector(PythProFeedRelay.MissingValue.selector, BTC));
        usd.relay(_payload(us, noTime, 1));
    }

    function test_RevertsOnAPropertyItDoesNotRead() public {
        uint64 us = uint64(T0 * 1e6);
        bytes memory withConfidence = abi.encodePacked(BTC, uint8(2), uint8(0), int64(47_000e8), uint8(3), uint16(10));
        vm.expectRevert(abi.encodeWithSelector(PythProFeedRelay.UnsupportedProperty.selector, uint8(3)));
        usd.relay(_payload(us, withConfidence, 1));
    }

    function test_RevertsOnBadMagicTruncationAndExtraBytes() public {
        uint64 us = uint64(T0 * 1e6);
        bytes memory ok = _raw(us, _feed(BTC, 47_000e8, -8, us), 1);
        bytes memory bad = bytes.concat(ok);
        bad[0] = 0x00;
        vm.expectRevert(PythProFeedRelay.BadMagic.selector);
        usd.relay(_wrap(bad));

        bytes memory short = new bytes(ok.length - 1);
        for (uint256 i; i < short.length; ++i) {
            short[i] = ok[i];
        }
        vm.expectRevert(PythProFeedRelay.Truncated.selector);
        usd.relay(_wrap(short));

        vm.expectRevert(PythProFeedRelay.ExtraBytes.selector);
        usd.relay(_wrap(bytes.concat(ok, hex"00")));

        vm.expectRevert(bytes("invalid evm magic")); // the verifier's own check of the envelope
        usd.relay(bytes.concat(ok, new bytes(40)));
    }

    function test_RevertsOnANonPositivePrice() public {
        vm.expectRevert(PythProFeedRelay.InvalidPrice.selector);
        usd.relay(_btc(T0, -1));
        vm.expectRevert(PythProFeedRelay.InvalidPrice.selector);
        eur.relay(_btcEur(T0, 47_000e8, -5, T0));
    }

    /* ---------- fee, access, release ---------- */

    function test_AnyonePaysTheFeeAndGetsTheRestBack() public {
        pyth.setFee(7);
        address relayer = makeAddr("relayer");
        vm.deal(relayer, 100);
        vm.prank(relayer);
        usd.relay{value: 100}(_btc(T0, 47_000e8));
        assertEq(relayer.balance, 93);
        assertEq(address(pyth).balance, 7);
        assertEq(address(usd).balance, 0);
    }

    function test_ShortFeeRevertsInsidePyth() public {
        pyth.setFee(7);
        vm.expectRevert(bytes("Insufficient fee provided"));
        usd.relay{value: 6}(_btc(T0, 47_000e8));
    }

    function test_RefundFailureReverts() public {
        RefuseEth c = new RefuseEth();
        vm.deal(address(this), 10);
        vm.expectRevert(PythProFeedRelay.RefundFailed.selector);
        c.go{value: 10}(usd, _btc(T0, 47_000e8));
    }

    function test_OnlyTheOwnerReleasesTheFeed() public {
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, address(this)));
        usd.queueReleaseFeed(address(this));

        vm.prank(owner);
        usd.queueReleaseFeed(owner);
        vm.warp(block.timestamp + usd.ADMIN_DELAY());
        vm.prank(owner);
        usd.executeReleaseFeed(owner);
        assertEq(usdFeed.owner(), owner);
        // while released, relayed prices cannot land (a quote time now: the 24 h wait has passed the old one)
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, address(usd)));
        usd.relay(_btc(block.timestamp, 47_000e8));
        // the owner moves the price by hand, then gives the feed back
        vm.startPrank(owner);
        usdFeed.setPrice(30_000e8);
        usdFeed.transferOwnership(address(usd));
        vm.stopPrank();
        vm.warp(block.timestamp + 1);
        usd.relay(_btc(block.timestamp, 47_000e8));
        (int256 a,) = _answer(usdFeed);
        assertEq(a, 47_000e8);
    }

    function test_ConstructorReadsDecimalsAndRefusesZero() public {
        assertEq(usd.feedDecimals(), 8);
        vm.expectRevert(PythProFeedRelay.ZeroAddress.selector);
        new PythProFeedRelay(IPythLazer(address(0)), IOwnedPriceFeed(address(usdFeed)), BTC, 0, 120, 0, owner);
        vm.prank(owner);
        vm.expectRevert(PythProFeedRelay.ZeroAddress.selector);
        usd.queueReleaseFeed(address(0));
    }

    receive() external payable {}
}
