// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {AggregatorV3Interface} from "../../src/interfaces/AggregatorV3Interface.sol";

/// @notice TEST ONLY. A Chronicle-like feed whose answer and timestamp the test sets directly, so every edge case
///         (zero, negative, missing or future timestamp, a reverting read) can be reproduced. Not deployed anywhere.
contract ChronicleFeedMock is AggregatorV3Interface {
    uint8 public immutable override decimals;
    int256 public answer;
    uint256 public updatedAt;
    bool public reverting;

    constructor(uint8 decimals_) {
        decimals = decimals_;
    }

    function set(int256 answer_, uint256 updatedAt_) external {
        answer = answer_;
        updatedAt = updatedAt_;
    }

    function setReverting(bool on) external {
        reverting = on;
    }

    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        require(!reverting, "NotTolled");
        return (1, answer, updatedAt, updatedAt, 1);
    }
}
