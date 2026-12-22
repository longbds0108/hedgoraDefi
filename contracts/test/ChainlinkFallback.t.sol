// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {BaseTest} from "./Base.t.sol";
import {ProtectionManager} from "../src/ProtectionManager.sol";
import {ChainlinkPriceAdapter} from "../src/oracles/ChainlinkPriceAdapter.sol";
import {ChroniclePriceAdapter} from "../src/oracles/ChroniclePriceAdapter.sol";
import {AggregatorV3Interface} from "../src/interfaces/AggregatorV3Interface.sol";
import {ChainlinkFeedMock} from "./helpers/ChainlinkFeedMock.sol";
import {ChronicleFeedMock} from "./helpers/ChronicleFeedMock.sol";

/// @dev The Chainlink adapter alone: the price and decimals it forwards, and what it refuses.
contract ChainlinkPriceAdapterTest is Test {
    ChainlinkFeedMock internal feed;
    ChainlinkPriceAdapter internal adapter;
    uint256 internal constant PRICE = 60_000e8;

    function setUp() public {
        vm.warp(1_790_000_000);
        feed = new ChainlinkFeedMock(8);
        feed.set(int256(PRICE), block.timestamp - 60);
        adapter = new ChainlinkPriceAdapter(AggregatorV3Interface(address(feed)), "CBTC/USD (Chainlink)", 8);
    }

    function test_ReadsPriceAndDecimalsFromTheFeed() public view {
        assertEq(adapter.decimals(), 8);
        (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredIn) =
            adapter.latestRoundData();
        assertEq(answer, int256(PRICE));
        assertEq(updatedAt, block.timestamp - 60);
        assertEq(startedAt, updatedAt);
        assertEq(roundId, 1);
        assertEq(answeredIn, 1);
        assertEq(adapter.description(), "CBTC/USD (Chainlink)");
        assertEq(address(adapter.source()), address(feed));
    }

    function test_ScalesDownToFewerDecimals() public {
        ChainlinkPriceAdapter six = new ChainlinkPriceAdapter(AggregatorV3Interface(address(feed)), "x", 6);
        assertEq(six.decimals(), 6);
        (, int256 answer,,,) = six.latestRoundData();
        assertEq(answer, int256(PRICE / 100)); // 60,000.000000 at 6 decimals
    }

    function test_RejectsZeroAnswer() public {
        feed.set(0, block.timestamp);
        vm.expectRevert(abi.encodeWithSelector(ChainlinkPriceAdapter.InvalidPrice.selector, int256(0)));
        adapter.latestRoundData();
    }

    function test_RejectsNegativeAnswer() public {
        feed.set(-5, block.timestamp);
        vm.expectRevert(abi.encodeWithSelector(ChainlinkPriceAdapter.InvalidPrice.selector, int256(-5)));
        adapter.latestRoundData();
    }

    function test_RejectsZeroTimestamp() public {
        feed.set(int256(PRICE), 0);
        vm.expectRevert(ChainlinkPriceAdapter.ZeroTimestamp.selector);
        adapter.latestRoundData();
    }

    function test_RejectsFutureTimestamp() public {
        feed.set(int256(PRICE), block.timestamp + 1);
        vm.expectRevert(abi.encodeWithSelector(ChainlinkPriceAdapter.FutureTimestamp.selector, block.timestamp + 1));
        adapter.latestRoundData();
    }

    function test_RejectsIncompleteRound() public {
        feed.set(int256(PRICE), block.timestamp);
        feed.setRound(5, 4); // answeredInRound 4 < roundId 5: the answer is carried over from an earlier round
        vm.expectRevert(abi.encodeWithSelector(ChainlinkPriceAdapter.RoundIncomplete.selector, uint80(5), uint80(4)));
        adapter.latestRoundData();
    }

    function test_AcceptsCompleteRoundWithTimestampNow() public {
        feed.set(int256(PRICE), block.timestamp);
        feed.setRound(5, 5);
        (,,, uint256 updatedAt,) = adapter.latestRoundData();
        assertEq(updatedAt, block.timestamp);
    }

    function test_RefusesToIncreasePrecision() public {
        ChainlinkFeedMock eighteen = new ChainlinkFeedMock(8);
        vm.expectRevert(abi.encodeWithSelector(ChainlinkPriceAdapter.InvalidDecimals.selector, uint8(8), uint8(18)));
        new ChainlinkPriceAdapter(AggregatorV3Interface(address(eighteen)), "x", 18);
    }

    function test_ConstructorRefusesZeroSource() public {
        vm.expectRevert("source");
        new ChainlinkPriceAdapter(AggregatorV3Interface(address(0)), "x", 8);
    }
}

