// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20, IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {AggregatorV3Interface} from "../interfaces/AggregatorV3Interface.sol";

/// @notice TESTNET MOCK. Minimal single-collateral lending market used to rehearse protection end to end, with
///         simple interest and liquidations so that a protected and an unprotected position can be compared.
///         Clearly labelled; never presented as a real protocol.
///
/// Interest: one borrow rate per second (WAD), set by the owner up to MAX_BORROW_RATE_PER_SECOND (100 % a year).
///   borrowIndex grows linearly between accruals: index' = index + index * rate * elapsed / 1e18.
///   A borrower's debt is stored with the index at which it was last settled and read as
///   debt * currentIndex / userIndex, rounded up. accrue() runs at the start of every state-changing function, and
///   debtOf() returns the debt with interest to the current block, so a view read and a repayment in the same block
///   agree exactly.
///
/// Liquidation: anyone may call liquidate(user, repayAmount) while the user's HF < 1, where
///   HF = collateralValue * lt / debt (the same formula Hedgora's ProtectionManager uses).
///   repayAmount <= debt * CLOSE_FACTOR (rounded up). The liquidator receives collateral worth
///   repayAmount * (1 + LIQUIDATION_BONUS) at the feed price, rounded down and never more than the user holds.
contract MockLendingMarket is Ownable {
    using SafeERC20 for IERC20;

    uint256 internal constant WAD = 1e18;
    /// @notice Highest borrow rate the owner may set: 100 % simple interest a year (1e18 / 365 days, rounded down).
    uint256 public constant MAX_BORROW_RATE_PER_SECOND = 31_709_791_983;
    /// @notice Share of the debt one liquidation may repay.
    uint256 public constant CLOSE_FACTOR = 0.5e18;
    /// @notice Extra collateral value the liquidator receives on top of the repaid debt.
    uint256 public constant LIQUIDATION_BONUS = 0.05e18;

    IERC20 public immutable collateralToken;
    IERC20 public immutable debtToken;
    AggregatorV3Interface public immutable feed; // collateral price quoted in the debt asset
    uint256 public immutable lt; // WAD
    uint256 private immutable _scaleNum; // 10^debtDecimals
    uint256 private immutable _scaleDen; // 10^collateralDecimals * 10^feedDecimals

    uint256 public borrowRatePerSecond; // WAD
    uint256 public borrowIndex = WAD; // index at lastAccrual
    uint256 public lastAccrual;

    mapping(address => uint256) public collateralOf;
    mapping(address => uint256) private _debt; // debt at _userIndex
    mapping(address => uint256) private _userIndex;
    uint256 private _totalDebt; // total debt at borrowIndex

    event Supplied(address indexed by, uint256 amount);
    event CollateralDeposited(address indexed user, uint256 amount);
    event CollateralWithdrawn(address indexed user, uint256 amount);
    event Borrowed(address indexed user, uint256 amount);
    event Repaid(address indexed user, address indexed payer, uint256 amount);
    event BorrowRateSet(uint256 ratePerSecond);
    event Liquidated(
        address indexed user, address indexed liquidator, uint256 repaid, uint256 collateralSeized, uint256 hfBefore
    );

    error Unhealthy();
    error InsufficientLiquidity();
    error RepayTooLarge();
    error RateTooHigh();
    error ZeroAmount();
    error BadPrice();
    error NotLiquidatable(uint256 hf);

    constructor(IERC20Metadata collateral_, IERC20Metadata debt_, AggregatorV3Interface feed_, uint256 lt_)
        Ownable(msg.sender)
    {
        require(lt_ > 0 && lt_ < WAD, "bad lt");
        collateralToken = collateral_;
        debtToken = debt_;
        feed = feed_;
        lt = lt_;
        _scaleNum = 10 ** debt_.decimals();
        _scaleDen = 10 ** (uint256(collateral_.decimals()) + feed_.decimals());
        lastAccrual = block.timestamp;
    }

    // ---------------------------------------------------------------- admin

    /// @notice Sets the borrow rate after accruing interest at the old rate up to now.
    function setBorrowRate(uint256 ratePerSecond) external onlyOwner {
        if (ratePerSecond > MAX_BORROW_RATE_PER_SECOND) revert RateTooHigh();
        accrue();
        borrowRatePerSecond = ratePerSecond;
        emit BorrowRateSet(ratePerSecond);
    }

    // ---------------------------------------------------------------- interest

    /// @notice Brings borrowIndex and total debt up to the current block. Anyone may call it.
    function accrue() public {
        uint256 idx = currentBorrowIndex();
        if (idx != borrowIndex) {
            _totalDebt = _ceilDiv(_totalDebt * idx, borrowIndex);
            borrowIndex = idx;
        }
        lastAccrual = block.timestamp;
    }

    /// @notice borrowIndex as accrue() would set it now.
    function currentBorrowIndex() public view returns (uint256) {
        uint256 elapsed = block.timestamp - lastAccrual;
        if (elapsed == 0 || borrowRatePerSecond == 0) return borrowIndex;
        return borrowIndex + (borrowIndex * borrowRatePerSecond * elapsed) / WAD;
    }

    /// @notice The user's debt with interest to the current block, in debt-token base units (rounded up).
    function debtOf(address user) public view returns (uint256) {
        uint256 d = _debt[user];
        if (d == 0) return 0;
        return _ceilDiv(d * currentBorrowIndex(), _userIndex[user]);
    }

    /// @notice Total debt of all borrowers with interest to the current block. Rounded per accrual, so it can differ
    ///         from the sum of debtOf by a few base units.
    function totalDebt() external view returns (uint256) {
        if (_totalDebt == 0) return 0;
        return _ceilDiv(_totalDebt * currentBorrowIndex(), borrowIndex);
    }

    // ---------------------------------------------------------------- user actions

    /// @notice Adds lending liquidity (testnet funding, no yield).
    function supply(uint256 amount) external {
        accrue();
        debtToken.safeTransferFrom(msg.sender, address(this), amount);
        emit Supplied(msg.sender, amount);
    }

    function depositCollateral(uint256 amount) external {
        accrue();
        collateralToken.safeTransferFrom(msg.sender, address(this), amount);
        collateralOf[msg.sender] += amount;
        emit CollateralDeposited(msg.sender, amount);
    }

    function withdrawCollateral(uint256 amount) external {
        accrue();
        collateralOf[msg.sender] -= amount;
        if (!_healthy(msg.sender)) revert Unhealthy();
        collateralToken.safeTransfer(msg.sender, amount);
        emit CollateralWithdrawn(msg.sender, amount);
    }

    function borrow(uint256 amount) external {
        accrue();
        if (debtToken.balanceOf(address(this)) < amount) revert InsufficientLiquidity();
        _settle(msg.sender);
        _debt[msg.sender] += amount;
        _totalDebt += amount;
        if (!_healthy(msg.sender)) revert Unhealthy();
        debtToken.safeTransfer(msg.sender, amount);
        emit Borrowed(msg.sender, amount);
    }

    /// @notice Anyone may repay on behalf of `user`; funds are pulled from msg.sender. Lowers the debt by exactly `amount`.
    function repay(address user, uint256 amount) external {
        accrue();
        _settle(user);
        if (amount > _debt[user]) revert RepayTooLarge();
        _debt[user] -= amount;
        _totalDebt = _subFloor(_totalDebt, amount);
        debtToken.safeTransferFrom(msg.sender, address(this), amount);
        emit Repaid(user, msg.sender, amount);
    }

    /// @notice Repays up to CLOSE_FACTOR of an unhealthy position's debt and takes its collateral plus the bonus.
    /// @return seized collateral sent to the caller, collateral-token base units
    function liquidate(address user, uint256 repayAmount) external returns (uint256 seized) {
        if (repayAmount == 0) revert ZeroAmount();
        accrue();
        _settle(user);
        uint256 hf;
        uint256 maxRepay;
        (seized, hf, maxRepay) = _liquidation(user, _debt[user], repayAmount);
        if (hf >= WAD) revert NotLiquidatable(hf);
        if (repayAmount > maxRepay) revert RepayTooLarge();

        _debt[user] -= repayAmount;
        _totalDebt = _subFloor(_totalDebt, repayAmount);
        collateralOf[user] -= seized;

        debtToken.safeTransferFrom(msg.sender, address(this), repayAmount);
        collateralToken.safeTransfer(msg.sender, seized);
        emit Liquidated(user, msg.sender, repayAmount, seized, hf);
    }

    // ---------------------------------------------------------------- views

    /// @notice Collateral value in debt-token base units, and the price timestamp used.
    function collateralValue(address user) public view returns (uint256 value, uint256 updatedAt) {
        (uint256 price, uint256 ts) = _price();
        value = (collateralOf[user] * price * _scaleNum) / _scaleDen;
        updatedAt = ts;
    }

    function healthFactor(address user) external view returns (uint256) {
        return _hf(user, debtOf(user));
    }

    /// @notice What liquidate(user, repayAmount) would do now: collateral seized, HF before, and the most it may repay
    ///         (0 when the position is not liquidatable).
    function previewLiquidation(address user, uint256 repayAmount)
        external
        view
        returns (uint256 seized, uint256 hf, uint256 maxRepay)
    {
        (seized, hf, maxRepay) = _liquidation(user, debtOf(user), repayAmount);
        if (hf >= WAD) maxRepay = 0;
    }

    // ---------------------------------------------------------------- internals

    function _liquidation(address user, uint256 debt, uint256 repayAmount)
        internal
        view
        returns (uint256 seized, uint256 hf, uint256 maxRepay)
    {
        hf = _hf(user, debt);
        maxRepay = _ceilDiv(debt * CLOSE_FACTOR, WAD);
        (uint256 price,) = _price();
        // collateral = value * 10^(collDec + feedDec) / (price * 10^debtDec), rounded down (in the market's favour)
        uint256 value = (repayAmount * (WAD + LIQUIDATION_BONUS)) / WAD;
        seized = (value * _scaleDen) / (price * _scaleNum);
        uint256 held = collateralOf[user];
        if (seized > held) seized = held;
    }

    /// @dev Stores the user's debt with interest to borrowIndex. Call after accrue().
    function _settle(address user) internal {
        uint256 d = _debt[user];
        if (d != 0) _debt[user] = _ceilDiv(d * borrowIndex, _userIndex[user]);
        _userIndex[user] = borrowIndex;
    }

    function _price() internal view returns (uint256 price, uint256 updatedAt) {
        (, int256 answer,, uint256 ts,) = feed.latestRoundData();
        if (answer <= 0) revert BadPrice();
        return (uint256(answer), ts);
    }

    function _hf(address user, uint256 debt) internal view returns (uint256) {
        if (debt == 0) return type(uint256).max;
        (uint256 v,) = collateralValue(user);
        return (v * lt) / debt;
    }

    function _healthy(address user) internal view returns (bool) {
        return _hf(user, debtOf(user)) >= WAD;
    }

    function _ceilDiv(uint256 a, uint256 b) private pure returns (uint256) {
        return a == 0 ? 0 : (a - 1) / b + 1;
    }

    function _subFloor(uint256 a, uint256 b) private pure returns (uint256) {
        return a > b ? a - b : 0;
    }
}
