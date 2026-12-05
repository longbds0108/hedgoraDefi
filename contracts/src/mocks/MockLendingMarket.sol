// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20, IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {AggregatorV3Interface} from "../interfaces/AggregatorV3Interface.sol";

/// @notice TESTNET MOCK. Minimal single-collateral lending market used to rehearse protection end to end.
/// No interest, no liquidations. Clearly labelled; never presented as a real protocol.
contract MockLendingMarket {
    using SafeERC20 for IERC20;

    uint256 internal constant WAD = 1e18;

    IERC20 public immutable collateralToken;
    IERC20 public immutable debtToken;
    AggregatorV3Interface public immutable feed; // collateral price quoted in the debt asset
    uint256 public immutable lt; // WAD
    uint256 private immutable _scaleNum; // 10^debtDecimals
    uint256 private immutable _scaleDen; // 10^collateralDecimals * 10^feedDecimals

    mapping(address => uint256) public collateralOf;
    mapping(address => uint256) public debtOf;

    event Supplied(address indexed by, uint256 amount);
    event CollateralDeposited(address indexed user, uint256 amount);
    event CollateralWithdrawn(address indexed user, uint256 amount);
    event Borrowed(address indexed user, uint256 amount);
    event Repaid(address indexed user, address indexed payer, uint256 amount);

    error Unhealthy();
    error InsufficientLiquidity();
    error RepayTooLarge();

    constructor(IERC20Metadata collateral_, IERC20Metadata debt_, AggregatorV3Interface feed_, uint256 lt_) {
        require(lt_ > 0 && lt_ < WAD, "bad lt");
        collateralToken = collateral_;
        debtToken = debt_;
        feed = feed_;
        lt = lt_;
        _scaleNum = 10 ** debt_.decimals();
        _scaleDen = 10 ** (uint256(collateral_.decimals()) + feed_.decimals());
    }

    /// @notice Adds lending liquidity (testnet funding, no yield).
    function supply(uint256 amount) external {
        debtToken.safeTransferFrom(msg.sender, address(this), amount);
        emit Supplied(msg.sender, amount);
    }

    function depositCollateral(uint256 amount) external {
        collateralToken.safeTransferFrom(msg.sender, address(this), amount);
        collateralOf[msg.sender] += amount;
        emit CollateralDeposited(msg.sender, amount);
    }

    function withdrawCollateral(uint256 amount) external {
        collateralOf[msg.sender] -= amount;
        if (!_healthy(msg.sender)) revert Unhealthy();
        collateralToken.safeTransfer(msg.sender, amount);
        emit CollateralWithdrawn(msg.sender, amount);
    }

    function borrow(uint256 amount) external {
        if (debtToken.balanceOf(address(this)) < amount) revert InsufficientLiquidity();
        debtOf[msg.sender] += amount;
        if (!_healthy(msg.sender)) revert Unhealthy();
        debtToken.safeTransfer(msg.sender, amount);
        emit Borrowed(msg.sender, amount);
    }

    /// @notice Anyone may repay on behalf of `user`; funds are pulled from msg.sender.
    function repay(address user, uint256 amount) external {
        if (amount > debtOf[user]) revert RepayTooLarge();
        debtToken.safeTransferFrom(msg.sender, address(this), amount);
        debtOf[user] -= amount;
        emit Repaid(user, msg.sender, amount);
    }

    /// @notice Collateral value in debt-token base units, and the price timestamp used.
    function collateralValue(address user) public view returns (uint256 value, uint256 updatedAt) {
        (, int256 answer,, uint256 ts,) = feed.latestRoundData();
        require(answer > 0, "bad price");
        value = (collateralOf[user] * uint256(answer) * _scaleNum) / _scaleDen;
        updatedAt = ts;
    }

    function healthFactor(address user) external view returns (uint256) {
        uint256 d = debtOf[user];
        if (d == 0) return type(uint256).max;
        (uint256 v,) = collateralValue(user);
        return (v * lt) / d;
    }

    function _healthy(address user) internal view returns (bool) {
        uint256 d = debtOf[user];
        if (d == 0) return true;
        (uint256 v,) = collateralValue(user);
        return (v * lt) / d >= WAD;
    }
}
