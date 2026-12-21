// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {MarketParams, MorphoMarket, IMorphoIrm, IMorphoOracle} from "../../src/adapters/external/IMorphoBlue.sol";

/// @dev Test double reproducing Morpho Blue v1.0.0's accounting for one-market use: virtual shares (1e6) and assets (1),
///      toSharesUp on borrow, toSharesDown on repay by assets, toAssetsUp on repay by shares, interest via borrowRate * wTaylorCompounded on every
///      action, health = collateral * price / 1e36 * lltv >= borrowed. Anyone may repay on behalf of a borrower.
///      The mainnet fork test runs the same adapter against the real Morpho.
contract MorphoBlueMock {
    uint256 constant WAD = 1e18;
    mapping(bytes32 => MarketParams) public params;
    mapping(bytes32 => MorphoMarket) public mkt;
    mapping(bytes32 => mapping(address => uint256)) public borrowSharesOf;
    mapping(bytes32 => mapping(address => uint256)) public collateralOf;

    function createMarket(MarketParams memory p) external returns (bytes32 id) {
        id = keccak256(abi.encode(p));
        params[id] = p;
        mkt[id].lastUpdate = uint128(block.timestamp);
    }

    function idToMarketParams(bytes32 id) external view returns (MarketParams memory) {
        return params[id];
    }

    function market(bytes32 id) external view returns (uint128, uint128, uint128, uint128, uint128, uint128) {
        MorphoMarket memory m = mkt[id];
        return (m.totalSupplyAssets, m.totalSupplyShares, m.totalBorrowAssets, m.totalBorrowShares, m.lastUpdate, m.fee);
    }

    function position(bytes32 id, address user) external view returns (uint256, uint128, uint128) {
        return (0, uint128(borrowSharesOf[id][user]), uint128(collateralOf[id][user]));
    }

    function _accrue(bytes32 id) internal {
        MorphoMarket storage m = mkt[id];
        uint256 elapsed = block.timestamp - m.lastUpdate;
        if (elapsed == 0) return;
        if (m.totalBorrowAssets != 0) {
            uint256 rate = IMorphoIrm(params[id].irm).borrowRateView(params[id], m);
            uint256 first = rate * elapsed;
            uint256 second = Math.mulDiv(first, first, 2 * WAD);
            uint256 third = Math.mulDiv(second, first, 3 * WAD);
            uint256 interest = Math.mulDiv(m.totalBorrowAssets, first + second + third, WAD);
            m.totalBorrowAssets += uint128(interest);
            m.totalSupplyAssets += uint128(interest);
        }
        m.lastUpdate = uint128(block.timestamp);
    }

    function supply(bytes32 id, uint256 assets) external {
        _accrue(id);
        IERC20(params[id].loanToken).transferFrom(msg.sender, address(this), assets);
        mkt[id].totalSupplyAssets += uint128(assets);
    }

    function supplyCollateral(bytes32 id, uint256 amount, address onBehalf) external {
        IERC20(params[id].collateralToken).transferFrom(msg.sender, address(this), amount);
        collateralOf[id][onBehalf] += amount;
    }

    function borrow(bytes32 id, uint256 assets) external {
        _accrue(id);
        MorphoMarket storage m = mkt[id];
        uint256 shares = Math.mulDiv(assets, m.totalBorrowShares + 1e6, m.totalBorrowAssets + 1, Math.Rounding.Ceil);
        borrowSharesOf[id][msg.sender] += shares;
        m.totalBorrowShares += uint128(shares);
        m.totalBorrowAssets += uint128(assets);
        require(_healthy(id, msg.sender), "insufficient collateral");
        IERC20(params[id].loanToken).transfer(msg.sender, assets);
    }

    /// @dev Morpho's repay: exactly one of `assets` / `shares` is non-zero. By assets: shares = toSharesDown(assets).
    ///      By shares: assets = toAssetsUp(shares). Bookkeeping as Morpho: the borrower's shares and the market totals
    ///      drop by `shares`, the market's assets by `assets` (floored at 0). Underflow on the borrower's shares reverts.
    function repay(MarketParams memory p, uint256 assets, uint256 shares, address onBehalf, bytes memory)
        external
        returns (uint256, uint256)
    {
        require((assets == 0) != (shares == 0), "exactly one of assets, shares");
        bytes32 id = keccak256(abi.encode(p));
        _accrue(id);
        MorphoMarket storage m = mkt[id];
        if (assets > 0) {
            shares = Math.mulDiv(assets, m.totalBorrowShares + 1e6, m.totalBorrowAssets + 1);
        } else {
            assets = Math.mulDiv(shares, m.totalBorrowAssets + 1, m.totalBorrowShares + 1e6, Math.Rounding.Ceil);
        }
        borrowSharesOf[id][onBehalf] -= shares;
        m.totalBorrowShares -= uint128(shares);
        m.totalBorrowAssets = assets > m.totalBorrowAssets ? 0 : m.totalBorrowAssets - uint128(assets);
        IERC20(p.loanToken).transferFrom(msg.sender, address(this), assets);
        return (assets, shares);
    }

    function borrowed(bytes32 id, address user) public view returns (uint256) {
        MorphoMarket memory m = mkt[id];
        return Math.mulDiv(borrowSharesOf[id][user], m.totalBorrowAssets + 1, m.totalBorrowShares + 1e6, Math.Rounding.Ceil);
    }

    function _healthy(bytes32 id, address user) internal view returns (bool) {
        uint256 maxBorrow = Math.mulDiv(
            Math.mulDiv(collateralOf[id][user], IMorphoOracle(params[id].oracle).price(), 1e36), params[id].lltv, WAD
        );
        return maxBorrow >= borrowed(id, user);
    }

    function accrueInterest(MarketParams memory p) external {
        _accrue(keccak256(abi.encode(p)));
    }
}

