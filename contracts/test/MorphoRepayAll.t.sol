// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {BaseTest} from "./Base.t.sol";
import {ProtectionManager} from "../src/ProtectionManager.sol";
import {AggregatorV3Interface} from "../src/interfaces/AggregatorV3Interface.sol";
import {IPriceUpdatable} from "../src/interfaces/IPriceUpdatable.sol";
import {MorphoBlueAdapter} from "../src/adapters/MorphoBlueAdapter.sol";
import {IMorphoBlue, MarketParams} from "../src/adapters/external/IMorphoBlue.sol";
import {MorphoBlueMock, FixedRateIrm, SettableMorphoOracle} from "./helpers/MorphoBlueMock.sol";
import {AdminOps} from "./helpers/AdminOps.sol";

/// @dev Repaying the whole debt through MorphoBlueAdapter, by assets. Morpho turns `assets` into shares rounding down
///      and the debt is read rounding up, so the shares burnt can exceed the borrower's shares: the repayment then
///      underflows. Partial repayments (below the debt) cannot do that, which is why the existing fuzz tests never saw it.
contract MorphoRepayAllTest is BaseTest {
    uint256 internal constant PRICE_80K = 80_000 * 1e34;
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

    /// @dev What the executor does: fund the caller, approve the adapter for exactly `amount`, call repay.
    function _repayFrom(address who, uint256 amount) internal {
        usdc.mint(who, amount);
        vm.startPrank(who);
        IERC20(address(usdc)).approve(address(adapter), amount);
        adapter.repay(adapter.positionIdOf(alice), amount);
        vm.stopPrank();
    }

    /// Control, not a reproduction: a donation to the adapter before repaying the whole debt. The adapter reads no
    /// balance on this path (Morpho pulls exactly the debt), so the repayment succeeds and the donation stays.
    function test_DonationBeforeRepayAll_IsNotForwarded() public {
        _borrow(alice, 0.1e8, 4_000 * USD);
        vm.warp(block.timestamp + 45 days);
        usdc.mint(bob, 1);
        vm.prank(bob);
        usdc.transfer(address(adapter), 1);
        uint256 debt = adapter.positionState(adapter.positionIdOf(alice)).debt;
        _repayFrom(carol, debt);
        assertEq(morpho.borrowed(mid, alice), 0, "debt is zero");
        assertEq(usdc.balanceOf(address(adapter)), 1, "the donation stays; the repayment did not touch it");
    }

    /// Two borrowers, interest for 45 days: the share price is no longer 1 : 1e6 and the debt has fractional parts.
    function test_RepayAll_AfterInterest() public {
        _borrow(alice, 0.1e8, 4_000 * USD);
        _borrow(bob, 0.05e8, 1_234_567_891);
        vm.warp(block.timestamp + 45 days);
        uint256 debt = adapter.positionState(adapter.positionIdOf(alice)).debt;
        assertGt(debt, 4_000 * USD, "interest accrued");

        usdc.mint(carol, debt);
        uint256 carolBefore = usdc.balanceOf(carol);
        vm.startPrank(carol);
        IERC20(address(usdc)).approve(address(adapter), debt);
        adapter.repay(adapter.positionIdOf(alice), debt);
        vm.stopPrank();

        assertEq(morpho.borrowed(mid, alice), 0, "debt is zero");
        (, uint128 borrowShares,) = morpho.position(mid, alice);
        assertEq(borrowShares, 0, "no borrow shares left");
        assertEq(adapter.positionState(adapter.positionIdOf(alice)).debt, 0, "adapter reads zero");
        assertEq(carolBefore - usdc.balanceOf(carol), debt, "exactly the debt left the payer");
        assertEq(usdc.balanceOf(address(adapter)), 0, "the adapter keeps nothing");
    }

    /// Fuzz over the debt, the elapsed time and the other borrower, at the three boundaries: debt - 1, debt, debt + 1.
    function testFuzz_RepayBoundaries(uint256 aliceDebt, uint256 bobDebt, uint256 elapsed, uint8 which) public {
        aliceDebt = bound(aliceDebt, 2 * USD, 5_000 * USD);
        bobDebt = bound(bobDebt, 1, 3_000 * USD);
        elapsed = bound(elapsed, 0, 365 days);
        _borrow(alice, 0.1e8, aliceDebt);
        _borrow(bob, 0.05e8, bobDebt);
        vm.warp(block.timestamp + elapsed);
        uint256 debt = adapter.positionState(adapter.positionIdOf(alice)).debt;
        uint256 amount = debt + uint256(which % 3) - 1; // debt - 1, debt, debt + 1

        if (amount > debt) {
            // Repaying more than the debt is refused: nothing moves and the position is unchanged.
            bytes32 pid = adapter.positionIdOf(alice);
            usdc.mint(carol, amount);
            vm.startPrank(carol);
            IERC20(address(usdc)).approve(address(adapter), amount);
            vm.expectRevert(abi.encodeWithSelector(MorphoBlueAdapter.RepayAboveDebt.selector, amount, debt));
            adapter.repay(pid, amount);
            vm.stopPrank();
            assertEq(adapter.positionState(pid).debt, debt, "debt unchanged");
            return;
        }

        _repayFrom(carol, amount);
        uint256 left = morpho.borrowed(mid, alice);
        if (amount == debt) {
            assertEq(left, 0, "repaying the whole debt clears it");
            (, uint128 borrowShares,) = morpho.position(mid, alice);
            assertEq(borrowShares, 0, "and burns every share");
        } else {
            assertGt(left, 0, "a partial repayment leaves debt");
            assertLe(left, debt - amount + 2, "and reduces it by about the amount");
        }
    }
}
