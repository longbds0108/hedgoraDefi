// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ILendingAdapter} from "../interfaces/ILendingAdapter.sol";
import {AggregatorV3Interface} from "../interfaces/AggregatorV3Interface.sol";
import {IAaveV4Spoke} from "./external/IAaveV4Spoke.sol";

/// @title AaveV4Adapter
/// @notice Connects one borrowed reserve of an Aave V4 Spoke to Hedgora. A position id is the borrower address.
///
///   debt            = Spoke.getUserTotalDebt(reserveId, user)          (drawn + premium, asset units)
///   lt              = the account's average collateral factor          (WAD)
///   collateralValue = healthFactor * debt / lt, so Hedgora's HF (collateralValue * lt / debt) equals the Spoke's own
///                     health factor. With a single borrowed reserve this is exactly the collateral value in debt
///                     units; with several, Hedgora's repay estimate toward the target is conservative (it assumes this
///                     reserve is all the debt) and the post-repay HF is still checked on the Spoke.
///   priceUpdatedAt  = the oldest updatedAt among `priceSources`, the Chainlink feeds under the Spoke's oracle for the
///                     collateral and debt reserves, passed at registration. Aave V4's own price sources expose only
///                     latestAnswer (no timestamp), checked on Ethereum mainnet on 2026-12-05.
///
/// Aave V4 only lets the borrower or an approved position manager repay on their behalf. The borrower must call
/// Spoke.setUserPositionManager(adapter, true), and the Spoke's governance must activate the adapter as a position
/// manager. `ready(user)` reports both.
/// @dev EXPERIMENTAL, not deployed: Aave V4 has no Arc deployment (see docs/SOURCES.md). Not in any v5 deployment
///      file. Reads and repays on an Aave V4 Spoke only; never used with real funds on Arc.
/// @dev Repay returns only what this call left over, measured as a balance delta. Any USDC the adapter already held
///      (a donation, for example) stays where it is. Forwarding the whole balance made a donation of one base unit
///      block every later repayment with FundsLeftOver (test/AaveV4Adapter.t.sol test_DonationBeforeExecution_...).
contract AaveV4Adapter is ILendingAdapter {
    using SafeERC20 for IERC20;

    IAaveV4Spoke public immutable spoke;
    uint256 public immutable reserveId;
    address public immutable debtToken;
    AggregatorV3Interface[] internal _sources;

    error BadPositionId();
    error NoPriceSources();
    error NotDeployer();
    error RescuerAlreadySet();
    error NotRescuer();
    error ZeroRescuer();
    event RescuerSet(address indexed rescuer);
    event Rescued(address indexed token, address indexed to, uint256 amount);

    /// @notice Deployer of this adapter, who names the rescuer once (setRescuer).
    address public immutable deployer = msg.sender;
    /// @notice Takes donated tokens back out of the adapter (rescue). Zero until the deployer sets it.
    address public rescuer;

    // TODO (owner decision, 2026-12-22): assert that priceSources_ match the Spoke's oracle feeds. Not done. The repo has no
    // official Aave V4 oracle ABI, and none is guessed. Add the assert only after taking the ABI from the official Aave V4
    // repository and verifying it on a fork test. See docs/THREAT_MODEL.md (residual risks).
    constructor(IAaveV4Spoke spoke_, uint256 reserveId_, AggregatorV3Interface[] memory priceSources_) {
        if (priceSources_.length == 0) revert NoPriceSources();
        spoke = spoke_;
        reserveId = reserveId_;
        debtToken = spoke_.getReserve(reserveId_).underlying;
        _sources = priceSources_;
    }

    function priceSources() external view returns (AggregatorV3Interface[] memory) {
        return _sources;
    }

    function positionIdOf(address user) external pure returns (bytes32) {
        return bytes32(uint256(uint160(user)));
    }

    /// @notice True when this adapter may repay for `user`: approved by the user and active on the Spoke.
    function ready(address user) external view returns (bool approved, bool active) {
        approved = spoke.isPositionManager(user, address(this));
        active = spoke.isPositionManagerActive(address(this));
    }

    function positionState(bytes32 positionId) external view returns (PositionState memory s) {
        address user = _user(positionId);
        uint256 debt = spoke.getUserTotalDebt(reserveId, user);
        IAaveV4Spoke.UserAccountData memory a = spoke.getUserAccountData(user);
        uint256 cv = 0; // no debt or no collateral factor: no collateral value to report
        if (debt != 0 && a.avgCollateralFactor != 0 && a.healthFactor != type(uint256).max) {
            cv = Math.mulDiv(a.healthFactor, debt, a.avgCollateralFactor);
        }
        s = PositionState({
            owner: user,
            debtToken: debtToken,
            debt: debt,
            collateralValue: cv,
            lt: a.avgCollateralFactor,
            priceUpdatedAt: _oldestPrice()
        });
    }

    function repay(bytes32 positionId, uint256 amount) external {
        address user = _user(positionId);
        IERC20 token = IERC20(debtToken);
        // Balance before this call: whatever the adapter already held is not ours to forward.
        uint256 pre = token.balanceOf(address(this));
        token.safeTransferFrom(msg.sender, address(this), amount);
        token.forceApprove(address(spoke), amount);
        // slither-disable-next-line unused-return (RepayExecutor verifies the debt drop independently)
        spoke.repay(reserveId, amount, user);
        token.forceApprove(address(spoke), 0);
        // The Spoke may take less than `amount` if it exceeded the debt; return the rest of this call's amount to the
        // caller, whose own accounting (RepayExecutor) then refuses the repayment as not exactly applied.
        uint256 left = token.balanceOf(address(this)) - pre;
        if (left != 0) token.safeTransfer(msg.sender, left);
    }

    // ---------------------------------------------------------------- rescue of donated tokens
    // The adapter holds nothing between transactions: a repayment returns what it did not use to the caller, so any
    // balance it keeps is a donation. Nobody may take a donation (only the balance this call left is returned), and the
    // deployer names one rescuer, once, who can take donated tokens back out. No user funds pass through this path.
    // The rescuer must be a multisig Safe, not the keeper or an EOA (docs/ADMIN_AND_TRUST.md, owner decision 2026-12-22).

    /// @notice Sets the rescuer once. Only the deployer, and only before it is set.
    function setRescuer(address rescuer_) external {
        if (msg.sender != deployer) revert NotDeployer();
        if (rescuer != address(0)) revert RescuerAlreadySet();
        if (rescuer_ == address(0)) revert ZeroRescuer();
        rescuer = rescuer_;
        emit RescuerSet(rescuer_);
    }

    /// @notice Sends a token held by the adapter (a donation, never a user's funds) to `to`. Rescuer only.
    function rescue(address token, address to) external {
        if (rescuer == address(0) || msg.sender != rescuer) revert NotRescuer();
        if (to == address(0)) revert ZeroRescuer();
        uint256 bal = IERC20(token).balanceOf(address(this));
        if (bal != 0) IERC20(token).safeTransfer(to, bal);
        emit Rescued(token, to, bal);
    }

    function _oldestPrice() internal view returns (uint256 oldest) {
        oldest = type(uint256).max;
        for (uint256 i; i < _sources.length; ++i) {
            // slither-disable-next-line unused-return (only updatedAt is used: these feeds are read for freshness)
            (,,, uint256 updatedAt,) = _sources[i].latestRoundData();
            if (updatedAt < oldest) oldest = updatedAt;
        }
    }

    function _user(bytes32 positionId) internal pure returns (address) {
        if (uint256(positionId) >> 160 != 0) revert BadPositionId();
        return address(uint160(uint256(positionId)));
    }
}
