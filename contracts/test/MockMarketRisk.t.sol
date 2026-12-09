// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {BaseTest} from "./Base.t.sol";
import {ProtectionManager} from "../src/ProtectionManager.sol";
import {MockERC20} from "../src/mocks/MockERC20.sol";
import {MockPriceFeed} from "../src/mocks/MockPriceFeed.sol";
import {MockLendingMarket} from "../src/mocks/MockLendingMarket.sol";
import {MockLendingAdapter} from "../src/mocks/MockLendingAdapter.sol";

/// @dev Interest and liquidation on the testnet mock market, and the comparison the product is about:
///      two identical positions, a price drop below HF 1, the protected one is repaid by Hedgora and cannot be
///      liquidated, the unprotected one is liquidated.
contract MockMarketRiskTest is BaseTest {
    uint256 internal constant BTC = 1e8; // 1 cirBTC in base units
    uint256 internal constant RATE_10_APR = uint256(0.1e18) / 365 days; // 3,170,979,198 per second
    address internal liquidator = makeAddr("liquidator");

    // Position used throughout: 0.01 cirBTC at 80,000 = 800 USDC of collateral, 500 USDC borrowed, LT 0.8 -> HF 1.28.
    uint256 internal constant COLL = BTC / 100;
    uint256 internal constant DEBT = 500 * USD;

    function _index(uint256 rate, uint256 secs) internal pure returns (uint256) {
        return WAD + (WAD * rate * secs) / WAD;
    }

    function _ceilDiv(uint256 a, uint256 b) internal pure returns (uint256) {
        return a == 0 ? 0 : (a - 1) / b + 1;
    }

    function _setUsdPrice(int256 p) internal {
        feedUsd.setPrice(p);
    }

    function _liquidate(MockLendingMarket market, MockERC20 token, address user, uint256 amount)
        internal
        returns (uint256 seized)
    {
        token.mint(liquidator, amount);
        vm.startPrank(liquidator);
        token.approve(address(market), amount);
        seized = market.liquidate(user, amount);
        vm.stopPrank();
    }

    // ================================================================ interest

    function test_Interest_AccruesLinearlyAndIsReadToTheCurrentBlock() public {
        marketUsd.setBorrowRate(RATE_10_APR);
        _openPosition(alice, marketUsd, COLL, DEBT);
        assertEq(marketUsd.debtOf(alice), DEBT);

        vm.warp(block.timestamp + 30 days);
        uint256 idx = _index(RATE_10_APR, 30 days);
        assertEq(marketUsd.currentBorrowIndex(), idx);
        uint256 expected = _ceilDiv(DEBT * idx, WAD);
        assertEq(marketUsd.debtOf(alice), expected);
        // 500 USDC at 10 % a year for 30 days = 504.109590 USDC (rounded up)
        assertEq(expected, 504_109_590);
        // reading does not change state; accrue() stores the same value
        marketUsd.accrue();
        assertEq(marketUsd.borrowIndex(), idx);
        assertEq(marketUsd.debtOf(alice), expected);
    }

    function test_Interest_RateChangeAccruesTheOldRateFirst() public {
        marketUsd.setBorrowRate(RATE_10_APR);
        _openPosition(alice, marketUsd, COLL, DEBT);
        vm.warp(block.timestamp + 10 days);
        marketUsd.setBorrowRate(RATE_10_APR * 2);
        uint256 idx1 = _index(RATE_10_APR, 10 days);
        assertEq(marketUsd.borrowIndex(), idx1);
        vm.warp(block.timestamp + 5 days);
        uint256 idx2 = idx1 + (idx1 * RATE_10_APR * 2 * 5 days) / WAD;
        assertEq(marketUsd.debtOf(alice), _ceilDiv(DEBT * idx2, WAD));
    }

    function test_Interest_RepayAfterInterestLowersDebtByExactlyTheAmount() public {
        marketUsd.setBorrowRate(RATE_10_APR);
        _openPosition(alice, marketUsd, COLL, DEBT);
        vm.warp(block.timestamp + 30 days);
        uint256 before = marketUsd.debtOf(alice);
        usdc.mint(bob, 100 * USD);
        vm.startPrank(bob);
        usdc.approve(address(marketUsd), 100 * USD);
        marketUsd.repay(alice, 100 * USD);
        vm.stopPrank();
        assertEq(marketUsd.debtOf(alice), before - 100 * USD);
        // repaying the whole accrued debt clears it
        uint256 rest = marketUsd.debtOf(alice);
        usdc.mint(bob, rest);
        vm.startPrank(bob);
        usdc.approve(address(marketUsd), rest);
        marketUsd.repay(alice, rest);
        vm.stopPrank();
        assertEq(marketUsd.debtOf(alice), 0);
    }

    function test_Interest_RepayAboveAccruedDebtReverts() public {
        marketUsd.setBorrowRate(RATE_10_APR);
        _openPosition(alice, marketUsd, COLL, DEBT);
        vm.warp(block.timestamp + 1 days);
        uint256 d = marketUsd.debtOf(alice);
        usdc.mint(bob, d + 1);
        vm.startPrank(bob);
        usdc.approve(address(marketUsd), d + 1);
        vm.expectRevert(MockLendingMarket.RepayTooLarge.selector);
        marketUsd.repay(alice, d + 1);
        vm.stopPrank();
    }

    function test_Interest_BorrowAddsToAccruedDebt() public {
        marketUsd.setBorrowRate(RATE_10_APR);
        _openPosition(alice, marketUsd, COLL, DEBT);
        vm.warp(block.timestamp + 30 days);
        uint256 accrued = marketUsd.debtOf(alice);
        vm.prank(alice);
        marketUsd.borrow(10 * USD);
        assertEq(marketUsd.debtOf(alice), accrued + 10 * USD);
    }

    function test_Interest_TotalDebtTracksTheBorrowers() public {
        marketUsd.setBorrowRate(RATE_10_APR);
        _openPosition(alice, marketUsd, COLL, DEBT);
        _openPosition(bob, marketUsd, COLL, 300 * USD);
        vm.warp(block.timestamp + 90 days);
        uint256 sum = marketUsd.debtOf(alice) + marketUsd.debtOf(bob);
        assertApproxEqAbs(marketUsd.totalDebt(), sum, 2);
    }

    function test_Interest_RateIsCappedAndOwnerOnly() public {
        uint256 cap = marketUsd.MAX_BORROW_RATE_PER_SECOND();
        vm.expectRevert(MockLendingMarket.RateTooHigh.selector);
        marketUsd.setBorrowRate(cap + 1);
        marketUsd.setBorrowRate(cap);
        assertEq(marketUsd.borrowRatePerSecond(), cap);

        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        marketUsd.setBorrowRate(1);
    }

    function test_Interest_CanMakeAPositionUnhealthyWithoutAPriceMove() public {
        marketUsd.setBorrowRate(marketUsd.MAX_BORROW_RATE_PER_SECOND());
        // HF 1.0 + a little: 0.01 cirBTC at 80,000 x 0.8 = 640; borrow 630
        _openPosition(alice, marketUsd, COLL, 630 * USD);
        assertGe(marketUsd.healthFactor(alice), WAD);
        vm.warp(block.timestamp + 30 days);
        _setUsdPrice(80_000e8); // same price, fresh timestamp
        assertLt(marketUsd.healthFactor(alice), WAD);
        (,, uint256 maxRepay) = marketUsd.previewLiquidation(alice, 1);
        assertGt(maxRepay, 0);
    }

    // ================================================================ liquidation

    function test_Liquidate_RevertsWhileHealthy() public {
        _openPosition(bob, marketUsd, COLL, DEBT);
        uint256 hf = marketUsd.healthFactor(bob); // 1.28
        usdc.mint(liquidator, 1 * USD);
        vm.startPrank(liquidator);
        usdc.approve(address(marketUsd), 1 * USD);
        vm.expectRevert(abi.encodeWithSelector(MockLendingMarket.NotLiquidatable.selector, hf));
        marketUsd.liquidate(bob, 1 * USD);
        vm.stopPrank();
    }

    function test_Liquidate_RevertsAtExactlyHfOne() public {
        _openPosition(bob, marketUsd, COLL, DEBT);
        _setUsdPrice(62_500e8); // 625 x 0.8 = 500 = debt
        assertEq(marketUsd.healthFactor(bob), WAD);
        usdc.mint(liquidator, 1 * USD);
        vm.startPrank(liquidator);
        usdc.approve(address(marketUsd), 1 * USD);
        vm.expectRevert(abi.encodeWithSelector(MockLendingMarket.NotLiquidatable.selector, WAD));
        marketUsd.liquidate(bob, 1 * USD);
        vm.stopPrank();
    }

    function test_Liquidate_PaysTheBonusAndRespectsTheCloseFactor() public {
        _openPosition(bob, marketUsd, COLL, DEBT);
        _setUsdPrice(60_000e8); // 600 x 0.8 / 500 = 0.96
        uint256 hf = marketUsd.healthFactor(bob);
        assertEq(hf, 0.96e18);

        // close factor 50 %: at most 250 USDC in one call
        usdc.mint(liquidator, 251 * USD);
        vm.startPrank(liquidator);
        usdc.approve(address(marketUsd), 251 * USD);
        vm.expectRevert(MockLendingMarket.RepayTooLarge.selector);
        marketUsd.liquidate(bob, 250 * USD + 1);

        vm.expectEmit(address(marketUsd));
        emit MockLendingMarket.Liquidated(bob, liquidator, 250 * USD, 437_500, hf);
        uint256 seized = marketUsd.liquidate(bob, 250 * USD);
        vm.stopPrank();

        // 250 x 1.05 = 262.5 USDC of collateral at 60,000 = 0.004375 cirBTC
        assertEq(seized, 437_500);
        assertEq(mbtc.balanceOf(liquidator), 437_500);
        assertEq(marketUsd.collateralOf(bob), COLL - 437_500);
        assertEq(marketUsd.debtOf(bob), 250 * USD);
    }

    function test_Liquidate_NeverSeizesMoreThanTheCollateral() public {
        _openPosition(bob, marketUsd, COLL, DEBT);
        _setUsdPrice(10_000e8); // collateral worth 100, debt 500: bad debt
        uint256 seized = _liquidate(marketUsd, usdc, bob, 250 * USD);
        assertEq(seized, COLL);
        assertEq(marketUsd.collateralOf(bob), 0);
        assertEq(mbtc.balanceOf(liquidator), COLL);
        assertEq(marketUsd.debtOf(bob), 250 * USD);
    }

    function test_Liquidate_ZeroAmountReverts() public {
        _openPosition(bob, marketUsd, COLL, DEBT);
        _setUsdPrice(60_000e8);
        vm.prank(liquidator);
        vm.expectRevert(MockLendingMarket.ZeroAmount.selector);
        marketUsd.liquidate(bob, 0);
    }

    function test_Liquidate_UsesDebtWithInterest() public {
        marketUsd.setBorrowRate(RATE_10_APR);
        _openPosition(bob, marketUsd, COLL, DEBT);
        vm.warp(block.timestamp + 30 days);
        _setUsdPrice(60_000e8);
        uint256 d = marketUsd.debtOf(bob);
        (, uint256 hf, uint256 maxRepay) = marketUsd.previewLiquidation(bob, 1);
        assertEq(hf, (600 * USD * 0.8e18) / d);
        assertEq(maxRepay, _ceilDiv(d * 0.5e18, WAD));
        _liquidate(marketUsd, usdc, bob, maxRepay);
        assertEq(marketUsd.debtOf(bob), d - maxRepay);
    }

    // ================================================================ protected vs unprotected

    function _protectedVsUnprotected(
        MockLendingMarket market,
        MockLendingAdapter adapter,
        MockERC20 token,
        MockPriceFeed feed,
        int256 openPrice,
        int256 dropPrice
    ) internal {
        market.setBorrowRate(RATE_10_APR);
        feed.setPrice(openPrice);
        // identical positions: alice protected, bob not
        _openPosition(alice, market, COLL, DEBT);
        _openPosition(bob, market, COLL, DEBT);
        _fundReserve(alice, token, 400 * USD);
        ProtectionManager.Params memory p = _params(adapter, alice);
        p.trigger = 1.2e18;
        p.target = 1.5e18;
        p.maxPerExecution = 400 * USD;
        p.dailyLimit = 400 * USD;
        uint256 id = _create(alice, p, 400 * USD);

        vm.warp(block.timestamp + 7 days);
        feed.setPrice(dropPrice);
        assertLt(market.healthFactor(alice), WAD);
        assertEq(market.healthFactor(alice), market.healthFactor(bob));

        // Hedgora repays alice back to the target
        uint256 repaid = _execute(id);
        assertGt(repaid, 0);
        uint256 hfAlice = market.healthFactor(alice);
        assertGe(hfAlice, p.target);

        // alice cannot be liquidated, bob can
        token.mint(liquidator, 1_000 * USD);
        vm.startPrank(liquidator);
        token.approve(address(market), type(uint256).max);
        vm.expectRevert(abi.encodeWithSelector(MockLendingMarket.NotLiquidatable.selector, hfAlice));
        market.liquidate(alice, 1 * USD);

        (,, uint256 maxRepay) = market.previewLiquidation(bob, 1);
        uint256 seized = market.liquidate(bob, maxRepay);
        vm.stopPrank();
        assertGt(seized, 0);
        assertEq(market.collateralOf(alice), COLL);
        assertEq(market.collateralOf(bob), COLL - seized);
    }

    function test_ProtectedSurvives_UnprotectedIsLiquidated_USDC() public {
        _protectedVsUnprotected(marketUsd, adapterUsd, usdc, feedUsd, 80_000e8, 60_000e8);
    }

    function test_ProtectedSurvives_UnprotectedIsLiquidated_EURC() public {
        _protectedVsUnprotected(marketEur, adapterEur, eurc, feedEur, 74_000e8, 55_000e8);
    }

    function test_Protection_RepayCheckHoldsWithInterestRunning() public {
        marketUsd.setBorrowRate(marketUsd.MAX_BORROW_RATE_PER_SECOND());
        _openPosition(alice, marketUsd, COLL, DEBT);
        _fundReserve(alice, usdc, 100 * USD);
        uint256 id = _create(alice, _params(adapterUsd, alice), 100 * USD);
        vm.warp(block.timestamp + 13 days + 7);
        _setUsdPrice(70_000e8);
        ProtectionManager.Quote memory q = manager.quote(id);
        assertEq(uint8(q.skip), uint8(ProtectionManager.Skip.None));
        assertEq(q.debt, marketUsd.debtOf(alice));
        uint256 repaid = _execute(id);
        assertEq(marketUsd.debtOf(alice), q.debt - repaid);
    }

    // ================================================================ fuzz

    function testFuzz_Liquidation_ConservesCollateral(uint256 price, uint256 amount, uint256 rate, uint256 secs)
        public
    {
        price = bound(price, 1e8, 79_999e8);
        rate = bound(rate, 0, marketUsd.MAX_BORROW_RATE_PER_SECOND());
        secs = bound(secs, 0, 365 days);
        marketUsd.setBorrowRate(rate);
        _openPosition(bob, marketUsd, COLL, DEBT);
        vm.warp(block.timestamp + secs);
        _setUsdPrice(int256(price));

        uint256 debt = marketUsd.debtOf(bob);
        (, uint256 hf, uint256 maxRepay) = marketUsd.previewLiquidation(bob, 1);
        if (hf >= WAD) {
            assertEq(maxRepay, 0);
            return;
        }
        amount = bound(amount, 1, maxRepay);
        uint256 held = marketUsd.collateralOf(bob);
        uint256 marketBal = mbtc.balanceOf(address(marketUsd));
        (uint256 preview,,) = marketUsd.previewLiquidation(bob, amount);

        uint256 seized = _liquidate(marketUsd, usdc, bob, amount);

        assertEq(seized, preview);
        assertLe(seized, held);
        assertEq(marketUsd.collateralOf(bob) + seized, held);
        assertEq(mbtc.balanceOf(liquidator), seized);
        assertEq(mbtc.balanceOf(address(marketUsd)), marketBal - seized);
        assertEq(marketUsd.debtOf(bob), debt - amount);
        // the bonus is paid in full unless the collateral runs out
        uint256 full = (amount * 1.05e18 / WAD) * 1e16 / (price * 1e6);
        assertEq(seized, full < held ? full : held);
    }

    function testFuzz_Interest_RepayIsExact(uint256 rate, uint256 secs, uint256 amount) public {
        rate = bound(rate, 0, marketUsd.MAX_BORROW_RATE_PER_SECOND());
        secs = bound(secs, 0, 3 * 365 days);
        marketUsd.setBorrowRate(rate);
        _openPosition(alice, marketUsd, COLL, DEBT);
        vm.warp(block.timestamp + secs);
        uint256 d = marketUsd.debtOf(alice);
        assertGe(d, DEBT);
        amount = bound(amount, 1, d);
        usdc.mint(bob, amount);
        vm.startPrank(bob);
        usdc.approve(address(marketUsd), amount);
        marketUsd.repay(alice, amount);
        vm.stopPrank();
        assertEq(marketUsd.debtOf(alice), d - amount);
    }
}
