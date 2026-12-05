// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {AggregatorV3Interface} from "../interfaces/AggregatorV3Interface.sol";

/// @notice TESTNET MOCK. Price controlled by its owner to rehearse price drops. Not an oracle.
contract MockPriceFeed is AggregatorV3Interface, Ownable {
    uint8 public immutable override decimals;
    int256 private _answer;
    uint256 private _updatedAt;
    uint80 private _round;

    event PriceSet(int256 answer, uint256 updatedAt);

    constructor(uint8 decimals_, int256 initialAnswer) Ownable(msg.sender) {
        decimals = decimals_;
        _set(initialAnswer);
    }

    function setPrice(int256 answer) external onlyOwner {
        _set(answer);
    }

    function _set(int256 answer) private {
        require(answer > 0, "price <= 0");
        _answer = answer;
        _updatedAt = block.timestamp;
        _round++;
        emit PriceSet(answer, block.timestamp);
    }

    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        return (_round, _answer, _updatedAt, _updatedAt, _round);
    }
}
