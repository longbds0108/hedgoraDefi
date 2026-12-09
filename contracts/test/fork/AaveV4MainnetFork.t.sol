// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {console2} from "forge-std/console2.sol";
import {ForkBase} from "./ForkBase.sol";
import {ProtectionManager} from "../../src/ProtectionManager.sol";
import {AggregatorV3Interface} from "../../src/interfaces/AggregatorV3Interface.sol";
import {AaveV4Adapter} from "../../src/adapters/AaveV4Adapter.sol";
import {IAaveV4Spoke} from "../../src/adapters/external/IAaveV4Spoke.sol";
import {AdminOps} from "../helpers/AdminOps.sol";

interface ISpokeWrite {
    function supply(uint256 reserveId, uint256 amount, address onBehalfOf) external returns (uint256, uint256);
    function borrow(uint256 reserveId, uint256 amount, address onBehalfOf) external returns (uint256, uint256);
    function setUsingAsCollateral(uint256 reserveId, bool usingAsCollateral, address onBehalfOf) external;
    function setUserPositionManager(address positionManager, bool approve) external;
    function updatePositionManager(address positionManager, bool active) external;
    function authority() external view returns (address);
}

interface ILatestAnswer {
    function latestAnswer() external view returns (int256);
}

/// @dev The real Aave V4 Main Spoke on Ethereum (0x94e7…c485, reserves read on chain: 3 = WBTC, 7 = USDC).
///      Two things are simulated, because a test cannot pass Aave governance: activating the adapter as a position
///      manager (AccessManager.canCall is mocked to allow it) and a lower WBTC price (the oracle source's latestAnswer
///      is mocked). Everything else is the deployed Spoke: supply, borrow, health factor, repay and its auth checks.
contract AaveV4MainnetForkTest is ForkBase {
    address internal constant SPOKE = 0x94e7A5dCbE816e498b89aB752661904E2F56c485;
    address internal constant USDC = 0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48;
    address internal constant WBTC = 0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599;
    address internal constant WBTC_SOURCE = 0xDaa4B74C6bAc4e25188e64ebc68DB5050b690cAc; // "wBTC/BTC/USD"
    uint256 internal constant WBTC_RESERVE = 3;
    uint256 internal constant USDC_RESERVE = 7;

    AaveV4Adapter internal adapter;
    address internal alice = makeAddr("alice");
    address internal carol = makeAddr("carol");

    function setUp() public {
        if (!_fork("MAINNET_RPC_URL", "https://ethereum-rpc.publicnode.com")) return;
        _deployHedgora(USDC, 1 days);
        AggregatorV3Interface[] memory src = new AggregatorV3Interface[](3);
        src[0] = AggregatorV3Interface(0xF4030086522a5bEEa4988F8cA5B36dbC97BeE88c); // Chainlink BTC / USD
        src[1] = AggregatorV3Interface(0xfdFD9C85aD200c506Cf9e21F1FD8dd01932FBB23); // Chainlink WBTC / BTC
        src[2] = AggregatorV3Interface(0x8fFfFfd4AfB6115b954Bd326cbe7B4BA576818f6); // Chainlink USDC / USD
        adapter = new AaveV4Adapter(IAaveV4Spoke(SPOKE), USDC_RESERVE, src);
        AdminOps.setAdapter(manager, admin, address(adapter), true);

        deal(WBTC, alice, 1e8);
        vm.startPrank(alice);
        IERC20(WBTC).approve(SPOKE, type(uint256).max);
        ISpokeWrite(SPOKE).supply(WBTC_RESERVE, 1e8, alice);
        ISpokeWrite(SPOKE).setUsingAsCollateral(WBTC_RESERVE, true, alice);
        ISpokeWrite(SPOKE).borrow(USDC_RESERVE, 20_000e6, alice);
        vm.stopPrank();
    }

    function _authorise() internal {
        vm.mockCall(ISpokeWrite(SPOKE).authority(), abi.encodeWithSelector(bytes4(keccak256("canCall(address,address,bytes4)"))), abi.encode(true, uint32(0)));
        ISpokeWrite(SPOKE).updatePositionManager(address(adapter), true);
        vm.prank(alice);
        ISpokeWrite(SPOKE).setUserPositionManager(address(adapter), true);
    }

    function test_StateMatchesTheRealSpoke() public view {
        IAaveV4Spoke.UserAccountData memory a = IAaveV4Spoke(SPOKE).getUserAccountData(alice);
        (, , , uint256 cv, uint256 lt, ) = _state();
        uint256 debt = IAaveV4Spoke(SPOKE).getUserTotalDebt(USDC_RESERVE, alice);
        assertGe(debt, 20_000e6);
        assertEq(lt, a.avgCollateralFactor);
        assertApproxEqRel((cv * lt) / debt, a.healthFactor, 1e12);
        assertLe((cv * lt) / debt, a.healthFactor);
    }

    /// @dev Hedgora's HF is collateralValue * lt / debt with collateralValue = healthFactor * debt / lt (both rounded
    ///      down). At one block it therefore equals the Spoke's health factor minus at most ceil(lt / debt) + 1 WAD units,
    ///      never more: Hedgora never sees a higher HF than Aave (it triggers at the same moment or a hair earlier).
    function test_HfMatchesTheSpokeAtTheSameBlock_ExactBound() public view {
        IAaveV4Spoke.UserAccountData memory a = IAaveV4Spoke(SPOKE).getUserAccountData(alice);
        (,, uint256 debt, uint256 cv, uint256 lt,) = _state();
        uint256 hedgoraHf = (cv * lt) / debt;
        uint256 bound = (lt + debt - 1) / debt + 1;
        assertLe(hedgoraHf, a.healthFactor);
        assertLe(a.healthFactor - hedgoraHf, bound);
        console2.log("Aave HF        ", a.healthFactor);
        console2.log("Hedgora HF     ", hedgoraHf);
        console2.log("difference (WAD units)", a.healthFactor - hedgoraHf);
        console2.log("bound ceil(lt/debt)+1 ", bound);
    }

    function _state() internal view returns (address, address, uint256, uint256, uint256, uint256) {
        AaveV4Adapter.PositionState memory s = adapter.positionState(adapter.positionIdOf(alice));
        return (s.owner, s.debtToken, s.debt, s.collateralValue, s.lt, s.priceUpdatedAt);
    }

    function test_HedgoraRepaysOnTheRealSpoke() public {
        deal(USDC, alice, 10_000e6);
        vm.startPrank(alice);
        IERC20(USDC).approve(address(vault), 10_000e6);
        vault.deposit(USDC, 10_000e6);
        uint256 id = manager.createPolicy(_params(address(adapter), alice, 5_000e6), 10_000e6);
        vm.stopPrank();

        // move WBTC so the Spoke's own HF lands near 1.2
        uint256 hf0 = IAaveV4Spoke(SPOKE).getUserAccountData(alice).healthFactor;
        int256 p0 = ILatestAnswer(WBTC_SOURCE).latestAnswer();
        vm.mockCall(WBTC_SOURCE, abi.encodeWithSelector(ILatestAnswer.latestAnswer.selector), abi.encode((p0 * 1.2e18) / int256(hf0)));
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
        // the Spoke rounds its shares up: the debt falls by the repayment less at most ROUNDING_ALLOWANCE units
        assertGe(debtBefore - debtAfter + executor.ROUNDING_ALLOWANCE(), paid, "Spoke debt fell by the repayment");
        assertGt(IAaveV4Spoke(SPOKE).getUserAccountData(alice).healthFactor, hfLow, "Spoke HF improved");
        assertGt(IERC20(USDC).balanceOf(carol), 0, "executor tip in real USDC");
    }
}
