// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {BaseTest} from "./Base.t.sol";
import {ProtectionManager} from "../src/ProtectionManager.sol";
import {ChroniclePriceAdapter} from "../src/oracles/ChroniclePriceAdapter.sol";
import {AggregatorV3Interface} from "../src/interfaces/AggregatorV3Interface.sol";
import {MockLendingMarket} from "../src/mocks/MockLendingMarket.sol";
import {MockLendingAdapter} from "../src/mocks/MockLendingAdapter.sol";
import {ChronicleFeedMock} from "./helpers/ChronicleFeedMock.sol";
import {AdminOps} from "./helpers/AdminOps.sol";

/// @dev The adapter alone: what it forwards, what it refuses, and that nothing on it can change the price.
contract ChroniclePriceAdapterTest is Test {
    ChronicleFeedMock internal feed;
    ChroniclePriceAdapter internal adapter;
    address internal owner = makeAddr("owner");
    uint256 internal constant PRICE = 60_000e18;

    function setUp() public {
        vm.warp(1_790_000_000);
        feed = new ChronicleFeedMock(18);
        feed.set(int256(PRICE), block.timestamp - 60);
        adapter = new ChroniclePriceAdapter(AggregatorV3Interface(address(feed)), "CIRBTC/USD (Chronicle)", 18);
    }

    function test_ReadsTheFeedPriceAndDecimals() public view {
        assertEq(adapter.decimals(), 18);
        (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredIn) = adapter.latestRoundData();
        assertEq(answer, int256(PRICE));
        assertEq(updatedAt, block.timestamp - 60);
        assertEq(startedAt, updatedAt);
        assertEq(roundId, 1);
        assertEq(answeredIn, 1);
        assertEq(adapter.description(), "CIRBTC/USD (Chronicle)");
        assertEq(address(adapter.source()), address(feed));
    }

    function test_RejectsZeroAnswer() public {
        feed.set(0, block.timestamp);
        vm.expectRevert(abi.encodeWithSelector(ChroniclePriceAdapter.InvalidPrice.selector, int256(0)));
        adapter.latestRoundData();
    }

    function test_RejectsNegativeAnswer() public {
        feed.set(-5, block.timestamp);
        vm.expectRevert(abi.encodeWithSelector(ChroniclePriceAdapter.InvalidPrice.selector, int256(-5)));
        adapter.latestRoundData();
    }

    function test_RejectsZeroTimestamp() public {
        feed.set(int256(PRICE), 0);
        vm.expectRevert(ChroniclePriceAdapter.ZeroTimestamp.selector);
        adapter.latestRoundData();
    }

    function test_RejectsFutureTimestamp() public {
        feed.set(int256(PRICE), block.timestamp + 1);
        vm.expectRevert(abi.encodeWithSelector(ChroniclePriceAdapter.FutureTimestamp.selector, block.timestamp + 1));
        adapter.latestRoundData();
    }

    function test_AcceptsTimestampNow() public {
        feed.set(int256(PRICE), block.timestamp);
        (,, , uint256 updatedAt,) = adapter.latestRoundData();
        assertEq(updatedAt, block.timestamp);
    }

    function test_FeedRevertPassesThrough() public {
        feed.setReverting(true);
        vm.expectRevert("NotTolled");
        adapter.latestRoundData();
    }

    function test_ConstructorRefusesZeroSource() public {
        vm.expectRevert("source");
        new ChroniclePriceAdapter(AggregatorV3Interface(address(0)), "x", 18);
    }

    /// @notice Chronicle answers in 18 decimals; the testnet price feeds in 8. The adapter divides the answer down, so
    ///         ProtectionManager (which refuses different decimals) can use it as the reference.
    function test_ScalesAnswerDownToTheTargetDecimals() public {
        ChroniclePriceAdapter eight = new ChroniclePriceAdapter(AggregatorV3Interface(address(feed)), "CIRBTC/USD (Chronicle)", 8);
        assertEq(eight.decimals(), 8);
        (, int256 answer,, uint256 updatedAt,) = eight.latestRoundData();
        assertEq(answer, int256(PRICE / 1e10)); // 60,000.00000000 at 8 decimals
        assertEq(updatedAt, block.timestamp - 60);
    }

    function test_RefusesToIncreasePrecision() public {
        ChronicleFeedMock eight = new ChronicleFeedMock(8);
        vm.expectRevert(abi.encodeWithSelector(ChroniclePriceAdapter.InvalidDecimals.selector, uint8(8), uint8(18)));
        new ChroniclePriceAdapter(AggregatorV3Interface(address(eight)), "x", 18);
    }

    function test_RejectsAnswerThatScalesToZero() public {
        feed.set(1e9, block.timestamp); // 1e-9 in 18 decimals: below one unit of 8 decimals
        ChroniclePriceAdapter eight = new ChroniclePriceAdapter(AggregatorV3Interface(address(feed)), "x", 8);
        vm.expectRevert(abi.encodeWithSelector(ChroniclePriceAdapter.InvalidPrice.selector, int256(0)));
        eight.latestRoundData();
    }

    /// @notice Every external entry point of the adapter, and the admin-style calls a price owner would make, called
    ///         by the owner address: each either does not exist or reverts, and the price stays as it was.
    function test_NoOwnerPathChangesThePrice() public {
        (, int256 before,, uint256 tBefore,) = adapter.latestRoundData();
        vm.startPrank(owner);
        assertEq(adapter.decimals(), 18);
        adapter.description();
        adapter.source();
        adapter.latestRoundData();
        vm.stopPrank();

        bytes[] memory attempts = new bytes[](9);
        attempts[0] = abi.encodeWithSignature("setPrice(int256)", int256(1));
        attempts[1] = abi.encodeWithSignature("setPrice(uint256)", uint256(1));
        attempts[2] = abi.encodeWithSignature("setAnswer(int256)", int256(1));
        attempts[3] = abi.encodeWithSignature("releaseFeed(address)", owner);
        attempts[4] = abi.encodeWithSignature("updatePrice(bytes)", bytes(""));
        attempts[5] = abi.encodeWithSignature("transferOwnership(address)", owner);
        attempts[6] = abi.encodeWithSignature("renounceOwnership()");
        attempts[7] = abi.encodeWithSignature("setSource(address)", owner);
        attempts[8] = abi.encodeWithSignature("owner()");
        for (uint256 i = 0; i < attempts.length; i++) {
            vm.prank(owner);
            (bool ok,) = address(adapter).call(attempts[i]);
            assertFalse(ok, "an owner call changed or read the adapter");
        }
        (, int256 afterAnswer,, uint256 tAfter,) = adapter.latestRoundData();
        assertEq(afterAnswer, before);
        assertEq(tAfter, tBefore);
    }
}

