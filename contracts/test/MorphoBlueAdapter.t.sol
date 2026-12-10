// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {BaseTest} from "./Base.t.sol";
import {ProtectionManager} from "../src/ProtectionManager.sol";
import {ILendingAdapter} from "../src/interfaces/ILendingAdapter.sol";
import {IPriceUpdatable} from "../src/interfaces/IPriceUpdatable.sol";
import {AggregatorV3Interface} from "../src/interfaces/AggregatorV3Interface.sol";
import {MorphoBlueAdapter} from "../src/adapters/MorphoBlueAdapter.sol";
import {IMorphoBlue, MarketParams} from "../src/adapters/external/IMorphoBlue.sol";
import {
    MorphoBlueMock,
    FixedRateIrm,
    SettableMorphoOracle,
    PriceOnlyMorphoOracle,
    PartialFeedsMorphoOracle,
    RefundingUpdater,
    NoReceiveCaller,
    MorphoBlueAdapterLike
} from "./helpers/MorphoBlueMock.sol";
import {MockPriceFeed} from "../src/mocks/MockPriceFeed.sol";
import {AdminOps} from "./helpers/AdminOps.sol";

contract MorphoBlueAdapterTest is BaseTest {
    uint256 internal constant PRICE_80K = 80_000 * 1e34; // 1 BTC (1e8) = 80,000 USDC (1e6) at 1e36 scale
    MorphoBlueMock internal morpho;
    SettableMorphoOracle internal oracle;
    FixedRateIrm internal irm;
    bytes32 internal mid;
    MorphoBlueAdapter internal adapter;
    address internal carol = makeAddr("carol");

    function setUp() public override {
        super.setUp();
        morpho = new MorphoBlueMock();
        oracle = new SettableMorphoOracle();
        oracle.setPrice(PRICE_80K);
        oracle.setFeeds(address(feedUsd), address(0), address(0), address(0));
        irm = new FixedRateIrm(uint256(0.1e18) / 365 days); // 10 % a year
        mid = morpho.createMarket(MarketParams(address(usdc), address(mbtc), address(oracle), address(irm), 0.8e18));
        adapter = new MorphoBlueAdapter(IMorphoBlue(address(morpho)), mid, AggregatorV3Interface(address(feedUsd)), IPriceUpdatable(address(0)));
        AdminOps.setAdapter(manager, admin, address(adapter), true);
        usdc.mint(address(this), 1_000_000 * USD);
        usdc.approve(address(morpho), type(uint256).max);
        morpho.supply(mid, 1_000_000 * USD);
    }

    function _borrow(address user, uint256 btc, uint256 debt) internal {
        mbtc.mint(user, btc);
        vm.startPrank(user);
        mbtc.approve(address(morpho), btc);
        morpho.supplyCollateral(mid, btc, user);
        morpho.borrow(mid, debt);
        vm.stopPrank();
    }

    function _policy(address user, uint256 maxPer, uint256 alloc) internal returns (uint256) {
        _fundReserve(user, usdc, alloc);
        ProtectionManager.Params memory p = _params(adapterUsd, user);
        p.adapter = address(adapter);
        p.positionId = adapter.positionIdOf(user);
        p.maxPerExecution = maxPer;
        p.dailyLimit = maxPer;
        return _create(user, p, alloc);
    }

    function test_PositionStateMatchesMorpho() public {
        _borrow(alice, 0.1e8, 4_000 * USD);
        ILendingAdapter.PositionState memory s = adapter.positionState(adapter.positionIdOf(alice));
        assertEq(s.owner, alice);
        assertEq(s.debtToken, address(usdc));
        assertEq(s.debt, morpho.borrowed(mid, alice));
        assertEq(s.debt, 4_000 * USD);
        assertEq(s.collateralValue, 8_000 * USD);
        assertEq(s.lt, 0.8e18);
        (,,, uint256 updatedAt,) = feedUsd.latestRoundData();
        assertEq(s.priceUpdatedAt, updatedAt);
        assertEq((s.collateralValue * s.lt) / s.debt, 1.6e18, "Hedgora HF = Morpho health ratio");
    }

    function test_DebtIncludesInterestNotYetAccrued() public {
        _borrow(alice, 0.1e8, 4_000 * USD);
        vm.warp(block.timestamp + 30 days);
        uint256 viewDebt = adapter.positionState(adapter.positionIdOf(alice)).debt;
        assertGt(viewDebt, 4_000 * USD);
        morpho.accrueInterest(adapter.marketParams());
        assertEq(viewDebt, morpho.borrowed(mid, alice), "same as Morpho after accrueInterest");
    }

    function test_ProtectionRepaysOnMorpho_AfterInterest() public {
        _borrow(alice, 0.1e8, 4_000 * USD);
        _borrow(bob, 0.05e8, 1_234_567_891); // second borrower: share price drifts away from 1:1e6
        uint256 id = _policy(alice, 1_000 * USD, 3_000 * USD);
        _warpFresh(45 days);
        oracle.setPrice(60_000 * 1e34); // HF ~1.2
        uint256 before = adapter.positionState(adapter.positionIdOf(alice)).debt; // with interest to this block
        uint32 ver = manager.policy(id).version;
        vm.prank(carol);
        uint256 paid = manager.executeProtection(id, ver);
        assertEq(paid, 1_000 * USD);
        // Morpho rounds shares in its own favour: the debt may fall up to ROUNDING_ALLOWANCE less (same tolerance as RepayExecutor).
        assertGe(before - morpho.borrowed(mid, alice) + executor.ROUNDING_ALLOWANCE(), paid, "debt fell by at least the repayment");
        assertGt(adapter.positionState(adapter.positionIdOf(alice)).collateralValue, 0);
    }

    function testFuzz_RepaymentAlwaysApplies(uint256 debt, uint256 otherDebt, uint256 elapsed, uint256 maxPer) public {
        debt = bound(debt, 100 * USD, 5_000 * USD);
        otherDebt = bound(otherDebt, 1, 3_000 * USD);
        elapsed = bound(elapsed, 0, 80 days); // policy expiry is 90 days
        maxPer = bound(maxPer, 2 * USD, debt);
        _borrow(alice, 0.1e8, debt);
        _borrow(bob, 0.1e8, otherDebt);
        uint256 id = _policy(alice, maxPer, debt);
        _warpFresh(elapsed + 1);
        oracle.setPrice(debt * 125e27); // collateral value 1.25 x debt -> HF about 1.0, below the 1.3 trigger
        uint256 before = adapter.positionState(adapter.positionIdOf(alice)).debt; // with interest to this block
        uint32 ver = manager.policy(id).version;
        vm.prank(carol);
        uint256 paid = manager.executeProtection(id, ver); // RepayExecutor reverts unless debt fell by >= paid
        assertGt(paid, 0);
        assertLe(paid, maxPer);
        // Morpho's share rounding: at most ROUNDING_ALLOWANCE base units less (found by fuzzing: 1 unit short of 2 paid).
        assertGe(before - morpho.borrowed(mid, alice) + executor.ROUNDING_ALLOWANCE(), paid);
    }

    function test_RejectsUnknownMarketAndBadIds() public {
        vm.expectRevert(MorphoBlueAdapter.UnknownMarket.selector);
        new MorphoBlueAdapter(IMorphoBlue(address(morpho)), keccak256("nope"), AggregatorV3Interface(address(feedUsd)), IPriceUpdatable(address(0)));
        vm.expectRevert(MorphoBlueAdapter.BadPositionId.selector);
        adapter.positionState(bytes32(type(uint256).max));
    }

    function test_PriceUpdateNeedsAnUpdater() public {
        vm.expectRevert(MorphoBlueAdapter.NoPriceUpdater.selector);
        adapter.updatePrice("x");
    }

    // ---------------------------------------------------------------- freshness on the oracle's own feeds

    /// @dev A market whose oracle uses two feeds: `fresh` (also the registered priceSource) and `other`.
    function _twoFeedMarket(address fresh, address other, uint256 price)
        internal
        returns (bytes32 id, MorphoBlueAdapter a, SettableMorphoOracle o)
    {
        o = new SettableMorphoOracle();
        o.setPrice(price);
        o.setFeeds(fresh, address(0), other, address(0));
        id = morpho.createMarket(MarketParams(address(usdc), address(mbtc), address(o), address(irm), 0.8e18));
        a = new MorphoBlueAdapter(IMorphoBlue(address(morpho)), id, AggregatorV3Interface(fresh), IPriceUpdatable(address(0)));
        AdminOps.setAdapter(manager, admin, address(a), true);
        usdc.mint(address(this), 100_000 * USD);
        morpho.supply(id, 100_000 * USD);
    }

    function test_Freshness_AStaleFeedUnderTheOracleSkipsEvenIfPriceSourceIsFresh() public {
        MockPriceFeed quoteFeed = new MockPriceFeed(8, 1e8); // e.g. USDC/USD under the oracle, updated now
        uint256 quoteUpdatedAt = block.timestamp;
        vm.warp(block.timestamp + 2 hours); // quoteFeed is now older than maxOracleAge (1 hour)
        feedUsd.setPrice(80_000e8); // the registered priceSource is fresh

        (bytes32 id, MorphoBlueAdapter a,) = _twoFeedMarket(address(feedUsd), address(quoteFeed), 60_000 * 1e34);
        // alice: 0.1 BTC at 60,000 = 6,000; borrows 4,000 -> HF 1.2, below the 1.3 trigger
        mbtc.mint(alice, 0.1e8);
        vm.startPrank(alice);
        mbtc.approve(address(morpho), 0.1e8);
        morpho.supplyCollateral(id, 0.1e8, alice);
        morpho.borrow(id, 4_000 * USD);
        vm.stopPrank();
        _fundReserve(alice, usdc, 1_000 * USD);
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        p.adapter = address(a);
        p.positionId = a.positionIdOf(alice);
        uint256 pid = _create(alice, p, 1_000 * USD);

        ILendingAdapter.PositionState memory s = a.positionState(a.positionIdOf(alice));
        assertEq(s.priceUpdatedAt, quoteUpdatedAt, "the oldest feed under the oracle decides");
        assertEq(uint8(manager.quote(pid).skip), uint8(ProtectionManager.Skip.StalePrice));
        uint32 ver = manager.policy(pid).version;
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.NotExecutable.selector, ProtectionManager.Skip.StalePrice));
        manager.executeProtection(pid, ver);

        quoteFeed.setPrice(1e8); // both feeds fresh again
        assertEq(uint8(manager.quote(pid).skip), uint8(ProtectionManager.Skip.None));
    }

    function test_Freshness_OldestOfFourFeeds() public {
        MockPriceFeed f2 = new MockPriceFeed(8, 1e8);
        vm.warp(block.timestamp + 10);
        MockPriceFeed f3 = new MockPriceFeed(8, 1e8);
        MockPriceFeed f4 = new MockPriceFeed(8, 1e8);
        vm.warp(block.timestamp + 10);
        feedUsd.setPrice(80_000e8);
        SettableMorphoOracle o = new SettableMorphoOracle();
        o.setPrice(PRICE_80K);
        o.setFeeds(address(feedUsd), address(f2), address(f3), address(f4));
        bytes32 id = morpho.createMarket(MarketParams(address(usdc), address(mbtc), address(o), address(irm), 0.8e18));
        MorphoBlueAdapter a =
            new MorphoBlueAdapter(IMorphoBlue(address(morpho)), id, AggregatorV3Interface(address(f3)), IPriceUpdatable(address(0)));
        address[] memory feeds = a.oracleFeeds();
        assertEq(feeds.length, 4);
        (,,, uint256 t2,) = f2.latestRoundData();
        assertEq(a.positionState(a.positionIdOf(alice)).priceUpdatedAt, t2);
    }

    function test_OracleFeeds_ListsOnlyTheFeedsInUse() public view {
        address[] memory feeds = adapter.oracleFeeds();
        assertEq(feeds.length, 1);
        assertEq(feeds[0], address(feedUsd));
        assertEq(adapter.feed0(), address(feedUsd));
        assertEq(adapter.feed2(), address(0));
    }

    function test_Rejects_PriceSourceThatIsNotAnOracleFeed() public {
        vm.expectRevert(abi.encodeWithSelector(MorphoBlueAdapter.PriceSourceNotInOracle.selector, address(feedEur)));
        new MorphoBlueAdapter(IMorphoBlue(address(morpho)), mid, AggregatorV3Interface(address(feedEur)), IPriceUpdatable(address(0)));
        vm.expectRevert(abi.encodeWithSelector(MorphoBlueAdapter.PriceSourceNotInOracle.selector, address(0)));
        new MorphoBlueAdapter(IMorphoBlue(address(morpho)), mid, AggregatorV3Interface(address(0)), IPriceUpdatable(address(0)));
    }

    function test_Rejects_OracleThatDoesNotExposeItsFeeds() public {
        PriceOnlyMorphoOracle o = new PriceOnlyMorphoOracle();
        bytes32 id = morpho.createMarket(MarketParams(address(usdc), address(mbtc), address(o), address(irm), 0.8e18));
        vm.expectRevert(abi.encodeWithSelector(MorphoBlueAdapter.OracleFeedsUnknown.selector, address(o)));
        new MorphoBlueAdapter(IMorphoBlue(address(morpho)), id, AggregatorV3Interface(address(feedUsd)), IPriceUpdatable(address(0)));
    }

    function test_Rejects_OracleWithNoFeedSet() public {
        SettableMorphoOracle o = new SettableMorphoOracle();
        o.setPrice(PRICE_80K);
        bytes32 id = morpho.createMarket(MarketParams(address(usdc), address(mbtc), address(o), address(irm), 0.8e18));
        vm.expectRevert(abi.encodeWithSelector(MorphoBlueAdapter.OracleFeedsUnknown.selector, address(o)));
        new MorphoBlueAdapter(IMorphoBlue(address(morpho)), id, AggregatorV3Interface(address(feedUsd)), IPriceUpdatable(address(0)));
    }

    /// An oracle that answers some feed getters but not all is refused, whichever getter is missing.
    function test_Rejects_OracleMissingAnyOneGetter() public {
        for (uint8 k = 1; k < 4; ++k) {
            PartialFeedsMorphoOracle o = new PartialFeedsMorphoOracle(k, address(feedUsd));
            bytes32 id = morpho.createMarket(MarketParams(address(usdc), address(mbtc), address(o), address(irm), 0.8e18));
            vm.expectRevert(abi.encodeWithSelector(MorphoBlueAdapter.OracleFeedsUnknown.selector, address(o)));
            new MorphoBlueAdapter(IMorphoBlue(address(morpho)), id, AggregatorV3Interface(address(feedUsd)), IPriceUpdatable(address(0)));
        }
        // all four getters: accepted
        PartialFeedsMorphoOracle ok4 = new PartialFeedsMorphoOracle(4, address(feedUsd));
        bytes32 id4 = morpho.createMarket(MarketParams(address(usdc), address(mbtc), address(ok4), address(irm), 0.8e18));
        new MorphoBlueAdapter(IMorphoBlue(address(morpho)), id4, AggregatorV3Interface(address(feedUsd)), IPriceUpdatable(address(0)));
    }

    function test_PositionIdAboveAnAddressIsRefused() public {
        vm.expectRevert(MorphoBlueAdapter.BadPositionId.selector);
        adapter.positionState(bytes32(uint256(1) << 160));
    }

    /// The unused update fee goes back to the caller; a caller that cannot take it back makes the update revert.
    function test_UpdateFeeRefund() public {
        RefundingUpdater up = new RefundingUpdater();
        MorphoBlueAdapter a =
            new MorphoBlueAdapter(IMorphoBlue(address(morpho)), mid, AggregatorV3Interface(address(feedUsd)), IPriceUpdatable(address(up)));
        address payer = makeAddr("payer");
        vm.deal(payer, 1 ether);
        vm.prank(payer);
        a.updatePrice{value: 0.1 ether}("u");
        assertEq(payer.balance, 1 ether, "whole fee refunded");

        NoReceiveCaller c = new NoReceiveCaller();
        vm.deal(address(this), 1 ether);
        vm.expectRevert(MorphoBlueAdapter.RefundFailed.selector);
        c.call{value: 0.1 ether}(MorphoBlueAdapterLike(address(a)));
    }
}
