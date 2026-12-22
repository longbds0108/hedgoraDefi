// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {BaseTest} from "./Base.t.sol";
import {AggregatorV3Interface} from "../src/interfaces/AggregatorV3Interface.sol";
import {IPriceUpdatable} from "../src/interfaces/IPriceUpdatable.sol";
import {MorphoBlueAdapter} from "../src/adapters/MorphoBlueAdapter.sol";
import {IMorphoBlue, MarketParams} from "../src/adapters/external/IMorphoBlue.sol";
import {MorphoBlueMock, FixedRateIrm, SettableMorphoOracle} from "./helpers/MorphoBlueMock.sol";

/// Item 5 (v5.x): a token sent to an adapter by mistake is not a caller's to take, and the deployer's rescuer can take
/// it back. The adapter holds no user funds between transactions.
contract AdapterRescueTest is BaseTest {
    uint256 internal constant PRICE_80K = 80_000 * 1e34;
    MorphoBlueMock internal morpho;
    SettableMorphoOracle internal oracle;
    MorphoBlueAdapter internal adapter;
    bytes32 internal mid;
    address internal carol = makeAddr("carol");
    address internal rescuer = makeAddr("rescuer");

    function setUp() public override {
        super.setUp();
        morpho = new MorphoBlueMock();
        oracle = new SettableMorphoOracle();
        oracle.setPrice(PRICE_80K);
        oracle.setFeeds(address(feedUsd), address(0), address(0), address(0));
        FixedRateIrm irm = new FixedRateIrm(uint256(0.1e18) / 365 days);
        mid = morpho.createMarket(MarketParams(address(usdc), address(mbtc), address(oracle), address(irm), 0.8e18));
        // this test deploys the adapter, so this test is its deployer
        adapter = new MorphoBlueAdapter(IMorphoBlue(address(morpho)), mid, AggregatorV3Interface(address(feedUsd)), IPriceUpdatable(address(0)));
        usdc.mint(address(this), 1_000_000 * USD);
        usdc.approve(address(morpho), type(uint256).max);
        morpho.supply(mid, 1_000_000 * USD);
        mbtc.mint(alice, 1e8);
        vm.startPrank(alice);
        mbtc.approve(address(morpho), 1e8);
        morpho.supplyCollateral(mid, 1e8, alice);
        morpho.borrow(mid, 4_000 * USD);
        vm.stopPrank();
    }

    function test_RescuerIsNamedOnceByTheDeployer() public {
        vm.prank(bob);
        vm.expectRevert(MorphoBlueAdapter.NotDeployer.selector);
        adapter.setRescuer(rescuer);
        adapter.setRescuer(rescuer);
        assertEq(adapter.rescuer(), rescuer);
        vm.expectRevert(MorphoBlueAdapter.RescuerAlreadySet.selector);
        adapter.setRescuer(carol);
    }

    /// A donation stays put when someone repays: the repayment returns only what its own call did not use.
    function test_DonationCannotBeTakenByARepayer() public {
        usdc.mint(bob, 1 * USD);
        vm.prank(bob);
        usdc.transfer(address(adapter), 1 * USD);

        usdc.mint(carol, 100 * USD);
        vm.startPrank(carol);
        IERC20(address(usdc)).approve(address(adapter), 100 * USD);
        adapter.repay(adapter.positionIdOf(alice), 100 * USD);
        vm.stopPrank();

        assertEq(usdc.balanceOf(carol), 0, "carol repaid exactly what she sent: she got no donation");
        assertEq(usdc.balanceOf(address(adapter)), 1 * USD, "the donation stays in the adapter");
    }

    function test_RescuerTakesDonationsBack_OthersCannot() public {
        adapter.setRescuer(rescuer);
        usdc.mint(bob, 1 * USD);
        vm.prank(bob);
        usdc.transfer(address(adapter), 1 * USD);

        vm.prank(carol);
        vm.expectRevert(MorphoBlueAdapter.NotRescuer.selector);
        adapter.rescue(address(usdc), carol);

        vm.prank(rescuer);
        adapter.rescue(address(usdc), rescuer);
        assertEq(usdc.balanceOf(rescuer), 1 * USD, "the donation went to the rescuer");
        assertEq(usdc.balanceOf(address(adapter)), 0);
    }

    function test_RescueRefusedBeforeARescuerIsSet() public {
        vm.prank(carol);
        vm.expectRevert(MorphoBlueAdapter.NotRescuer.selector);
        adapter.rescue(address(usdc), carol);
    }
}
