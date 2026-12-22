// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {AggregatorV3Interface} from "../interfaces/AggregatorV3Interface.sol";

/// @title ChroniclePriceAdapter
/// @notice One Chronicle feed (Scribe) exposed as a Chainlink-style price feed. Lending markets price collateral
///         through it, and ProtectionManager reads it as the primary source of the two-source check.
/// @dev    Read-only and without an owner: there is no setter, no admin, no upgrade path, and the source is fixed at
///         deployment. Each read forwards the Chronicle answer after three checks: the answer is positive, updatedAt
///         is not zero, and updatedAt is not in the future. A failed check reverts, so no caller can use a bad answer.
///         Freshness is not checked here: the age limit is ProtectionManager's (maxOracleAge), which also sees the
///         timestamp this adapter returns.
/// @dev    Chronicle reads are whitelisted per caller (`tolled(address)`). The adapter address must be whitelisted on
///         the feed (SelfKisser `selfKiss(oracle, adapter)`) before any read succeeds; an unwhitelisted read reverts
///         with Chronicle's NotTolled error, which this adapter does not hide.
contract ChroniclePriceAdapter is AggregatorV3Interface {
    /// @notice The Chronicle feed this adapter forwards (e.g. Chronicle_CIRBTC_USD_1 on Arc Testnet).
    AggregatorV3Interface public immutable source;
    /// @notice Human-readable name, e.g. "CIRBTC/USD (Chronicle)".
    string public description;

    error InvalidPrice(int256 answer);
    error ZeroTimestamp();
    error FutureTimestamp(uint256 updatedAt);

    constructor(AggregatorV3Interface source_, string memory description_) {
        require(address(source_) != address(0), "source");
        source = source_;
        description = description_;
    }

    function decimals() external view returns (uint8) {
        return source.decimals();
    }

    function latestRoundData()
        external
        view
        returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)
    {
        (roundId, answer, startedAt, updatedAt, answeredInRound) = source.latestRoundData();
        if (answer <= 0) revert InvalidPrice(answer);
        if (updatedAt == 0) revert ZeroTimestamp();
        if (updatedAt > block.timestamp) revert FutureTimestamp(updatedAt);
    }
}
