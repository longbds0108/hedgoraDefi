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

/// @dev Feed getters of Morpho's MorphoChainlinkOracleV2 (morpho-org/morpho-blue-oracles,
///      src/morpho-chainlink/MorphoChainlinkOracleV2.sol): the Chainlink-compatible feeds whose answers make price().
///      An unused slot returns address(0). Checked on Arc Mainnet on 2026-12-09: the cirBTC/USDC market's oracle
///      0x2AA87fF48933Ce6aBA240BEE916Fc2e6Ec1e51Ab returns BASE_FEED_1 = 0x7777547914e03BCbB04Ae034942765a0dbb26aE3
///      and address(0) for the other three.
interface IMorphoChainlinkOracleV2 {
    function BASE_FEED_1() external view returns (address);
    function BASE_FEED_2() external view returns (address);
    function QUOTE_FEED_1() external view returns (address);
    function QUOTE_FEED_2() external view returns (address);
}