/// @dev Inside Hedgora: a market priced by the Pyth Pro feed (primary), with Chainlink and Chronicle as fallbacks, in
///      that order. Every check runs through ProtectionManager.quote / executeProtection, as the keeper does.
contract ChainlinkFallbackTest is BaseTest {
    uint256 internal constant HIGH = 80_000e8;
    uint256 internal constant LOW = 60_000e8;

    ChainlinkFeedMock internal chainFeed;
    ChainlinkPriceAdapter internal chainAdapter;
    ChronicleFeedMock internal chron;
    ChroniclePriceAdapter internal chronAdapter;

    function setUp() public override {
        super.setUp();
        chainFeed = new ChainlinkFeedMock(8);
        chainAdapter = new ChainlinkPriceAdapter(AggregatorV3Interface(address(chainFeed)), "CBTC/USD (Chainlink)", 8);
        chron = new ChronicleFeedMock(8);
        chronAdapter = new ChroniclePriceAdapter(AggregatorV3Interface(address(chron)), "CIRBTC/USD (Chronicle)", 8);

        address[] memory list = new address[](3);
        list[0] = address(feedUsd); // primary: Pyth Pro relay
        list[1] = address(chainAdapter); // fallback 1: Chainlink
        list[2] = address(chronAdapter); // fallback 2 and cross-check: Chronicle
        _queueAndExecute(address(adapterUsd), list);

        // the sources are set after the 24 h timelock, so they start fresh at this moment
        feedUsd.setPrice(int256(HIGH));
        chainFeed.set(int256(HIGH), block.timestamp);
        chron.set(int256(HIGH), block.timestamp);
        _fundReserve(alice, usdc, 5_000 * USD);
        _openPosition(alice, marketUsd, 1e8, 40_000 * USD); // 1 BTC, debt 40,000: HF 1.6 at 80,000
    }

    // ----------------------------------------------------------- scenarios

    /// @notice Pyth stale, Chainlink fresh: the execution uses Chainlink, and the event names the source and its age.
    function test_PythStale_ChainlinkFresh_ExecutesViaChainlink() public {
        uint256 id = _policy();
        vm.warp(block.timestamp + 2 hours); // Pyth and Chronicle were last set 2 h ago: stale (maxOracleAge 1 h)
        chainFeed.set(int256(LOW), block.timestamp - 300); // Chainlink: 5 minutes old, 60,000
        assertEq(uint8(_skipOf(id)), uint8(ProtectionManager.Skip.None));
        vm.expectEmit(true, true, false, true, address(manager));
        emit ProtectionManager.OracleSourceUsed(id, address(chainAdapter), 1, 300, 0);
        assertGt(_execute(id), 0);
    }

    /// @notice Pyth fresh, Chainlink stale: the primary is used, whatever the fallbacks say.
    function test_PythFresh_ChainlinkStale_ExecutesViaPyth() public {
        uint256 id = _policy();
        vm.warp(block.timestamp + 2 hours);
        feedUsd.setPrice(int256(LOW)); // Pyth fresh, 60,000; Chainlink and Chronicle stay 2 h old
        vm.expectEmit(true, true, false, true, address(manager));
        emit ProtectionManager.OracleSourceUsed(id, address(feedUsd), 0, 0, 0);
        assertGt(_execute(id), 0);
    }

    /// @notice Both fresh and more than 200 bps apart: OracleDeviation, nothing is repaid, the reserve is not spent.
    function test_BothFreshOver200Bps_OracleDeviation_ReserveNotSpent() public {
        uint256 id = _policy();
        chainFeed.set(int256(LOW), block.timestamp); // Chainlink 60,000 vs Pyth 80,000: 33 % apart
        assertEq(uint8(_skipOf(id)), uint8(ProtectionManager.Skip.OracleDeviation));
        uint256 allocBefore = vault.allocation(id);
        uint256 freeBefore = vault.freeBalance(alice, address(usdc));
        uint256 marketBefore = usdc.balanceOf(address(marketUsd));
        uint32 ver = manager.policy(id).version;
        vm.expectRevert(
            abi.encodeWithSelector(ProtectionManager.NotExecutable.selector, ProtectionManager.Skip.OracleDeviation)
        );
        vm.prank(keeper);
        manager.executeProtection(id, ver);
        assertEq(vault.allocation(id), allocBefore, "no repayment reserved");
        assertEq(vault.freeBalance(alice, address(usdc)), freeBefore, "nothing returned to the reserve");
        assertEq(usdc.balanceOf(address(marketUsd)), marketBefore, "the market received nothing");
    }

    /// @notice The limit is inclusive: 200 bps apart is allowed, 250 bps is not (default maxDeviationBps = 200).
    function test_DeviationBoundary_200AllowedAnd250Refused() public {
        uint256 id = _policy();
        vm.warp(block.timestamp + 2 hours); // Chronicle stays stale and is not compared
        feedUsd.setPrice(int256(HIGH));
        chainFeed.set(int256(HIGH * 10_200 / 10_000), block.timestamp);
        assertTrue(_skipOf(id) != ProtectionManager.Skip.OracleDeviation, "2.00 % apart is within the limit");
        chainFeed.set(int256(HIGH * 10_250 / 10_000), block.timestamp);
        assertEq(uint8(_skipOf(id)), uint8(ProtectionManager.Skip.OracleDeviation), "2.50 % apart is over the limit");
    }

    /// @notice Every source stale: StalePrice, and the execution reverts with it.
    function test_AllStale_StalePrice() public {
        uint256 id = _policy();
        vm.warp(block.timestamp + 2 hours);
        assertEq(uint8(_skipOf(id)), uint8(ProtectionManager.Skip.StalePrice));
        uint32 ver = manager.policy(id).version;
        vm.expectRevert(
            abi.encodeWithSelector(ProtectionManager.NotExecutable.selector, ProtectionManager.Skip.StalePrice)
        );
        vm.prank(keeper);
        manager.executeProtection(id, ver);
    }

    /// @notice Chronicle is fresh again and far from the primary: OracleDeviation, even though Chainlink is stale.
    function test_ChronicleFreshAgainAndOff_OracleDeviation() public {
        uint256 id = _policy();
        vm.warp(block.timestamp + 2 hours);
        feedUsd.setPrice(int256(HIGH)); // Pyth fresh at 80,000
        chron.set(int256(LOW), block.timestamp); // Chronicle fresh at 60,000: 33 % apart
        assertEq(uint8(_skipOf(id)), uint8(ProtectionManager.Skip.OracleDeviation));
    }

    /// @notice Chronicle fresh and within 200 bps: it does not block; the deviation is reported in the event.
    function test_ChronicleFreshWithin200Bps_ExecutesAndReportsTheGap() public {
        uint256 id = _policy();
        vm.warp(block.timestamp + 2 hours);
        feedUsd.setPrice(int256(LOW)); // Pyth fresh at 60,000
        chron.set(int256(LOW * 101 / 100), block.timestamp); // Chronicle fresh at 60,600: 100 bps apart
        vm.expectEmit(true, true, false, true, address(manager));
        emit ProtectionManager.OracleSourceUsed(id, address(feedUsd), 0, 0, 100);
        assertGt(_execute(id), 0);
    }

    /// @notice A reverting source is dropped, not fatal: Chainlink is used while Chronicle reverts.
    function test_RevertingChronicle_DoesNotBlockChainlink() public {
        uint256 id = _policy();
        vm.warp(block.timestamp + 2 hours);
        chainFeed.set(int256(LOW), block.timestamp);
        chron.setReverting(true);
        vm.expectEmit(true, true, false, true, address(manager));
        emit ProtectionManager.OracleSourceUsed(id, address(chainAdapter), 1, 0, 0);
        assertGt(_execute(id), 0);
    }

    // ----------------------------------------------------------- admin path

    /// @notice The list is capped at three sources and read back in the order it was set (the timelock: ChroniclePrice.t.sol).
    function test_SourceList_IsCappedAndReadBackInOrder() public {
        address[] memory four = new address[](4);
        four[0] = address(feedUsd);
        four[1] = address(chainAdapter);
        four[2] = address(chronAdapter);
        four[3] = address(feedUsd);
        vm.startPrank(admin);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.InvalidParams.selector, "price sources"));
        manager.queuePriceSources(address(adapterUsd), four);
        vm.stopPrank();

        address[] memory list = new address[](3);
        list[0] = address(feedUsd);
        list[1] = address(chainAdapter);
        list[2] = address(chronAdapter);
        assertEq(manager.sourcesOf(address(adapterUsd))[1], address(chainAdapter), "the list is set in order");
        assertEq(manager.sourcesOf(address(adapterUsd)).length, 3);
    }

    // ----------------------------------------------------------- helpers

    function _skipOf(uint256 id) internal view returns (ProtectionManager.Skip) {
        return manager.quote(id).skip;
    }

    function _policy() internal returns (uint256 id) {
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        id = _create(alice, p, 5_000 * USD);
    }

    /// @dev Queues, waits ADMIN_DELAY, executes: the same path an admin change takes on-chain.
    function _queueAndExecute(address adapter, address[] memory list) internal {
        vm.prank(admin);
        manager.queuePriceSources(adapter, list);
        vm.warp(block.timestamp + manager.ADMIN_DELAY());
        vm.prank(admin);
        manager.executePriceSources(adapter, list);
    }
}
