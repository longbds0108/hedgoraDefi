// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {AggregatorV3Interface} from "../interfaces/AggregatorV3Interface.sol";
import {IPriceUpdatable} from "../interfaces/IPriceUpdatable.sol";
import {IStork, StorkStructs} from "./IStork.sol";

/// @title StorkPriceAdapter
/// @notice One Stork feed exposed as a Chainlink-style price feed, plus an in-transaction update path.
///         `updatePrice(data)` takes one signed Stork update (as served by Stork's REST API), and hands it to the Stork
///         contract, which verifies the signature before storing it. `latestRoundData` then returns the stored value
///         and its publish time, so the reader's own staleness check (ProtectionManager.maxOracleAge) still applies.
/// @dev    Stork values carry 18 decimals. An update for another feed is refused. An update that is not fresher than
///         the stored value is skipped instead of reverting, so two executors racing with the same update do not fail
///         on the oracle; the fee sent with a skipped update stays here (Stork's fee is 1 wei on Arc Testnet).
contract StorkPriceAdapter is AggregatorV3Interface, IPriceUpdatable {
    IStork public immutable stork;
    bytes32 public immutable feedId;
    string public description;

    event PriceUpdated(bytes32 indexed feedId, uint64 timestampNs, int192 value);
    event PriceUpdateSkipped(bytes32 indexed feedId, uint64 timestampNs, uint64 storedTimestampNs);

    error WrongFeed(bytes32 expected, bytes32 got);
    error OneUpdateOnly();
    error InvalidPrice();

    constructor(IStork stork_, string memory assetId) {
        stork = stork_;
        feedId = keccak256(bytes(assetId));
        description = assetId;
    }

    function decimals() external pure returns (uint8) {
        return 18;
    }

    function latestRoundData() external view returns (uint80, int256 answer, uint256 startedAt, uint256 updatedAt, uint80) {
        StorkStructs.TemporalNumericValue memory v = stork.getTemporalNumericValueUnsafeV1(feedId);
        if (v.quantizedValue <= 0) revert InvalidPrice();
        updatedAt = v.timestampNs / 1e9;
        return (0, int256(v.quantizedValue), updatedAt, updatedAt, 0);
    }

    /// @param data abi.encode(StorkStructs.TemporalNumericValueInput[]) with exactly one entry for this feed
    function updatePrice(bytes calldata data) external payable {
        StorkStructs.TemporalNumericValueInput[] memory inputs = abi.decode(data, (StorkStructs.TemporalNumericValueInput[]));
        if (inputs.length != 1) revert OneUpdateOnly();
        if (inputs[0].id != feedId) revert WrongFeed(feedId, inputs[0].id);
        uint64 ts = inputs[0].temporalNumericValue.timestampNs;
        try stork.getTemporalNumericValueUnsafeV1(feedId) returns (StorkStructs.TemporalNumericValue memory stored) {
            if (stored.timestampNs >= ts) {
                emit PriceUpdateSkipped(feedId, ts, stored.timestampNs);
                return;
            }
        } catch {} // never written: the update is the first value
        stork.updateTemporalNumericValuesV1{value: msg.value}(inputs); // reverts InvalidSignature on a bad signature
        emit PriceUpdated(feedId, ts, inputs[0].temporalNumericValue.quantizedValue);
    }
}
