// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {console2} from "forge-std/console2.sol";
import {ForkBase} from "./ForkBase.sol";
import {AggregatorV3Interface} from "../../src/interfaces/AggregatorV3Interface.sol";
import {AaveV4Adapter} from "../../src/adapters/AaveV4Adapter.sol";
import {IAaveV4Spoke} from "../../src/adapters/external/IAaveV4Spoke.sol";
import {MockERC20} from "../../src/mocks/MockERC20.sol";
import {AdminOps} from "../helpers/AdminOps.sol";

interface IArcSpokeWrite {
    function supply(uint256 reserveId, uint256 amount, address onBehalfOf) external returns (uint256, uint256);
    function borrow(uint256 reserveId, uint256 amount, address onBehalfOf) external returns (uint256, uint256);
    function setUsingAsCollateral(uint256 reserveId, bool usingAsCollateral, address onBehalfOf) external;
    function setUserPositionManager(address positionManager, bool approve) external;
    function updatePositionManager(address positionManager, bool active) external;
    function authority() external view returns (address);
    function getReserveCount() external view returns (uint256);
}

interface IArcLatestAnswer {
    function latestAnswer() external view returns (int256);
}

interface IArcAaveOracle {
    function getReserveSource(uint256 reserveId) external view returns (address);
}

