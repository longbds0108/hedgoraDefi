// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {ILendingAdapter} from "./interfaces/ILendingAdapter.sol";

/// @title RepayExecutor
/// @notice Performs one repayment atomically and verifies it on the market. Holds no funds between calls.
contract RepayExecutor is ReentrancyGuard {
    using SafeERC20 for IERC20;

    address public immutable manager;
    /// @notice Share-based markets round the debt in their own favour: on the Aave V4 Main Spoke (Ethereum fork test)
    ///         a 4,995 USDC repayment lowered the debt by 4,995 USDC minus 1 base unit. The debt may therefore fall by
    ///         up to this many base units less than the amount. Every unit still left the reserve for the debt.
    uint256 public constant ROUNDING_ALLOWANCE = 2;

    error NotManager();
    error RepayNotApplied(uint256 debtBefore, uint256 debtAfter, uint256 amount);
    error FundsLeftOver();
    error ZeroManager();

    constructor(address manager_) {
        if (manager_ == address(0)) revert ZeroManager();
        manager = manager_;
    }

    /// @return debtAfter outstanding debt after the repayment
    function repay(ILendingAdapter adapter, bytes32 positionId, address token, uint256 amount)
        external
        nonReentrant
        returns (uint256 debtAfter)
    {
        if (msg.sender != manager) revert NotManager();
        IERC20 t = IERC20(token);
        uint256 debtBefore = adapter.positionState(positionId).debt;
        uint256 balBefore = t.balanceOf(address(this));

        t.forceApprove(address(adapter), amount);
        adapter.repay(positionId, amount);
        t.forceApprove(address(adapter), 0);

        // The adapter must have taken exactly `amount`, and the market debt must have dropped by `amount`
        // (less at most ROUNDING_ALLOWANCE base units of market rounding).
        // slither-disable-next-line reentrancy-balance (adapter allowance is exactly amount; tokens pushed back make this revert; test: TipEconomics mode 3)
        if (balBefore - t.balanceOf(address(this)) != amount) revert FundsLeftOver();
        debtAfter = adapter.positionState(positionId).debt;
        if (debtAfter > debtBefore || debtBefore - debtAfter + ROUNDING_ALLOWANCE < amount) {
            revert RepayNotApplied(debtBefore, debtAfter, amount);
        }
    }
}
