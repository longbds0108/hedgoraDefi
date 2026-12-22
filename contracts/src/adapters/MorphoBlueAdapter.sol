// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ILendingAdapter} from "../interfaces/ILendingAdapter.sol";
import {IPriceUpdatable} from "../interfaces/IPriceUpdatable.sol";
import {AggregatorV3Interface} from "../interfaces/AggregatorV3Interface.sol";
import {
    IMorphoBlue,
    IMorphoChainlinkOracleV2,
    IMorphoIrm,
    IMorphoOracle,
    MarketParams,
    MorphoMarket
} from "./external/IMorphoBlue.sol";

/// @title MorphoBlueAdapter
/// @notice Connects one Morpho Blue market to Hedgora. A position id is the borrower address.
///
///   debt            = borrowShares in assets, rounded up, with interest accrued to this block
///                     (same maths as Morpho's MorphoBalancesLib.expectedBorrowAssets)
///   collateralValue = collateral * oracle.price() / 1e36       (loan-token units, like Morpho's health check)
///   lt              = market LLTV                              -> Hedgora HF = Morpho's own health ratio
///   priceUpdatedAt  = the oldest updatedAt among the feeds that make the oracle's price: BASE_FEED_1/2 and
///                     QUOTE_FEED_1/2 of a MorphoChainlinkOracleV2, read from the oracle itself at construction.
///                     Morpho oracles expose no timestamp of their own, so freshness is checked on exactly the feeds
///                     that produce oracle.price(). An oracle that does not expose its feeds is refused, and so is a
///                     `priceSource` that is not one of them.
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
    error NotDeployer();
    error RescuerAlreadySet();
    error NotRescuer();
    error ZeroRescuer();
    event RescuerSet(address indexed rescuer);
    event Rescued(address indexed token, address indexed to, uint256 amount);

    /// @notice Deployer of this adapter, who names the rescuer once (setRescuer).
    address public immutable deployer = msg.sender;
    /// @notice Takes donated tokens back out of the adapter (rescue). Zero until the deployer sets it.
    address public rescuer;
    /// @notice `amount` is more than the borrower's debt now. Morpho would burn more shares than the borrower holds.
    error RepayAboveDebt(uint256 amount, uint256 debt);
    /// @notice The market's oracle does not expose its feeds (not a MorphoChainlinkOracleV2), or uses none.
    error OracleFeedsUnknown(address oracle);
    /// @notice The price source passed at registration is not one of the oracle's feeds.
    error PriceSourceNotInOracle(address priceSource);

    /// @notice The feeds under the market's oracle (BASE_FEED_1, BASE_FEED_2, QUOTE_FEED_1, QUOTE_FEED_2; 0 = unused).
    address public immutable feed0;
    address public immutable feed1;
    address public immutable feed2;
    address public immutable feed3;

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

        address[4] memory f = _oracleFeeds(p.oracle);
        if (f[0] == address(0) && f[1] == address(0) && f[2] == address(0) && f[3] == address(0)) {
            revert OracleFeedsUnknown(p.oracle);
        }
        address src = address(priceSource_);
        if (src == address(0) || (src != f[0] && src != f[1] && src != f[2] && src != f[3])) {
            revert PriceSourceNotInOracle(src);
        }
        (feed0, feed1, feed2, feed3) = (f[0], f[1], f[2], f[3]);
    }

    /// @notice The non-zero feeds whose answers make the oracle's price; freshness is the oldest of them.
    function oracleFeeds() external view returns (address[] memory feeds) {
        address[4] memory f = [feed0, feed1, feed2, feed3];
        uint256 n = 0;
        for (uint256 i; i < 4; ++i) {
            if (f[i] != address(0)) ++n;
        }
        feeds = new address[](n);
        n = 0;
        for (uint256 i; i < 4; ++i) {
            if (f[i] != address(0)) feeds[n++] = f[i];
        }
    }

    function marketParams() public view returns (MarketParams memory) {
        return MarketParams(loanToken, collateralToken, oracle, irm, lltv);
    }

    function positionIdOf(address user) external pure returns (bytes32) {
        return bytes32(uint256(uint160(user)));
    }

    function positionState(bytes32 positionId) external view returns (PositionState memory s) {
        address user = _user(positionId);
        // slither-disable-next-line unused-return (supply shares are not part of a borrower position)
        (, uint128 borrowShares, uint128 collateral) = morpho.position(marketId, user);
        (uint256 totalBorrowAssets, uint256 totalBorrowShares) = _expectedBorrowTotals();
        uint256 updatedAt = _oldestFeedUpdate();
        s = PositionState({
            owner: user,
            debtToken: loanToken,
            debt: _debtOf(borrowShares, totalBorrowAssets, totalBorrowShares),
            collateralValue: Math.mulDiv(collateral, IMorphoOracle(oracle).price(), ORACLE_PRICE_SCALE),
            lt: lltv,
            priceUpdatedAt: updatedAt
        });
    }

    /// @notice Repays `amount` of the position's debt. `amount` must not exceed the debt read now.
    /// @dev The debt is read here, in this call, from Morpho's own state (the same maths as positionState), never
    ///      taken from the caller. A partial repayment goes by assets. A repayment of the whole debt goes by the
    ///      borrower's shares: Morpho converts assets to shares rounding down, so repaying exactly the debt by assets
    ///      can burn one share too many and underflow (test/MorphoRepayAll.t.sol). Morpho then pulls toAssetsUp(shares),
    ///      which is the debt read here, so exactly `amount` leaves the caller and the approval is exactly `amount`.
    ///      If Morpho ever asks for more, its transferFrom reverts: the failure is safe.
    function repay(bytes32 positionId, uint256 amount) external {
        address user = _user(positionId);
        // slither-disable-next-line unused-return (supply shares are not part of a borrower position)
        (, uint128 borrowShares,) = morpho.position(marketId, user);
        (uint256 totalBorrowAssets, uint256 totalBorrowShares) = _expectedBorrowTotals();
        uint256 debt = _debtOf(borrowShares, totalBorrowAssets, totalBorrowShares);
        // Above the debt, Morpho would burn more shares than the borrower has: refuse it with a clear error.
        if (amount > debt) revert RepayAboveDebt(amount, debt);

        IERC20 token = IERC20(loanToken);
        // Balance before this call: a donation already held here is not the caller's to get back.
        uint256 pre = token.balanceOf(address(this));
        token.safeTransferFrom(msg.sender, address(this), amount);
        token.forceApprove(address(morpho), amount);
        // slither-disable-next-line incorrect-equality (both sides are computed in this call, the same block: exact by design)
        if (amount == debt) {
            // slither-disable-next-line unused-return (RepayExecutor verifies the debt drop independently)
            morpho.repay(marketParams(), 0, borrowShares, user, "");
        } else {
            // slither-disable-next-line unused-return (RepayExecutor verifies the debt drop independently)
            morpho.repay(marketParams(), amount, 0, user, "");
        }
        token.forceApprove(address(morpho), 0);
        // What Morpho did not pull from this call's `amount` goes back to the caller, like AaveV4Adapter.
        uint256 left = token.balanceOf(address(this)) - pre;
        if (left != 0) token.safeTransfer(msg.sender, left);
    }

    // ---------------------------------------------------------------- rescue of donated tokens
    // The adapter holds nothing between transactions: a repayment returns what it did not use to the caller, so any
    // balance it keeps is a donation. Nobody may take a donation (only the balance this call left is returned), and the
    // deployer names one rescuer, once, who can take donated tokens back out. No user funds pass through this path.
    // The rescuer must be a multisig Safe, not the keeper or an EOA (docs/ADMIN_AND_TRUST.md, owner decision 2026-12-22).

    /// @notice Sets the rescuer once. Only the deployer, and only before it is set.
    function setRescuer(address rescuer_) external {
        if (msg.sender != deployer) revert NotDeployer();
        if (rescuer != address(0)) revert RescuerAlreadySet();
        if (rescuer_ == address(0)) revert ZeroRescuer();
        rescuer = rescuer_;
        emit RescuerSet(rescuer_);
    }

    /// @notice Sends a token held by the adapter (a donation, never a user's funds) to `to`. Rescuer only.
    function rescue(address token, address to) external {
        if (rescuer == address(0) || msg.sender != rescuer) revert NotRescuer();
        if (to == address(0)) revert ZeroRescuer();
        uint256 bal = IERC20(token).balanceOf(address(this));
        if (bal != 0) IERC20(token).safeTransfer(to, bal);
        emit Rescued(token, to, bal);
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

    /// @dev Reads the four feed getters; any revert means the oracle does not expose its feeds.
    function _oracleFeeds(address oracle_) internal view returns (address[4] memory f) {
        IMorphoChainlinkOracleV2 o = IMorphoChainlinkOracleV2(oracle_);
        try o.BASE_FEED_1() returns (address a) { f[0] = a; } catch { revert OracleFeedsUnknown(oracle_); }
        try o.BASE_FEED_2() returns (address a) { f[1] = a; } catch { revert OracleFeedsUnknown(oracle_); }
        try o.QUOTE_FEED_1() returns (address a) { f[2] = a; } catch { revert OracleFeedsUnknown(oracle_); }
        try o.QUOTE_FEED_2() returns (address a) { f[3] = a; } catch { revert OracleFeedsUnknown(oracle_); }
    }

    function _oldestFeedUpdate() internal view returns (uint256 oldest) {
        oldest = type(uint256).max;
        address[4] memory f = [feed0, feed1, feed2, feed3];
        for (uint256 i; i < 4; ++i) {
            if (f[i] == address(0)) continue;
            // slither-disable-next-line unused-return (only updatedAt is used: the oracle prices, these feeds give freshness)
            (,,, uint256 updatedAt,) = AggregatorV3Interface(f[i]).latestRoundData();
            if (updatedAt < oldest) oldest = updatedAt;
        }
    }

    /// @dev A borrower's debt in assets, rounded up: the same maths as Morpho's toAssetsUp on the borrow shares.
    function _debtOf(uint128 borrowShares, uint256 totalBorrowAssets, uint256 totalBorrowShares)
        internal
        pure
        returns (uint256)
    {
        return Math.mulDiv(borrowShares, totalBorrowAssets + VIRTUAL_ASSETS, totalBorrowShares + VIRTUAL_SHARES, Math.Rounding.Ceil);
    }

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
