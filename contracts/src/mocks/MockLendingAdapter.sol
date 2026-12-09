// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ILendingAdapter} from "../interfaces/ILendingAdapter.sol";
import {IPriceUpdatable} from "../interfaces/IPriceUpdatable.sol";
import {MockLendingMarket} from "./MockLendingMarket.sol";

/// @notice TESTNET MOCK. Adapter for MockLendingMarket. A position id is the borrower address (one position per user).
///         `debt` is the market's debtOf(user): interest accrued to the current block, rounded up. The market settles
///         the same value at the start of repay(), so a repayment of `amount` lowers that debt by exactly `amount`
///         and RepayExecutor's check holds with interest running.
contract MockLendingAdapter is ILendingAdapter, IPriceUpdatable {
    using SafeERC20 for IERC20;

    MockLendingMarket public immutable market;

    constructor(MockLendingMarket market_) {
        market = market_;
    }

    function positionIdOf(address user) public pure returns (bytes32) {
        return bytes32(uint256(uint160(user)));
    }

    function _user(bytes32 positionId) internal pure returns (address) {
        require(uint256(positionId) >> 160 == 0, "bad position id");
        return address(uint160(uint256(positionId)));
    }

    function positionState(bytes32 positionId) external view returns (PositionState memory s) {
        address user = _user(positionId);
        (uint256 value, uint256 updatedAt) = market.collateralValue(user);
        s = PositionState({
            owner: user,
            debtToken: address(market.debtToken()),
            debt: market.debtOf(user),
            collateralValue: value,
            lt: market.lt(),
            priceUpdatedAt: updatedAt
        });
    }

    function repay(bytes32 positionId, uint256 amount) external {
        IERC20 token = market.debtToken();
        token.safeTransferFrom(msg.sender, address(this), amount);
        token.forceApprove(address(market), amount);
        market.repay(_user(positionId), amount);
    }

    /// @notice Forwards a signed price update to the market's feed. Works when the feed is a StorkPriceAdapter;
    ///         reverts for a MockPriceFeed, which has no signed update path.
    function updatePrice(bytes calldata data) external payable {
        address feed = address(market.feed());
        uint256 before = address(this).balance - msg.value;
        IPriceUpdatable(feed).updatePrice{value: msg.value}(data);
        uint256 back = address(this).balance - before;
        if (back != 0) {
            (bool ok,) = msg.sender.call{value: back}("");
            require(ok, "refund failed");
        }
    }

    /// @dev Only the feed may send ETH here, as a refund of an update's unused value.
    receive() external payable {
        require(msg.sender == address(market.feed()), "unexpected ether");
    }
}
