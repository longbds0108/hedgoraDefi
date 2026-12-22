// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {ArcProbeReceiver, ArcStipendSender} from "./helpers/ArcProbe.sol";

/// @notice Recipient whose receive() does nothing. Needs no gas beyond the call itself.
contract ArcEmptyReceiver {
    receive() external payable {}
}

/// @notice Reference points for the 2,300-gas probe (b1 in bench/arc-usdc-duality.mjs). These tests run on the EVM
///         rules of Foundry, not on Arc. They show what the stipend does on standard EVM, so the Arc run has a baseline.
///         They do not tell the three sender variants apart: `send` gives the recipient 2,300 more gas than the other
///         two. Only a receive() that needs between 2,300 and 4,600 gas would separate them, and no receive() here does.
contract ArcStipendTest is Test {
    ArcStipendSender internal sender;
    uint256 internal constant VALUE = 1e12; // one ERC-20 base unit worth of native

    function setUp() public {
        sender = new ArcStipendSender();
        vm.deal(address(this), 10 ether);
    }

    // receive() that writes storage (ArcProbeReceiver: calls++, lastValue, event). The first SSTORE alone costs more
    // than 2,300 gas, so each variant must report a failed call and leave the recipient empty.

    function test_Send2300_StorageReceive_Fails() public {
        ArcProbeReceiver rx = new ArcProbeReceiver();
        bool ok = sender.send{value: VALUE}(payable(address(rx)));
        assertFalse(ok, "receive() with storage writes must not finish in 2,300 gas");
        assertEq(rx.calls(), 0);
        assertEq(address(rx).balance, 0);
        assertEq(address(sender).balance, VALUE, "a failed call keeps the value in the sender");
    }

    function test_SendStipend_StorageReceive_Fails() public {
        ArcProbeReceiver rx = new ArcProbeReceiver();
        bool ok = sender.sendStipend{value: VALUE}(payable(address(rx)));
        assertFalse(ok);
        assertEq(rx.calls(), 0);
        assertEq(address(rx).balance, 0);
    }

    function test_SendTransfer_StorageReceive_Reverts() public {
        ArcProbeReceiver rx = new ArcProbeReceiver();
        vm.expectRevert();
        sender.sendTransfer{value: VALUE}(payable(address(rx)));
        assertEq(rx.calls(), 0);
    }

    // Empty receive(): every variant must succeed and deliver the value.

    function test_Send2300_EmptyReceive_Succeeds() public {
        ArcEmptyReceiver rx = new ArcEmptyReceiver();
        bool ok = sender.send{value: VALUE}(payable(address(rx)));
        assertTrue(ok);
        assertEq(address(rx).balance, VALUE);
        assertEq(address(sender).balance, 0);
    }

    function test_SendStipend_EmptyReceive_Succeeds() public {
        ArcEmptyReceiver rx = new ArcEmptyReceiver();
        bool ok = sender.sendStipend{value: VALUE}(payable(address(rx)));
        assertTrue(ok);
        assertEq(address(rx).balance, VALUE);
    }

    function test_SendTransfer_EmptyReceive_Succeeds() public {
        ArcEmptyReceiver rx = new ArcEmptyReceiver();
        sender.sendTransfer{value: VALUE}(payable(address(rx)));
        assertEq(address(rx).balance, VALUE);
    }
}
