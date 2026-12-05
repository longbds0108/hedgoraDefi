// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @notice One adapter per lending market. Hedgora's core contracts only talk to markets through this interface.
interface ILendingAdapter {
    struct PositionState {
        address owner; // borrower who owns the position
        address debtToken; // asset the position borrowed (USDC or EURC)
        uint256 debt; // outstanding debt, debt-token base units
        uint256 collateralValue; // collateral value quoted in the debt token, base units
        uint256 lt; // liquidation threshold, WAD (0.8e18 = 80%)
        uint256 priceUpdatedAt; // timestamp of the oracle price used for collateralValue
    }

    function positionState(bytes32 positionId) external view returns (PositionState memory);

    /// @notice Repays `amount` of the position's debt. Pulls exactly `amount` of the debt token from msg.sender.
    function repay(bytes32 positionId, uint256 amount) external;
}
