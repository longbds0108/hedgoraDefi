// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ILendingAdapter} from "../interfaces/ILendingAdapter.sol";
import {IPriceUpdatable} from "../interfaces/IPriceUpdatable.sol";
import {AggregatorV3Interface} from "../interfaces/AggregatorV3Interface.sol";
import {IMorphoBlue, IMorphoIrm, IMorphoOracle, MarketParams, MorphoMarket} from "./external/IMorphoBlue.sol";

/// @title MorphoBlueAdapter
/// @notice Connects one Morpho Blue market to Hedgora. A position id is the borrower address.
///
///   debt            = borrowShares in assets, rounded up, with interest accrued to this block
///                     (same maths as Morpho's MorphoBalancesLib.expectedBorrowAssets)
///   collateralValue = collateral * oracle.price() / 1e36       (loan-token units, like Morpho's health check)
///   lt              = market LLTV                              -> Hedgora HF = Morpho's own health ratio
///   priceUpdatedAt  = updatedAt of `priceSource`, the feed under the market's oracle. Morpho oracles expose no
///                     timestamp, so the admin who registers this adapter must pass that feed.
///
/// Repay needs no authorisation from the borrower: Morpho lets anyone repay on behalf of a position.
/// @dev Not deployed on Arc Testnet: Morpho Blue has no Arc Testnet deployment (see docs/SOURCES.md).
contract MorphoBlueAdapter is ILendingAdapter, IPriceUpdatable {
    using SafeERC20 for IERC20;

    uint256 internal constant WAD = 1e18;
    uint256 internal constant ORACLE_PRICE_SCALE = 1e36;
    uint256 internal constant VIRTUAL_SHARES = 1e6;
    uint256 internal constant VIRTUAL_ASSETS = 1;

    IMorphoBlue public immutable morpho;
    bytes32 public immutable marketId;
    AggregatorV3Interface public immutable priceSource;
    /// @notice Optional: where signed price updates go (e.g. a StorkPriceAdapter feeding the market's oracle).
    IPriceUpdatable public immutable priceUpdater;

    address public immutable loanToken;
    address public immutable collateralToken;
    address public immutable oracle;
    address public immutable irm;
    uint256 public immutable lltv;

    error UnexpectedEther();
    error RefundFailed();
    error UnknownMarket();
    error BadPositionId();
    error NoPriceUpdater();

    constructor(IMorphoBlue morpho_, bytes32 marketId_, AggregatorV3Interface priceSource_, IPriceUpdatable priceUpdater_) {
        MarketParams memory p = morpho_.idToMarketParams(marketId_);
        if (p.loanToken == address(0) || keccak256(abi.encode(p)) != marketId_) revert UnknownMarket();
        morpho = morpho_;
        marketId = marketId_;
        priceSource = priceSource_;
        priceUpdater = priceUpdater_;
        loanToken = p.loanToken;
        collateralToken = p.collateralToken;
        oracle = p.oracle;
        irm = p.irm;
        lltv = p.lltv;
    }

    function marketParams() public view returns (MarketParams memory) {
        return MarketParams(loanToken, collateralToken, oracle, irm, lltv);
    }

    function positionIdOf(address user) external pure returns (bytes32) {
        return bytes32(uint256(uint160(user)));
    }

    function positionState(bytes32 positionId) external view returns (PositionState memory s) {
        address user = _user(positionId);
        (, uint128 borrowShares, uint128 collateral) = morpho.position(marketId, user);
        (uint256 totalBorrowAssets, uint256 totalBorrowShares) = _expectedBorrowTotals();
        (,,, uint256 updatedAt,) = priceSource.latestRoundData();
        s = PositionState({
            owner: user,
            debtToken: loanToken,
            debt: Math.mulDiv(borrowShares, totalBorrowAssets + VIRTUAL_ASSETS, totalBorrowShares + VIRTUAL_SHARES, Math.Rounding.Ceil),
            collateralValue: Math.mulDiv(collateral, IMorphoOracle(oracle).price(), ORACLE_PRICE_SCALE),
            lt: lltv,
            priceUpdatedAt: updatedAt
        });
    }

    function repay(bytes32 positionId, uint256 amount) external {
        address user = _user(positionId);
        IERC20 token = IERC20(loanToken);
        token.safeTransferFrom(msg.sender, address(this), amount);
        token.forceApprove(address(morpho), amount);
        morpho.repay(marketParams(), amount, 0, user, "");
        token.forceApprove(address(morpho), 0);
    }

    function updatePrice(bytes calldata data) external payable {
        if (address(priceUpdater) == address(0)) revert NoPriceUpdater();
        uint256 before = address(this).balance - msg.value;
        priceUpdater.updatePrice{value: msg.value}(data);
        uint256 back = address(this).balance - before;
        if (back != 0) {
            (bool ok,) = msg.sender.call{value: back}("");
            if (!ok) revert RefundFailed();
        }
    }

    /// @dev Only the price updater may send ETH here, as a refund of an update's unused value.
    receive() external payable {
        if (msg.sender != address(priceUpdater)) revert UnexpectedEther();
    }

    // ---------------------------------------------------------------- internals

    /// @dev Morpho's accrueInterest, read-only: totalBorrowAssets grows by borrowRate compounded over the elapsed time.
    function _expectedBorrowTotals() internal view returns (uint256 totalBorrowAssets, uint256 totalBorrowShares) {
        (uint128 tsa, uint128 tss, uint128 tba, uint128 tbs, uint128 last, uint128 fee) = morpho.market(marketId);
        totalBorrowAssets = tba;
        totalBorrowShares = tbs;
        uint256 elapsed = block.timestamp - last;
        if (elapsed != 0 && tba != 0 && irm != address(0)) {
            uint256 rate = IMorphoIrm(irm).borrowRateView(marketParams(), MorphoMarket(tsa, tss, tba, tbs, last, fee));
            totalBorrowAssets += Math.mulDiv(tba, _wTaylorCompounded(rate, elapsed), WAD);
        }
    }

    /// @dev e^(x*n) - 1 to the third order, as in Morpho's MathLib.wTaylorCompounded.
    function _wTaylorCompounded(uint256 x, uint256 n) internal pure returns (uint256) {
        uint256 first = x * n;
        uint256 second = Math.mulDiv(first, first, 2 * WAD);
        uint256 third = Math.mulDiv(second, first, 3 * WAD);
        return first + second + third;
    }

    function _user(bytes32 positionId) internal pure returns (address) {
        if (uint256(positionId) >> 160 != 0) revert BadPositionId();
        return address(uint160(uint256(positionId)));
    }
}
