// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title ArcProbeReceiver
/// @notice Probe for the Arc USDC questions in docs/ARC_USDC_DUALITY.md section 1. Counts and logs every native value
///         it receives, so a test (or bench/arc-usdc-duality.mjs on Arc Testnet) can see whether a transfer reached
///         `receive()`, with how much gas, and how many wei arrived. Deployed only for probing. Never in production.
contract ArcProbeReceiver {
    uint256 public calls;
    uint256 public lastValue;
    event Received(address indexed from, uint256 value);

    receive() external payable {
        calls++;
        lastValue = msg.value;
        emit Received(msg.sender, msg.value);
    }
}

/// @title ArcProbeReverter
/// @notice Probe variant whose `receive()` always reverts. A native send to it must fail; an ERC-20 transfer to it must
///         not (if the token never calls the recipient's hooks).
contract ArcProbeReverter {
    receive() external payable {
        revert("probe: no native");
    }
}

/// @title ArcForceSender
/// @notice Forced native send: the constructor sends its whole balance to `to` with SELFDESTRUCT, which bypasses any
///         receive() on `to`. Under EIP-6780 this destroys the contract only when it is created in the same transaction,
///         which is how it is used here (bench/arc-usdc-duality.mjs). Probe only.
contract ArcForceSender {
    constructor(address payable to) payable {
        selfdestruct(to);
    }
}
