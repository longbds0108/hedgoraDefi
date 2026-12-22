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

/// @title ArcStipendSender
/// @notice Sends native value to a recipient with a gas limit on the call, so the probe can ask whether the
///         recipient's receive() finishes within 2,300 gas. A transaction cannot itself be limited to 2,300 gas
///         (21,000 intrinsic), so the limit is set here. Probe only. Three ways to send:
///         - `send`: `call{value, gas: 2300}`. The recipient gets 2,300 forwarded plus the 2,300 stipend (4,600).
///         - `sendStipend`: `call{value, gas: 0}`. The recipient gets exactly the 2,300 stipend, as `send`/`transfer` do.
///         - `sendTransfer`: `transfer`. Same 2,300 as `sendStipend`, but reverts when the recipient fails.
///         `send` and `sendStipend` never revert on a failed call; they return and emit `ok`, so the result is recorded.
contract ArcStipendSender {
    event Sent(address indexed to, uint256 value, bool ok);

    function send(address payable to) external payable returns (bool ok) {
        (ok, ) = to.call{value: msg.value, gas: 2300}("");
        emit Sent(to, msg.value, ok);
    }

    function sendStipend(address payable to) external payable returns (bool ok) {
        (ok, ) = to.call{value: msg.value, gas: 0}("");
        emit Sent(to, msg.value, ok);
    }

    function sendTransfer(address payable to) external payable {
        to.transfer(msg.value);
    }
}
