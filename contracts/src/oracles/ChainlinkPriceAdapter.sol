// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {AggregatorV3Interface} from "../interfaces/AggregatorV3Interface.sol";

/// @title ChainlinkPriceAdapter
/// @notice One Chainlink data feed exposed as a Chainlink-style price feed, scaled to the decimals of the feed it is
///         compared with. ProtectionManager reads it as the fallback source when the primary (Pyth Pro) is stale or
///         unreadable. Not deployed on Arc Testnet yet: no Chainlink feed address for Arc Testnet is verified (see
///         docs/SOURCES.md, "Chainlink on Arc Testnet"). The adapter takes the address once a feed is verified.
/// @dev    Read-only and without an owner: there is no setter, no admin, no upgrade path, and the source and the decimals
///         are fixed at deployment. Each read forwards the answer after four checks: the answer is positive, updatedAt is
///         not zero, updatedAt is not in the future, and the round is complete (answeredInRound >= roundId). A failed
///         check reverts, so no caller can use a bad answer. The scaled answer must stay positive too.
///         Freshness is not checked here: the age limit is ProtectionManager's (maxOracleAge).
contract ChainlinkPriceAdapter is AggregatorV3Interface {
    /// @notice The Chainlink feed this adapter forwards (e.g. a BTC/USD data feed, once verified for the network).
    AggregatorV3Interface public immutable source;
    /// @notice Human-readable name, e.g. "CIRBTC/USD (Chainlink)".
    string public description;
    /// @dev Decimals this adapter reports: the decimals of the feed it is compared with (8 on Arc Testnet).
    uint8 private immutable _decimals;
    /// @dev 10 ** (source decimals - _decimals): the divisor applied to each answer.
    int256 private immutable _divisor;

    error InvalidPrice(int256 answer);
    error ZeroTimestamp();
    error FutureTimestamp(uint256 updatedAt);
    error RoundIncomplete(uint80 roundId, uint80 answeredInRound);
    error InvalidDecimals(uint8 sourceDecimals, uint8 adapterDecimals);

    constructor(AggregatorV3Interface source_, string memory description_, uint8 decimals_) {
        require(address(source_) != address(0), "source");
        uint8 sourceDecimals = source_.decimals();
        // Only a reduction is allowed: the adapter never invents precision the source does not have.
        if (decimals_ > sourceDecimals) revert InvalidDecimals(sourceDecimals, decimals_);
        source = source_;
        description = description_;
        _decimals = decimals_;
        _divisor = int256(10 ** (uint256(sourceDecimals) - uint256(decimals_)));
    }

    function decimals() external view returns (uint8) {
        return _decimals;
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
        if (answeredInRound < roundId) revert RoundIncomplete(roundId, answeredInRound);
        answer = answer / _divisor;
        if (answer <= 0) revert InvalidPrice(answer);
    }
}
