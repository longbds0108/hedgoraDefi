// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ILendingAdapter} from "../../src/interfaces/ILendingAdapter.sol";

/// Honest adapter whose position state the test sets directly: repay() takes the tokens and lowers the debt by
/// exactly the amount. Used to reach a final payoff below 2 units (collateral value close to 0).
contract SettableAdapter is ILendingAdapter {
    PositionState internal s;

    function set(PositionState memory s_) external {
        s = s_;
    }

    function positionState(bytes32) external view returns (PositionState memory) {
        return s;
    }

    function repay(bytes32, uint256 amount) external {
        IERC20(s.debtToken).transferFrom(msg.sender, address(this), amount);
        s.debt -= amount;
    }
}