/// @dev The real Aave V4 Main Spoke on Arc Mainnet, from Aave's address book (bgd-labs/aave-address-book,
///      src/AaveV4Arc.sol, read on 2026-12-10): reserves read on chain are 0 = USDC, 1 = EURC, 2 = cirBTC, 3 = WETH,
///      and the Spoke's oracle prices cirBTC with the Chainlink BTC / USD feed. Simulated, as in the Ethereum fork test:
///      activating the adapter as a position manager (AccessManager.canCall is mocked; a test cannot pass Aave
///      governance), a lower BTC price (the feed's latestAnswer is mocked), and the borrower's funds (deal). Arc's
///      USDC at 0x3600… moves value through a native precompile that forge cannot execute, so a standard 6-decimal
///      ERC-20 is etched at that address and the Core Hub is given USDC to lend (MorphoArcMainnetFork.t.sol does the
///      same). Everything else is the deployed Spoke, Hub and oracle. No transaction is sent to any network.
///      Run: FORK_TESTS=true forge test --match-path 'test/fork/AaveV4ArcMainnetFork.t.sol'
contract AaveV4ArcMainnetForkTest is ForkBase {
    address internal constant SPOKE = 0xB843bdC3a87A05E77E07Df9FE48928b3A34b134d; // MAIN_SPOKE
    address internal constant HUB = 0x17288dfc86205301064577b98B02b81017e6F79C; // CORE_HUB
    address internal constant SPOKE_ORACLE = 0x6ffE98F3422041236c19923EDB949F18A69e8A09; // MAIN_SPOKE_ORACLE
    address internal constant USDC = 0x3600000000000000000000000000000000000000;
    address internal constant CIRBTC = 0x171A4217b86A807A64eB94757Db6849fb4bDbAA0;
    address internal constant BTC_USD = 0x7777547914e03BCbB04Ae034942765a0dbb26aE3; // Chainlink "BTC / USD"
    address internal constant CAPPED_USDC_USD = 0x729cFd10FC10A908aE9F9b35245cB6Ee14D44D6B; // Aave's "Capped USDC/USD"
    /// @dev Chainlink "USDC / USD" read by the capped wrapper above. The wrapper exposes only latestAnswer, not the
    ///      latestRoundData the adapter reads for freshness, so the adapter is given the Chainlink feed underneath.
    address internal constant USDC_USD = 0xBC88A5182848151AE1f7b4877021F828d8F4D735;
    uint256 internal constant USDC_RESERVE = 0;
    uint256 internal constant CIRBTC_RESERVE = 2;

    AaveV4Adapter internal adapter;
    address internal alice = makeAddr("alice");
    address internal carol = makeAddr("carol");

    function setUp() public {
        if (!_fork("ARC_MAINNET_RPC_URL", "https://rpc.mainnet.arc.io")) return;
        vm.etch(USDC, address(new MockERC20("USD Coin", "USDC", 6)).code);
        deal(USDC, HUB, 150_000_000e6);
        _deployHedgora(USDC, 1 days);
        AggregatorV3Interface[] memory src = new AggregatorV3Interface[](2);
        src[0] = AggregatorV3Interface(BTC_USD);
        src[1] = AggregatorV3Interface(USDC_USD);
        adapter = new AaveV4Adapter(IAaveV4Spoke(SPOKE), USDC_RESERVE, src);
        AdminOps.setAdapter(manager, admin, address(adapter), true);

        deal(CIRBTC, alice, 1e8);
        vm.startPrank(alice);
        IERC20(CIRBTC).approve(SPOKE, type(uint256).max);
        IArcSpokeWrite(SPOKE).supply(CIRBTC_RESERVE, 1e8, alice);
        IArcSpokeWrite(SPOKE).setUsingAsCollateral(CIRBTC_RESERVE, true, alice);
        IArcSpokeWrite(SPOKE).borrow(USDC_RESERVE, 20_000e6, alice);
        vm.stopPrank();
    }

    function _authorise() internal {
        vm.mockCall(
            IArcSpokeWrite(SPOKE).authority(),
            abi.encodeWithSelector(bytes4(keccak256("canCall(address,address,bytes4)"))),
            abi.encode(true, uint32(0))
        );
        IArcSpokeWrite(SPOKE).updatePositionManager(address(adapter), true);
        vm.prank(alice);
        IArcSpokeWrite(SPOKE).setUserPositionManager(address(adapter), true);
    }

    function _state() internal view returns (uint256 debt, uint256 cv, uint256 lt) {
        AaveV4Adapter.PositionState memory s = adapter.positionState(adapter.positionIdOf(alice));
        return (s.debt, s.collateralValue, s.lt);
    }

    function test_SpokeIsTheLiveArcMainSpoke() public view {
        assertEq(IArcSpokeWrite(SPOKE).getReserveCount(), 4);
        assertEq(IAaveV4Spoke(SPOKE).getReserve(USDC_RESERVE).underlying, USDC);
        assertEq(IAaveV4Spoke(SPOKE).getReserve(CIRBTC_RESERVE).underlying, CIRBTC);
        assertEq(IAaveV4Spoke(SPOKE).getReserve(USDC_RESERVE).hub, HUB);
        assertEq(IAaveV4Spoke(SPOKE).ORACLE(), SPOKE_ORACLE);
        assertEq(IArcAaveOracle(SPOKE_ORACLE).getReserveSource(CIRBTC_RESERVE), BTC_USD);
        assertEq(IArcAaveOracle(SPOKE_ORACLE).getReserveSource(USDC_RESERVE), CAPPED_USDC_USD);
        assertEq(
            IArcLatestAnswer(CAPPED_USDC_USD).latestAnswer(), IArcLatestAnswer(USDC_USD).latestAnswer(), "below the cap"
        );
        (,,, uint256 updatedAt,) = AggregatorV3Interface(BTC_USD).latestRoundData();
        assertLt(block.timestamp - updatedAt, 1 days, "the BTC / USD feed under the Spoke is live");
    }

    function test_StateMatchesTheRealSpoke() public view {
        IAaveV4Spoke.UserAccountData memory a = IAaveV4Spoke(SPOKE).getUserAccountData(alice);
        (uint256 debt, uint256 cv, uint256 lt) = _state();
        assertGe(debt, 20_000e6);
        assertEq(debt, IAaveV4Spoke(SPOKE).getUserTotalDebt(USDC_RESERVE, alice));
        assertEq(lt, a.avgCollateralFactor);
        assertApproxEqRel((cv * lt) / debt, a.healthFactor, 1e12);
    }

    /// @dev Same exact bound as on Ethereum: Hedgora's HF is at most ceil(lt / debt) + 1 WAD units below the Spoke's,
    ///      never above it.
    function test_HfMatchesTheSpokeAtTheSameBlock_ExactBound() public view {
        IAaveV4Spoke.UserAccountData memory a = IAaveV4Spoke(SPOKE).getUserAccountData(alice);
        (uint256 debt, uint256 cv, uint256 lt) = _state();
        uint256 hedgoraHf = (cv * lt) / debt;
        uint256 bound = (lt + debt - 1) / debt + 1;
        assertLe(hedgoraHf, a.healthFactor);
        assertLe(a.healthFactor - hedgoraHf, bound);
        console2.log("Aave HF (Arc)  ", a.healthFactor);
        console2.log("Hedgora HF     ", hedgoraHf);
    }

    function test_HedgoraRepaysOnTheRealArcSpoke() public {
        deal(USDC, alice, 10_000e6);
        vm.startPrank(alice);
        IERC20(USDC).approve(address(vault), 10_000e6);
        vault.deposit(USDC, 10_000e6);
        uint256 id = manager.createPolicy(_params(address(adapter), alice, 5_000e6), 10_000e6);
        vm.stopPrank();

        // move BTC so the Spoke's own HF lands near 1.2
        uint256 hf0 = IAaveV4Spoke(SPOKE).getUserAccountData(alice).healthFactor;
        int256 p0 = IArcLatestAnswer(BTC_USD).latestAnswer();
        vm.mockCall(
            BTC_USD,
            abi.encodeWithSelector(IArcLatestAnswer.latestAnswer.selector),
            abi.encode((p0 * 1.2e18) / int256(hf0))
        );
        uint256 hfLow = IAaveV4Spoke(SPOKE).getUserAccountData(alice).healthFactor;
        assertLt(hfLow, 1.3e18);

        // without the position-manager grant the Spoke refuses the adapter
        uint32 ver = manager.policy(id).version;
        vm.prank(carol);
        vm.expectRevert();
        manager.executeProtection(id, ver);

        _authorise();
        uint256 debtBefore = IAaveV4Spoke(SPOKE).getUserTotalDebt(USDC_RESERVE, alice);
        ver = manager.policy(id).version;
        vm.prank(carol);
        uint256 paid = manager.executeProtection(id, ver);
        assertGt(paid, 0);
        uint256 debtAfter = IAaveV4Spoke(SPOKE).getUserTotalDebt(USDC_RESERVE, alice);
        assertGe(debtBefore - debtAfter + executor.ROUNDING_ALLOWANCE(), paid, "Spoke debt fell by the repayment");
        assertGt(IAaveV4Spoke(SPOKE).getUserAccountData(alice).healthFactor, hfLow, "Spoke HF improved");
        assertGt(IERC20(USDC).balanceOf(carol), 0, "executor tip");
        console2.log("repaid (USDC units)", paid);
    }
}
