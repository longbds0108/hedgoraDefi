// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {BaseTest} from "./Base.t.sol";
import {ProtectionManager} from "../src/ProtectionManager.sol";
import {ILendingAdapter} from "../src/interfaces/ILendingAdapter.sol";
import {IPriceUpdatable} from "../src/interfaces/IPriceUpdatable.sol";
import {AggregatorV3Interface} from "../src/interfaces/AggregatorV3Interface.sol";
import {MorphoBlueAdapter} from "../src/adapters/MorphoBlueAdapter.sol";
import {IMorphoBlue, MarketParams} from "../src/adapters/external/IMorphoBlue.sol";
import {MorphoBlueMock, FixedRateIrm, SettableMorphoOracle} from "./helpers/MorphoBlueMock.sol";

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
        irm = new FixedRateIrm(uint256(0.1e18) / 365 days); // 10 % a year
        mid = morpho.createMarket(MarketParams(address(usdc), address(mbtc), address(oracle), address(irm), 0.8e18));
        adapter = new MorphoBlueAdapter(IMorphoBlue(address(morpho)), mid, AggregatorV3Interface(address(feedUsd)), IPriceUpdatable(address(0)));
        vm.prank(admin);
        manager.setAdapter(address(adapter), true);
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
        vm.prank(carol);
        uint256 paid = manager.executeProtection(id);
        assertEq(paid, 1_000 * USD);
        // Morpho rounds shares in its own favour: the debt may fall up to ROUNDING_ALLOWANCE less (same tolerance as RepayExecutor).
        assertGe(before - morpho.borrowed(mid, alice) + executor.ROUNDING_ALLOWANCE(), paid, "debt fell by at least the repayment");
        assertGt(adapter.positionState(adapter.positionIdOf(alice)).collateralValue, 0);
    }

    function testFuzz_RepaymentAlwaysApplies(uint256 debt, uint256 otherDebt, uint256 elapsed, uint256 maxPer) public {
        debt = bound(debt, 100 * USD, 5_000 * USD);
        otherDebt = bound(otherDebt, 1, 3_000 * USD);
        elapsed = bound(elapsed, 0, 80 days); // policy expiry is 90 days
        maxPer = bound(maxPer, 1, debt);
        _borrow(alice, 0.1e8, debt);
        _borrow(bob, 0.1e8, otherDebt);
        uint256 id = _policy(alice, maxPer, debt);
        _warpFresh(elapsed + 1);
        oracle.setPrice(debt * 125e27); // collateral value 1.25 x debt -> HF about 1.0, below the 1.3 trigger
        uint256 before = adapter.positionState(adapter.positionIdOf(alice)).debt; // with interest to this block
        vm.prank(carol);
        uint256 paid = manager.executeProtection(id); // RepayExecutor reverts unless debt fell by >= paid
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
}
