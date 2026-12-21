// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {Vm} from "forge-std/Vm.sol";
import {AggregatorV3Interface} from "../../src/interfaces/AggregatorV3Interface.sol";
import {IPriceUpdatable} from "../../src/interfaces/IPriceUpdatable.sol";

/// @title DualBalanceUSDC: TEST SIMULATION, not Arc's precompile
/// @notice Models USDC on Arc as described in the public docs (docs.arc.io: stablecoin-native-model,
///         usdc-system-events, evm-differences; read 2026-12-21, see docs/ARC_USDC_DUALITY.md): one underlying balance,
///         read two ways. The native view (`address.balance`, `msg.value`, 18 decimals) holds the balance; the ERC-20
///         view (`balanceOf`, `transfer`, 6 decimals) is that balance divided by 1e12, rounded down.
///         Transfers here move native value with `vm.deal` and never call `receive()` or `fallback()` on the recipient.
///         This is our reading of the documentation, not the real precompile: its rounding, events and hooks are only
///         partly documented. Use it to test our accounting against the documented rules, never as evidence of what
///         Arc does. The unverified points are listed in docs/ARC_USDC_DUALITY.md section 1.
contract DualBalanceUSDC is IERC20Metadata {
    Vm internal constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    /// @notice native wei per ERC-20 base unit (18 vs 6 decimals)
    uint256 public constant SCALE = 1e12;

    mapping(address => mapping(address => uint256)) private _allowances;

    function name() external pure returns (string memory) {
        return "USD Coin (dual-balance simulation)";
    }

    function symbol() external pure returns (string memory) {
        return "USDC";
    }

    function decimals() external pure returns (uint8) {
        return 6;
    }

    /// @notice Not tracked by the simulation: returns 0. No protocol code reads it.
    function totalSupply() external pure returns (uint256) {
        return 0;
    }

    /// @notice The ERC-20 view: floor of the native balance / 1e12.
    function balanceOf(address account) public view returns (uint256) {
        return account.balance / SCALE;
    }

    function allowance(address owner, address spender) external view returns (uint256) {
        return _allowances[owner][spender];
    }

    function approve(address spender, uint256 value) external returns (bool) {
        _allowances[msg.sender][spender] = value;
        emit IERC20.Approval(msg.sender, spender, value);
        return true;
    }

    function transfer(address to, uint256 value) external returns (bool) {
        _move(msg.sender, to, value);
        return true;
    }

    function transferFrom(address from, address to, uint256 value) external returns (bool) {
        uint256 allowed = _allowances[from][msg.sender];
        if (allowed != type(uint256).max) {
            require(allowed >= value, "ERC20: insufficient allowance");
            _allowances[from][msg.sender] = allowed - value;
        }
        _move(from, to, value);
        return true;
    }

    /// @notice Test helper: credits `amount` ERC-20 units (native credit of amount * 1e12).
    function mint(address to, uint256 amount) external {
        vm.deal(to, to.balance + amount * SCALE);
        emit IERC20.Transfer(address(0), to, amount);
    }

    function _move(address from, address to, uint256 value) internal {
        require(to != address(0), "ERC20: transfer to the zero address");
        require(balanceOf(from) >= value, "ERC20: transfer amount exceeds balance");
        uint256 wei_ = value * SCALE;
        vm.deal(from, from.balance - wei_);
        vm.deal(to, to.balance + wei_);
        emit IERC20.Transfer(from, to, value);
    }
}

/// @title DualFeed: TEST MOCK price feed with a fee-charging signed-update path
/// @notice Like StorkPriceAdapter / PythProFeedRelay: charges min(msg.value, FEE) in native USDC, refunds the rest to
///         its caller, and sets the answer from `data`. Its fee stays in this contract. Test mock only.
///         `setDonation` makes the update also move ERC-20 USDC to `to` (a donation during the transaction, from
///         an allowlisted source), to test where it ends up.
contract DualFeed is AggregatorV3Interface, IPriceUpdatable {
    uint256 public constant FEE = 0.5e18; // 0.5 USDC, in native wei
    uint8 public immutable override decimals;
    IERC20 public immutable token;
    int256 public answer;
    uint256 public updatedAt;
    uint80 public round;
    address public donateTo;
    uint256 public donateAmount;

    constructor(IERC20 token_, uint8 decimals_, int256 initialAnswer) {
        token = token_;
        decimals = decimals_;
        answer = initialAnswer;
        updatedAt = block.timestamp;
        round = 1;
    }

    function setDonation(address to, uint256 amount) external {
        donateTo = to;
        donateAmount = amount;
    }

    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        return (round, answer, updatedAt, updatedAt, round);
    }

    /// @param data abi.encode(int256 newAnswer)
    function updatePrice(bytes calldata data) external payable {
        uint256 pay = msg.value < FEE ? msg.value : FEE;
        answer = abi.decode(data, (int256));
        updatedAt = block.timestamp;
        round++;
        if (donateTo != address(0)) token.transfer(donateTo, donateAmount);
        uint256 change = msg.value - pay;
        if (change != 0) {
            (bool ok,) = msg.sender.call{value: change}("");
            require(ok, "refund failed");
        }
    }
}