contract FixedRateIrm {
    uint256 public immutable ratePerSecond;

    constructor(uint256 r) {
        ratePerSecond = r;
    }

    function borrowRateView(MarketParams memory, MorphoMarket memory) external view returns (uint256) {
        return ratePerSecond;
    }
}

/// @dev Morpho-style oracle: price of 1 collateral unit in loan units, scaled by 1e36, with the feed getters of a
///      MorphoChainlinkOracleV2 (BASE_FEED_1/2, QUOTE_FEED_1/2). The price is set directly; the feeds only matter for
///      freshness, as on the real oracle where they are read for price() and their updatedAt is not exposed.
contract SettableMorphoOracle {
    uint256 public price;
    address public BASE_FEED_1;
    address public BASE_FEED_2;
    address public QUOTE_FEED_1;
    address public QUOTE_FEED_2;

    function setPrice(uint256 p) external {
        price = p;
    }

    function setFeeds(address b1, address b2, address q1, address q2) external {
        (BASE_FEED_1, BASE_FEED_2, QUOTE_FEED_1, QUOTE_FEED_2) = (b1, b2, q1, q2);
    }
}

/// @dev A Morpho oracle that exposes only price(), like a custom oracle: the adapter must refuse it.
contract PriceOnlyMorphoOracle {
    uint256 public price = 80_000 * 1e34;
}

/// Oracle that answers the feed getters only up to index `failFrom` (0 BASE_FEED_1 .. 3 QUOTE_FEED_2), then reverts:
/// an oracle that exposes some of its feeds but not all.
contract PartialFeedsMorphoOracle {
    uint256 public price = 80_000 * 1e34;
    uint8 internal immutable failFrom;
    address internal immutable feed;

    constructor(uint8 failFrom_, address feed_) {
        failFrom = failFrom_;
        feed = feed_;
    }

    function _get(uint8 i) internal view returns (address) {
        require(i < failFrom, "no getter");
        return i == 0 ? feed : address(0);
    }

    function BASE_FEED_1() external view returns (address) {
        return _get(0);
    }

    function BASE_FEED_2() external view returns (address) {
        return _get(1);
    }

    function QUOTE_FEED_1() external view returns (address) {
        return _get(2);
    }

    function QUOTE_FEED_2() external view returns (address) {
        return _get(3);
    }
}

/// Price updater that keeps nothing: it sends the whole fee back to its caller (the adapter).
contract RefundingUpdater {
    function updatePrice(bytes calldata) external payable {
        (bool ok,) = msg.sender.call{value: msg.value}("");
        require(ok, "refund");
    }
}

/// A caller that cannot receive ETH.
contract NoReceiveCaller {
    function call(MorphoBlueAdapterLike a) external payable {
        a.updatePrice{value: msg.value}("u");
    }
}

interface MorphoBlueAdapterLike {
    function updatePrice(bytes calldata data) external payable;
}
