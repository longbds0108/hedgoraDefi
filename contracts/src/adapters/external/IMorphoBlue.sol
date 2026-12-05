// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @notice The subset of Morpho Blue used by MorphoBlueAdapter. Signatures, struct layouts and constants follow the
///         official morpho-org/morpho-blue v1.0.0 (src/interfaces/IMorpho.sol, IIrm.sol, IOracle.sol, libraries/*).
///         Declared here, not copied. Deployments: docs.morpho.org/developers/contracts/addresses (see docs/SOURCES.md).
struct MarketParams {
    address loanToken;
    address collateralToken;
    address oracle;
    address irm;
    uint256 lltv;
}

/// @dev Same field order as Morpho's `Market` struct.
struct MorphoMarket {
    uint128 totalSupplyAssets;
    uint128 totalSupplyShares;
    uint128 totalBorrowAssets;
    uint128 totalBorrowShares;
    uint128 lastUpdate;
    uint128 fee;
}

interface IMorphoBlue {
    function position(bytes32 id, address user)
        external
        view
        returns (uint256 supplyShares, uint128 borrowShares, uint128 collateral);

    function market(bytes32 id)
        external
        view
        returns (
            uint128 totalSupplyAssets,
            uint128 totalSupplyShares,
            uint128 totalBorrowAssets,
            uint128 totalBorrowShares,
            uint128 lastUpdate,
            uint128 fee
        );

    function idToMarketParams(bytes32 id) external view returns (MarketParams memory);

    /// @dev Anyone may repay on behalf of a borrower. Pulls `assets` from msg.sender.
    function repay(MarketParams memory marketParams, uint256 assets, uint256 shares, address onBehalf, bytes memory data)
        external
        returns (uint256 assetsRepaid, uint256 sharesRepaid);
}

interface IMorphoIrm {
    function borrowRateView(MarketParams memory marketParams, MorphoMarket memory market) external view returns (uint256);
}

interface IMorphoOracle {
    /// @dev Price of 1 collateral token quoted in loan tokens, scaled by 1e36 (adjusted for both decimals).
    function price() external view returns (uint256);
}
