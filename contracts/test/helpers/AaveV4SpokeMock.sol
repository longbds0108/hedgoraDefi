// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IAaveV4Spoke} from "../../src/adapters/external/IAaveV4Spoke.sol";

/// @dev Test double with the Aave V4 Spoke rules the adapter relies on: repay pulls from msg.sender, the caller must be
///      the borrower or an approved AND active position manager, repay is capped at the debt, health factor =
///      collateral value * avg collateral factor / total debt value (WAD), type(uint256).max without debt.
///      Debt assets are priced at 1 value unit per token unit; collateral value is set directly by the test.
///      The mainnet fork test runs the adapter against the real Ethereum Main Spoke.
contract AaveV4SpokeMock {
    error NotAuthorized();

    mapping(uint256 => address) public underlying;
    mapping(uint256 => mapping(address => uint256)) public debtOf;
    mapping(address => uint256) public collateralValue; // in debt-token units, summed over collateral
    mapping(address => uint256) public collateralFactor; // WAD
    mapping(address => mapping(address => bool)) public approval;
    mapping(address => bool) public active;
    uint256[] internal _reserves;

    function addReserve(uint256 id, address token) external {
        underlying[id] = token;
        _reserves.push(id);
    }

    function setAccount(address user, uint256 cv, uint256 cf) external {
        collateralValue[user] = cv;
        collateralFactor[user] = cf;
    }

    function setDebt(uint256 id, address user, uint256 d) external {
        debtOf[id][user] = d;
    }

    function updatePositionManager(address pm, bool on) external {
        active[pm] = on;
    }

    function setUserPositionManager(address pm, bool on) external {
        approval[msg.sender][pm] = on;
    }

    function isPositionManager(address user, address pm) external view returns (bool) {
        return approval[user][pm];
    }

    function isPositionManagerActive(address pm) external view returns (bool) {
        return active[pm];
    }

    function getReserve(uint256 id) external view returns (IAaveV4Spoke.Reserve memory r) {
        r.underlying = underlying[id];
        r.decimals = 6;
    }

    function getUserTotalDebt(uint256 id, address user) external view returns (uint256) {
        return debtOf[id][user];
    }

    function _totalDebt(address user) internal view returns (uint256 t) {
        for (uint256 i; i < _reserves.length; ++i) t += debtOf[_reserves[i]][user];
    }

    function getUserAccountData(address user) external view returns (IAaveV4Spoke.UserAccountData memory a) {
        uint256 d = _totalDebt(user);
        a.avgCollateralFactor = collateralFactor[user];
        a.totalCollateralValue = collateralValue[user];
        a.totalDebtValueRay = d * 1e27;
        a.healthFactor = d == 0 ? type(uint256).max : (collateralValue[user] * collateralFactor[user]) / d;
    }

    function repay(uint256 id, uint256 amount, address onBehalfOf) external returns (uint256, uint256) {
        if (msg.sender != onBehalfOf && !(approval[onBehalfOf][msg.sender] && active[msg.sender])) revert NotAuthorized();
        uint256 d = debtOf[id][onBehalfOf];
        uint256 paid = amount > d ? d : amount;
        IERC20(underlying[id]).transferFrom(msg.sender, address(this), paid);
        debtOf[id][onBehalfOf] = d - paid;
        return (paid, paid);
    }

    function ORACLE() external pure returns (address) {
        return address(0);
    }
}