/// @dev The adapter inside Hedgora: a market priced through it, cross-checked against the Pyth relay feed.
contract ChroniclePriceTest is BaseTest {
    ChronicleFeedMock internal chron;
    ChroniclePriceAdapter internal chronAdapter;
    MockLendingMarket internal marketChron;
    MockLendingAdapter internal adapterChron;
    uint256 internal constant HIGH = 80_000e8;
    uint256 internal constant LOW = 60_000e8;

    function setUp() public override {
        super.setUp();
        chron = new ChronicleFeedMock(8); // 8 dp, like the reference feed in this fixture (the manager needs equal decimals)
        chron.set(int256(HIGH), block.timestamp);
        chronAdapter = new ChroniclePriceAdapter(AggregatorV3Interface(address(chron)), "CIRBTC/USD (Chronicle)", 8);
        feedUsd.setPrice(int256(HIGH)); // the reference source: the Pyth Pro relay feed
        marketChron = new MockLendingMarket(mbtc, usdc, chronAdapter, 0.8e18);
        adapterChron = new MockLendingAdapter(marketChron);
        AdminOps.setAdapter(manager, admin, address(adapterChron), true);
        usdc.mint(address(this), 1_000_000 * USD);
        usdc.approve(address(marketChron), type(uint256).max);
        marketChron.supply(1_000_000 * USD);
        _setSources(address(adapterChron), address(chronAdapter), address(feedUsd));
        _refresh(HIGH, HIGH);
        _openPosition(alice, marketChron, 1e8, 40_000 * USD); // 1 BTC, HF 1.6 at 80,000
        _fundReserve(alice, usdc, 5_000 * USD);
    }

    // ----------------------------------------------------------- helpers

    /// @dev Queues, waits ADMIN_DELAY, executes: the same path an admin change takes on-chain.
    function _setSources(address adapter, address primary, address refFeed) internal {
        address[] memory list = _list2(primary, refFeed);
        vm.prank(admin);
        manager.queuePriceSources(adapter, list);
        vm.warp(block.timestamp + manager.ADMIN_DELAY());
        vm.prank(admin);
        manager.executePriceSources(adapter, list);
    }

    function _list2(address a, address b) internal pure returns (address[] memory list) {
        list = new address[](2);
        list[0] = a;
        list[1] = b;
    }

    /// @dev Sets both sources to the given prices with the current timestamp.
    function _refresh(uint256 chronPrice, uint256 refPrice) internal {
        chron.set(int256(chronPrice), block.timestamp);
        feedUsd.setPrice(int256(refPrice));
    }

    function _policy() internal returns (uint256 id) {
        ProtectionManager.Params memory p = _params(adapterChron, alice);
        id = _create(alice, p, 5_000 * USD);
    }

    function _skipOf(uint256 id) internal view returns (ProtectionManager.Skip) {
        return manager.quote(id).skip;
    }

    // ----------------------------------------------------------- the two-source check

    function test_BothAgree_ExecutesOnChronicle() public {
        uint256 id = _policy();
        _refresh(LOW, LOW); // the price falls: HF 1.2, below the 1.3 trigger
        vm.expectEmit(true, true, false, false, address(manager)); // topics only: the age is checked in ChainlinkFallback.t.sol
        emit ProtectionManager.OracleSourceUsed(id, address(chronAdapter), 0, 0, 0);
        uint256 amount = _execute(id);
        assertGt(amount, 0);
    }

    function test_Deviation_QuoteIsOracleDeviation_ExecuteRevertsAndReserveIsNotSpent() public {
        uint256 id = _policy();
        _refresh(LOW, HIGH); // Chronicle 60,000 vs Pyth 80,000: 33 % apart
        assertEq(uint8(_skipOf(id)), uint8(ProtectionManager.Skip.OracleDeviation));
        uint256 allocBefore = vault.allocation(id);
        uint256 freeBefore = vault.freeBalance(alice, address(usdc));
        uint256 marketBefore = usdc.balanceOf(address(marketChron));
        uint32 ver = manager.policy(id).version;
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.NotExecutable.selector, ProtectionManager.Skip.OracleDeviation));
        vm.prank(keeper);
        manager.executeProtection(id, ver);
        assertEq(vault.allocation(id), allocBefore, "no repayment reserved");
        assertEq(vault.freeBalance(alice, address(usdc)), freeBefore, "nothing returned to the reserve");
        assertEq(usdc.balanceOf(address(marketChron)), marketBefore, "the market received nothing");
    }

    function test_Deviation_BoundaryIs200Bps() public {
        uint256 id = _policy();
        // 2.00 % apart is allowed; 2.50 % is not (200 bps is the default limit)
        _refresh(LOW, LOW * 10_200 / 10_000);
        assertTrue(_skipOf(id) != ProtectionManager.Skip.OracleDeviation, "2.00 % apart is within the limit");
        _refresh(LOW, LOW * 10_250 / 10_000);
        assertEq(uint8(_skipOf(id)), uint8(ProtectionManager.Skip.OracleDeviation), "2.50 % apart is over the limit");
    }

    function test_PrimaryStale_ReferenceFreshAndWithinTolerance_ExecutesOnReference() public {
        uint256 id = _policy();
        chron.set(int256(LOW), block.timestamp); // the Chronicle reading at 60,000 ...
        vm.warp(block.timestamp + 2 hours); // ... is now older than maxOracleAge (1 hour)
        feedUsd.setPrice(61_000e8); // the reference is fresh and 1.67 % above the last Chronicle reading

        ProtectionManager.Quote memory q = manager.quote(id);
        assertEq(uint8(q.skip), uint8(ProtectionManager.Skip.None));
        // HF with the reference price: 61,000 * 0.8 / 40,000 = 1.22
        assertApproxEqAbs(q.hf, 1.22e18, 1e12);

        vm.expectEmit(true, true, false, false, address(manager));
        emit ProtectionManager.OracleSourceUsed(id, address(feedUsd), 1, 0, 0);
        uint256 amount = _execute(id);
        assertGt(amount, 0);
    }

    function test_PrimaryFresh_ReferenceStale_ExecutesOnChronicle() public {
        uint256 id = _policy();
        feedUsd.setPrice(int256(LOW)); // the reference at 60,000 ...
        vm.warp(block.timestamp + 2 hours); // ... is now older than maxOracleAge (1 hour)
        chron.set(int256(LOW), block.timestamp); // Chronicle fresh at 60,000; the reference is not refreshed
        vm.expectEmit(true, true, false, false, address(manager));
        emit ProtectionManager.OracleSourceUsed(id, address(chronAdapter), 0, 0, 0);
        uint256 amount = _execute(id);
        assertGt(amount, 0);
    }

    function test_BothStale_RevertsStalePrice() public {
        uint256 id = _policy();
        _refresh(LOW, LOW);
        vm.warp(block.timestamp + 2 hours); // neither source refreshed
        assertEq(uint8(_skipOf(id)), uint8(ProtectionManager.Skip.StalePrice));
        uint32 ver = manager.policy(id).version;
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.NotExecutable.selector, ProtectionManager.Skip.StalePrice));
        vm.prank(keeper);
        manager.executeProtection(id, ver);
    }

    function test_BadPrimaryAnswer_StopsExecution() public {
        uint256 id = _policy();
        _refresh(LOW, LOW);
        chron.set(0, block.timestamp); // refused by the adapter: the market cannot price the position
        vm.expectRevert();
        manager.quote(id);
    }

    // ----------------------------------------------------------- timelock on the new settings

    function test_PriceSources_AreTimelockedAndValidated() public {
        address adapter = address(adapterChron);
        ChronicleFeedMock eighteen = new ChronicleFeedMock(18);
        address[] memory eighteenList = _list2(address(chronAdapter), address(eighteen));
        address[] memory dup = _list2(address(chronAdapter), address(chronAdapter));
        address[] memory zero = _list2(address(chronAdapter), address(0));
        address[] memory four = new address[](4);
        four[0] = address(chronAdapter);
        four[1] = address(feedUsd);
        four[2] = address(chronAdapter);
        four[3] = address(feedUsd);
        address[] memory valid = _list2(address(chronAdapter), address(feedUsd));
        vm.startPrank(admin);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.InvalidParams.selector, "decimals"));
        manager.queuePriceSources(adapter, eighteenList);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.InvalidParams.selector, "price sources"));
        manager.queuePriceSources(adapter, dup);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.InvalidParams.selector, "price source"));
        manager.queuePriceSources(adapter, zero);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.InvalidParams.selector, "price sources"));
        manager.queuePriceSources(adapter, four); // more than MAX_PRICE_SOURCES is refused before the list is stored
        manager.queuePriceSources(adapter, valid); // distinct, same decimals: valid
        vm.expectRevert();
        manager.executePriceSources(adapter, valid); // too early
        vm.stopPrank();
    }

    function test_PriceSources_OwnerOnly() public {
        vm.prank(bob);
        vm.expectRevert();
        manager.queuePriceSources(address(adapterChron), _list2(address(chronAdapter), address(feedUsd)));
    }

    function test_MaxDeviation_IsTimelockedAndBounded() public {
        assertEq(manager.maxDeviationBps(), 200);
        vm.startPrank(admin);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.InvalidParams.selector, "deviation"));
        manager.queueSetMaxDeviation(0);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.InvalidParams.selector, "deviation"));
        manager.queueSetMaxDeviation(1001);
        manager.queueSetMaxDeviation(300);
        vm.expectRevert();
        manager.executeSetMaxDeviation(300); // too early
        vm.stopPrank();
        assertEq(manager.maxDeviationBps(), 200, "unchanged while queued");
        vm.warp(block.timestamp + manager.ADMIN_DELAY());
        vm.prank(admin);
        manager.executeSetMaxDeviation(300);
        assertEq(manager.maxDeviationBps(), 300);
    }

    /// @notice A stale reference that disagrees by more than maxDeviationBps does not block: it is not compared. Before
    ///         this rule, a Chronicle feed that had stopped updating could stop every execution.
    function test_StaleReferenceFarAway_DoesNotBlock() public {
        uint256 id = _policy();
        feedUsd.setPrice(int256(HIGH)); // the reference at 80,000 ...
        vm.warp(block.timestamp + 2 hours); // ... is now stale
        chron.set(int256(LOW), block.timestamp); // the primary is fresh at 60,000: 33 % from the reference
        assertTrue(_skipOf(id) != ProtectionManager.Skip.OracleDeviation, "a stale reference must not cause OracleDeviation");
        uint256 amount = _execute(id);
        assertGt(amount, 0);
    }

    function test_MaxOracleAge_CapIsOneHour() public {
        assertEq(manager.MAX_ORACLE_AGE_CAP(), 1 hours);
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.InvalidParams.selector, "oracle age"));
        manager.queueSetMaxOracleAge(1 hours + 1);
    }
}
