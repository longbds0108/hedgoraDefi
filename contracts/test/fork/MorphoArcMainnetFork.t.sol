// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ForkBase} from "./ForkBase.sol";
import {AggregatorV3Interface} from "../../src/interfaces/AggregatorV3Interface.sol";
import {IPriceUpdatable} from "../../src/interfaces/IPriceUpdatable.sol";
import {MorphoBlueAdapter} from "../../src/adapters/MorphoBlueAdapter.sol";
import {ILendingAdapter} from "../../src/interfaces/ILendingAdapter.sol";
import {MockERC20} from "../../src/mocks/MockERC20.sol";
import {IMorphoBlue, IMorphoChainlinkOracleV2, MarketParams} from "../../src/adapters/external/IMorphoBlue.sol";
import {AdminOps} from "../helpers/AdminOps.sol";

interface IMorphoWrite {
    function supplyCollateral(MarketParams memory marketParams, uint256 assets, address onBehalf, bytes memory data) external;
    function borrow(MarketParams memory marketParams, uint256 assets, uint256 shares, address onBehalf, address receiver)
        external
        returns (uint256, uint256);
}

/// @dev Morpho Blue on Arc Mainnet, market cirBTC (collateral) / USDC (loan), LLTV 86%. Everything below is the live
///      Morpho contract and the live market. Two things are simulated: a borrower's funds (deal) and a lower BTC price
///      (the Chainlink BTC/USD feed under the market's oracle is mocked). No transaction is sent to any network.
///      Run: FORK_TESTS=true forge test --match-path 'test/fork/MorphoArcMainnetFork.t.sol'
contract MorphoArcMainnetForkTest is ForkBase {
    address internal constant MORPHO = 0x34CD04070dD72b14E241112F6d83812Df5Af7fCD;
    bytes32 internal constant MARKET_ID = 0xc2db905f174e5defcce01d321b09f15f78856a36a21b90cc7e1abbc29225815d;
    address internal constant USDC = 0x3600000000000000000000000000000000000000;
    address internal constant CIRBTC = 0x171A4217b86A807A64eB94757Db6849fb4bDbAA0;
    address internal constant BTC_USD_FEED = 0x7777547914e03BCbB04Ae034942765a0dbb26aE3;

    MorphoBlueAdapter internal adapter;
    address internal alice = makeAddr("alice");
    address internal carol = makeAddr("carol");

    function setUp() public {
        if (!_fork("ARC_MAINNET_RPC_URL", "https://rpc.mainnet.arc.io")) return;
        // Arc's USDC at 0x3600… moves value through a native precompile (0x1800…) that forge cannot execute, so every
        // USDC transfer reverts on this fork. The test swaps in a standard 6-decimal ERC-20 at that address. Morpho,
        // the adapter and Hedgora run unchanged on top of it.
        vm.etch(USDC, address(new MockERC20("USD Coin", "USDC", 6)).code);
        // Morpho's real USDC liquidity lived in the native balance, which the swap cannot carry over. Give Morpho the
        // same order of magnitude of USDC (the market holds about 194m supplied, 70m borrowed) so it can lend.
        deal(USDC, MORPHO, 150_000_000e6);
        _deployHedgora(USDC, 1 days);
        adapter = new MorphoBlueAdapter(
            IMorphoBlue(MORPHO), MARKET_ID, AggregatorV3Interface(BTC_USD_FEED), IPriceUpdatable(address(0))
        );
        AdminOps.setAdapter(manager, admin, address(adapter), true);

        deal(CIRBTC, alice, 1e8);
        vm.startPrank(alice);
        IERC20(CIRBTC).approve(MORPHO, type(uint256).max);
        IMorphoWrite(MORPHO).supplyCollateral(adapter.marketParams(), 1e8, alice, "");
        IMorphoWrite(MORPHO).borrow(adapter.marketParams(), 20_000e6, 0, alice, alice);
        vm.stopPrank();
    }

    function test_MarketIsTheLiveOne() public view {
        MarketParams memory p = adapter.marketParams();
        assertEq(p.loanToken, USDC);
        assertEq(p.collateralToken, CIRBTC);
        assertEq(p.lltv, 0.86e18);
        assertEq(p.oracle, 0x2AA87fF48933Ce6aBA240BEE916Fc2e6Ec1e51Ab);
        assertEq(p.irm, 0xF02615d094Fc02fC031C35fe705e175aA4653f20);
        (, int256 a0,,,) = adapter.priceSource().latestRoundData();
        (, int256 a1,,,) = AggregatorV3Interface(BTC_USD_FEED).latestRoundData();
        assertEq(a0, a1);
    }

    function test_StateMatchesTheRealMorpho() public view {
        (uint256 supplyShares, uint128 borrowShares, uint128 collateral) = IMorphoBlue(MORPHO).position(MARKET_ID, alice);
        assertEq(supplyShares, 0);
        assertEq(collateral, 1e8);
        (,, uint128 totalBorrowAssets, uint128 totalBorrowShares,,) = IMorphoBlue(MORPHO).market(MARKET_ID);
        // Morpho rounds borrowed assets up (VIRTUAL_SHARES / VIRTUAL_ASSETS as in MorphoBalancesLib)
        uint256 owed = (uint256(borrowShares) * (uint256(totalBorrowAssets) + 1) + (uint256(totalBorrowShares) + 1e6 - 1))
            / (uint256(totalBorrowShares) + 1e6);
        MorphoBlueAdapter.PositionState memory s = adapter.positionState(adapter.positionIdOf(alice));
        assertApproxEqRel(s.debt, owed, 1e12);
        assertGe(s.debt, 20_000e6);
        assertEq(s.lt, 0.86e18);
        assertEq(s.owner, alice);
        assertEq(s.debtToken, USDC);
    }

    function test_HedgoraRepaysOnTheRealMorpho() public {
        deal(USDC, alice, 10_000e6);
        vm.startPrank(alice);
        IERC20(USDC).approve(address(vault), 10_000e6);
        vault.deposit(USDC, 10_000e6);
        uint256 id = manager.createPolicy(_params(address(adapter), alice, 5_000e6), 10_000e6);
        vm.stopPrank();

        // Lower the BTC price so the Morpho health factor (as Hedgora computes it) lands near 1.2.
        MorphoBlueAdapter.PositionState memory s0 = adapter.positionState(adapter.positionIdOf(alice));
        uint256 hf0 = (s0.collateralValue * s0.lt) / s0.debt;
        (, int256 p0,, uint256 updatedAt,) = AggregatorV3Interface(BTC_USD_FEED).latestRoundData();
        int256 pLow = int256((uint256(p0) * 1.2e18) / hf0);
        vm.mockCall(
            BTC_USD_FEED,
            abi.encodeWithSelector(AggregatorV3Interface.latestRoundData.selector),
            abi.encode(uint80(1), pLow, block.timestamp, updatedAt, uint80(1))
        );
        vm.mockCall(BTC_USD_FEED, abi.encodeWithSelector(bytes4(keccak256("latestAnswer()"))), abi.encode(pLow));
        MorphoBlueAdapter.PositionState memory s1 = adapter.positionState(adapter.positionIdOf(alice));
        uint256 hfLow = (s1.collateralValue * s1.lt) / s1.debt;
        assertLt(hfLow, 1.3e18);

        // No authorisation is needed on Morpho: anyone may repay for a position.
        uint256 debtBefore = s1.debt;
        uint32 ver = manager.policy(id).version;
        vm.prank(carol);
        uint256 paid = manager.executeProtection(id, ver);
        assertGt(paid, 0);
        MorphoBlueAdapter.PositionState memory s2 = adapter.positionState(adapter.positionIdOf(alice));
        assertLt(s2.debt, debtBefore, "debt fell on Morpho");
        assertGt((s2.collateralValue * s2.lt) / s2.debt, hfLow, "HF improved");
        assertGt(IERC20(USDC).balanceOf(carol), 0, "executor tip in real USDC");
    }

    /// @dev The adapter reads the feeds from the live oracle (MorphoChainlinkOracleV2 getters) and checks freshness on
    ///      exactly those: on this market a single feed, BASE_FEED_1 = the BTC/USD feed (read 2026-12-09).
    function test_FreshnessIsReadFromTheLiveOraclesFeed() public view {
        address[] memory feeds = adapter.oracleFeeds();
        assertEq(feeds.length, 1);
        assertEq(feeds[0], BTC_USD_FEED);
        assertEq(IMorphoChainlinkOracleV2(adapter.oracle()).BASE_FEED_1(), BTC_USD_FEED);
        assertEq(IMorphoChainlinkOracleV2(adapter.oracle()).QUOTE_FEED_1(), address(0));
        (,,, uint256 updatedAt,) = AggregatorV3Interface(BTC_USD_FEED).latestRoundData();
        assertEq(adapter.positionState(adapter.positionIdOf(alice)).priceUpdatedAt, updatedAt);
    }

    function test_RefusesAPriceSourceOutsideTheLiveOracle() public {
        address other = address(new MockERC20("Not a feed", "X", 8));
        vm.expectRevert(abi.encodeWithSelector(MorphoBlueAdapter.PriceSourceNotInOracle.selector, other));
        new MorphoBlueAdapter(IMorphoBlue(MORPHO), MARKET_ID, AggregatorV3Interface(other), IPriceUpdatable(address(0)));
    }

    /// @dev Whole-debt repayment through the real RepayExecutor, after 30 days of the live IRM's interest.
    ///      Before v5 this underflowed on the real Morpho (see test/MorphoRepayAll.t.sol for the mock version).
    function test_RepayAllAfterInterest_ThroughExecutor() public {
        vm.warp(block.timestamp + 30 days);
        bytes32 pid = adapter.positionIdOf(alice);
        uint256 debt = adapter.positionState(pid).debt;
        assertGt(debt, 20_000e6, "interest accrued on the live IRM");

        deal(USDC, address(executor), debt);
        uint256 execBefore = IERC20(USDC).balanceOf(address(executor));
        vm.prank(address(manager));
        uint256 debtAfter = executor.repay(ILendingAdapter(address(adapter)), pid, USDC, debt);

        assertEq(debtAfter, 0, "debt is zero");
        (, uint128 borrowShares,) = IMorphoBlue(MORPHO).position(MARKET_ID, alice);
        assertEq(borrowShares, 0, "no borrow shares left");
        assertEq(execBefore - IERC20(USDC).balanceOf(address(executor)), debt, "exactly the debt left the executor");
        assertEq(IERC20(USDC).balanceOf(address(adapter)), 0, "the adapter keeps nothing");
    }

    /// @dev One unit below the debt, after interest: a partial repayment by assets, debt stays positive.
    function test_RepayOneUnitBelowDebtAfterInterest_OnTheRealMorpho() public {
        vm.warp(block.timestamp + 30 days);
        bytes32 pid = adapter.positionIdOf(alice);
        uint256 debt = adapter.positionState(pid).debt;
        deal(USDC, carol, debt);
        vm.startPrank(carol);
        IERC20(USDC).approve(address(adapter), debt - 1);
        adapter.repay(pid, debt - 1);
        vm.stopPrank();
        uint256 left = adapter.positionState(pid).debt;
        assertGt(left, 0, "debt remains");
        assertLe(left, 2, "about one unit left");
    }

    /// @dev One unit above the debt is refused on the real Morpho, before any token moves.
    function test_RepayOneUnitAboveDebtIsRefused_OnTheRealMorpho() public {
        vm.warp(block.timestamp + 30 days);
        bytes32 pid = adapter.positionIdOf(alice);
        uint256 debt = adapter.positionState(pid).debt;
        deal(USDC, carol, debt + 1);
        vm.startPrank(carol);
        IERC20(USDC).approve(address(adapter), debt + 1);
        vm.expectRevert(abi.encodeWithSelector(MorphoBlueAdapter.RepayAboveDebt.selector, debt + 1, debt));
        adapter.repay(pid, debt + 1);
        vm.stopPrank();
        assertEq(IERC20(USDC).balanceOf(carol), debt + 1, "nothing moved");
    }
}
