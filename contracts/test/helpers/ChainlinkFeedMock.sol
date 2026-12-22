// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {AggregatorV3Interface} from "../../src/interfaces/AggregatorV3Interface.sol";

/// @notice TEST ONLY. A Chainlink-style data feed whose round fields the test sets directly, so every edge case of
///         ChainlinkPriceAdapter (zero or negative answer, zero or future timestamp, incomplete round) can be reproduced.
///         Not deployed anywhere: Arc Testnet has no verified Chainlink feed (docs/SOURCES.md).
contract ChainlinkFeedMock is AggregatorV3Interface {
    uint8 public immutable override decimals;
    uint80 public roundId = 1;
    int256 public answer;
    uint256 public updatedAt;
    uint80 public answeredInRound = 1;

    constructor(uint8 decimals_) {
        decimals = decimals_;
    }

    /// @dev Sets a complete round (roundId == answeredInRound) with the given answer and timestamp.
    function set(int256 answer_, uint256 updatedAt_) external {
        answer = answer_;
        updatedAt = updatedAt_;
        answeredInRound = roundId;
    }

    /// @dev Sets the round ids, to build an incomplete round (answeredInRound < roundId).
    function setRound(uint80 roundId_, uint80 answeredInRound_) external {
        roundId = roundId_;
        answeredInRound = answeredInRound_;
    }

    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        return (roundId, answer, updatedAt, updatedAt, answeredInRound);
    }
}
