// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @notice The subset of an Aave V4 Spoke used by AaveV4Adapter. Signatures and struct layouts follow the official
///         aave/aave-v4 repository (src/spoke/interfaces/ISpoke.sol). Declared
///         here, not copied (Aave V4 is BUSL-1.1). Ethereum Main Spoke: 0x94e7A5dCbE816e498b89aB752661904E2F56c485.
interface IAaveV4Spoke {
    struct Reserve {
        address underlying;
        address hub;
        uint16 assetId;
        uint8 decimals;
        uint24 collateralRisk;
        uint8 flags;
        uint32 dynamicConfigKey;
    }

    /// @dev healthFactor and avgCollateralFactor in WAD; healthFactor is type(uint256).max without debt.
    struct UserAccountData {
        uint256 riskPremium;
        uint256 avgCollateralFactor;
        uint256 healthFactor;
        uint256 totalCollateralValue;
        uint256 totalDebtValueRay;
        uint256 activeCollateralCount;
        uint256 borrowCount;
    }

    /// @dev Pulls the asset from msg.sender. Caller must be `onBehalfOf` or an approved, active position manager.
    function repay(uint256 reserveId, uint256 amount, address onBehalfOf) external returns (uint256, uint256);
    function getReserve(uint256 reserveId) external view returns (Reserve memory);
    function getUserTotalDebt(uint256 reserveId, address user) external view returns (uint256);
    function getUserAccountData(address user) external view returns (UserAccountData memory);
    function isPositionManager(address user, address positionManager) external view returns (bool);
    function isPositionManagerActive(address positionManager) external view returns (bool);
    function ORACLE() external view returns (address);
}
