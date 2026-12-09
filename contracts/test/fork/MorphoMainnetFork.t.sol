// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ForkBase} from "./ForkBase.sol";
import {ProtectionManager} from "../../src/ProtectionManager.sol";
import {IPriceUpdatable} from "../../src/interfaces/IPriceUpdatable.sol";
import {AggregatorV3Interface} from "../../src/interfaces/AggregatorV3Interface.sol";
import {MockPriceFeed} from "../../src/mocks/MockPriceFeed.sol";
import {MorphoBlueAdapter} from "../../src/adapters/MorphoBlueAdapter.sol";
import {IMorphoBlue, MarketParams} from "../../src/adapters/external/IMorphoBlue.sol";
import {SettableMorphoOracle} from "../helpers/MorphoBlueMock.sol";
import {AdminOps} from "../helpers/AdminOps.sol";

interface IMorphoWrite {
    function createMarket(MarketParams memory) external;
    function isLltvEnabled(uint256) external view returns (bool);
    function isIrmEnabled(address) external view returns (bool);
    function supply(MarketParams memory, uint256 assets, uint256 shares, address onBehalf, bytes memory) external returns (uint256, uint256);
    function supplyCollateral(MarketParams memory, uint256 assets, address onBehalf, bytes memory) external;
    function borrow(MarketParams memory, uint256 assets, uint256 shares, address onBehalf, address receiver) external returns (uint256, uint256);
    function accrueInterest(MarketParams memory) external;
}

/// @dev The real Morpho Blue on Ethereum (docs.morpho.org, 0xBBBB…FFCb) with its Adaptive Curve IRM. The market is
///      created by the test (permissionless) with a settable oracle so the price can be moved.
contract MorphoMainnetForkTest is ForkBase {
    address internal constant MORPHO = 0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb;
    address internal constant IRM = 0x870aC11D48B15DB9a138Cf899d20F13F79Ba00BC;
    address internal constant USDC = 0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48;
    address internal constant WBTC = 0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599;

    SettableMorphoOracle internal oracle;
    MockPriceFeed internal freshness;
    MarketParams internal mp;
    MorphoBlueAdapter internal adapter;
    address internal alice = makeAddr("alice");
    address internal carol = makeAddr("carol");

    function setUp() public {
        if (!_fork("MAINNET_RPC_URL", "https://ethereum-rpc.publicnode.com")) return;
        _deployHedgora(USDC, 1 hours);
        oracle = new SettableMorphoOracle();
        oracle.setPrice(80_000 * 1e34);
        freshness = new MockPriceFeed(8, 80_000e8);
        oracle.setFeeds(address(freshness), address(0), address(0), address(0));
        mp = MarketParams(USDC, WBTC, address(oracle), IRM, 0.86e18);
        assertTrue(IMorphoWrite(MORPHO).isLltvEnabled(0.86e18) && IMorphoWrite(MORPHO).isIrmEnabled(IRM));
        IMorphoWrite(MORPHO).createMarket(mp);
        bytes32 id = keccak256(abi.encode(mp));
        adapter = new MorphoBlueAdapter(IMorphoBlue(MORPHO), id, AggregatorV3Interface(address(freshness)), IPriceUpdatable(address(0)));
        AdminOps.setAdapter(manager, admin, address(adapter), true);

        deal(USDC, address(this), 1_000_000e6);
        IERC20(USDC).approve(MORPHO, type(uint256).max);
        IMorphoWrite(MORPHO).supply(mp, 1_000_000e6, 0, address(this), "");

        // alice: 0.1 WBTC at 80,000 = 8,000, borrows 5,000 -> HF 8,000 * 0.86 / 5,000 = 1.376
        deal(WBTC, alice, 0.1e8);
        vm.startPrank(alice);
        IERC20(WBTC).approve(MORPHO, type(uint256).max);
        IMorphoWrite(MORPHO).supplyCollateral(mp, 0.1e8, alice, "");
        IMorphoWrite(MORPHO).borrow(mp, 5_000e6, 0, alice, alice);
        vm.stopPrank();
    }

    function test_HedgoraProtectsARealMorphoPosition() public {
        deal(USDC, alice, 2_000e6);
        vm.startPrank(alice);
        IERC20(USDC).approve(address(vault), 2_000e6);
        vault.deposit(USDC, 2_000e6);
        uint256 id = manager.createPolicy(_params(address(adapter), alice, 1_000e6), 2_000e6);
        vm.stopPrank();
        assertEq(uint8(manager.quote(id).skip), uint8(ProtectionManager.Skip.AboveTrigger));

        vm.warp(block.timestamp + 3 days); // real interest accrues on the real IRM
        freshness.setPrice(60_000e8);
        oracle.setPrice(60_000 * 1e34); // HF about 1.03
        uint256 debtBefore = adapter.positionState(adapter.positionIdOf(alice)).debt;
        assertGt(debtBefore, 5_000e6, "interest accrued");

        uint32 ver = manager.policy(id).version;
        vm.prank(carol); // any address
        uint256 paid = manager.executeProtection(id, ver);
        assertEq(paid, 999e6, "1,000 budget = 999 repayment + 0.999 tip");

        IMorphoWrite(MORPHO).accrueInterest(mp);
        (, uint128 borrowShares,) = IMorphoBlue(MORPHO).position(keccak256(abi.encode(mp)), alice);
        (,, uint128 tba, uint128 tbs,,) = IMorphoBlue(MORPHO).market(keccak256(abi.encode(mp)));
        uint256 debtAfter = (uint256(borrowShares) * (uint256(tba) + 1) + (uint256(tbs) + 1e6) - 1) / (uint256(tbs) + 1e6);
        assertGe(debtBefore - debtAfter, paid, "Morpho debt fell by at least the repayment");
        assertEq(debtAfter, adapter.positionState(adapter.positionIdOf(alice)).debt);
        assertEq(IERC20(USDC).balanceOf(carol), 999_000, "tip: 10 bps of 999 USDC, in real USDC");
    }
}
