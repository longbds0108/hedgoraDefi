// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {AggregatorV3Interface} from "../interfaces/AggregatorV3Interface.sol";

/// @title ChroniclePriceAdapter
/// @notice One Chronicle feed (Scribe) exposed as a Chainlink-style price feed, scaled to the decimals of the feed it is
///         compared with. Lending markets price collateral through their own feed; ProtectionManager reads this adapter
///         as the reference of the two-source check. Chronicle answers in 18 decimals; the testnet price feeds answer in
///         8, and ProtectionManager refuses a pair with different decimals, so the adapter divides the answer down.
/// @dev    Read-only and without an owner: there is no setter, no admin, no upgrade path, and the source and the
///         decimals are fixed at deployment. Each read forwards the Chronicle answer after three checks: the answer is
///         positive, updatedAt is not zero, and updatedAt is not in the future. The scaled answer must stay positive
///         too (a truncation to zero reverts). A failed check reverts, so no caller can use a bad answer.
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
    /// @dev Decimals this adapter reports: the decimals of the feed it is compared with (8 on Arc Testnet).
    uint8 private immutable _decimals;
    /// @dev 10 ** (source decimals - _decimals): the divisor applied to each answer.
    int256 private immutable _divisor;

    error InvalidPrice(int256 answer);
    error ZeroTimestamp();
    error FutureTimestamp(uint256 updatedAt);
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
        answer = answer / _divisor;
        if (answer <= 0) revert InvalidPrice(answer);
    }
}
