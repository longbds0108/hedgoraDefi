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
///         on the oracle. Only Stork's fee is paid to Stork; any value not used (including all of it when the update is
///         skipped) is sent back to the caller, so no ETH stays in this contract.
contract StorkPriceAdapter is AggregatorV3Interface, IPriceUpdatable {
    IStork public immutable stork;
    bytes32 public immutable feedId;
    string public description;

    event PriceUpdated(bytes32 indexed feedId, uint64 timestampNs, int192 value);
    event PriceUpdateSkipped(bytes32 indexed feedId, uint64 timestampNs, uint64 storedTimestampNs);

    error WrongFeed(bytes32 expected, bytes32 got);
    error OneUpdateOnly();
    error InvalidPrice();
    error RefundFailed();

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
                _refund(msg.sender, msg.value);
                return;
            }
        } catch {} // never written: the update is the first value
        // Pay exactly Stork's fee. A short payment is forwarded as is, so Stork reverts with its own InsufficientFee.
        uint256 fee = stork.getUpdateFeeV1(inputs);
        uint256 pay = msg.value < fee ? msg.value : fee;
        stork.updateTemporalNumericValuesV1{value: pay}(inputs); // reverts InvalidSignature on a bad signature
        _refund(msg.sender, msg.value - pay);
        emit PriceUpdated(feedId, ts, inputs[0].temporalNumericValue.quantizedValue);
    }

    function _refund(address to, uint256 amount) internal {
        if (amount == 0) return;
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert RefundFailed();
    }
}
