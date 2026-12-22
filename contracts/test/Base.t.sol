// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {ReserveVault} from "../src/ReserveVault.sol";
import {RepayExecutor} from "../src/RepayExecutor.sol";
import {ProtectionManager} from "../src/ProtectionManager.sol";
import {MockERC20} from "../src/mocks/MockERC20.sol";
import {MockPriceFeed} from "../src/mocks/MockPriceFeed.sol";
import {MockLendingMarket} from "../src/mocks/MockLendingMarket.sol";
import {MockLendingAdapter} from "../src/mocks/MockLendingAdapter.sol";
import {AdminOps} from "./helpers/AdminOps.sol";

/// @dev Shared fixture: USDC + EURC (6 dp), mock cirBTC (8 dp), one market and adapter per stablecoin,
///      vault + manager + executor wired exactly like script/Deploy.s.sol.
abstract contract BaseTest is Test {
    uint256 internal constant WAD = 1e18;
    uint256 internal constant USD = 1e6; // 1 USDC / 1 EURC in base units

    MockERC20 internal usdc;
    MockERC20 internal eurc;
    MockERC20 internal mbtc;
    MockPriceFeed internal feedUsd; // cirBTC/USD, 8 dp
    MockPriceFeed internal feedEur; // cirBTC/EUR, 8 dp
    MockLendingMarket internal marketUsd;
    MockLendingMarket internal marketEur;
    MockLendingAdapter internal adapterUsd;
    MockLendingAdapter internal adapterEur;

    ReserveVault internal vault;
    ProtectionManager internal manager;
    RepayExecutor internal executor;

    address internal admin = makeAddr("admin");
    address internal keeper = makeAddr("keeper");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");

    function setUp() public virtual {
        vm.warp(1_780_000_000); // a realistic timestamp, far from day boundaries issues in tests

        usdc = new MockERC20("USD Coin (test)", "USDC", 6);
        eurc = new MockERC20("Euro Coin (test)", "EURC", 6);
        mbtc = new MockERC20("Mock cirBTC", "mcirBTC", 8);
        feedUsd = new MockPriceFeed(8, 80_000e8);
        feedEur = new MockPriceFeed(8, 74_000e8);
        marketUsd = new MockLendingMarket(mbtc, usdc, feedUsd, 0.8e18);
        marketEur = new MockLendingMarket(mbtc, eurc, feedEur, 0.8e18);
        adapterUsd = new MockLendingAdapter(marketUsd);
        adapterEur = new MockLendingAdapter(marketEur);

        address[] memory tokens = new address[](2);
        tokens[0] = address(usdc);
        tokens[1] = address(eurc);
        vault = new ReserveVault(tokens);
        address[] memory adapters = new address[](2);
        adapters[0] = address(adapterUsd);
        adapters[1] = address(adapterEur);
        manager = new ProtectionManager(vault, admin, 1 hours, adapters);
        executor = new RepayExecutor(address(manager));
        vm.startPrank(admin);
        manager.bindExecutor(executor);
        vm.stopPrank();
        AdminOps.setKeeper(manager, admin, keeper, true);
        vault.bind(address(manager), address(executor));

        // market liquidity
        usdc.mint(address(this), 1_000_000 * USD);
        eurc.mint(address(this), 1_000_000 * USD);
        usdc.approve(address(marketUsd), type(uint256).max);
        eurc.approve(address(marketEur), type(uint256).max);
        marketUsd.supply(1_000_000 * USD);
        marketEur.supply(1_000_000 * USD);
    }

    // ---------------- helpers ----------------

    /// @dev Opens a position: deposit `btc` (8 dp) and borrow `debt` from `market`.
    function _openPosition(address user, MockLendingMarket market, uint256 btc, uint256 debt) internal {
        mbtc.mint(user, btc);
        vm.startPrank(user);
        mbtc.approve(address(market), btc);
        market.depositCollateral(btc);
        market.borrow(debt);
        vm.stopPrank();
    }

    function _fundReserve(address user, MockERC20 token, uint256 amount) internal {
        token.mint(user, amount);
        vm.startPrank(user);
        token.approve(address(vault), amount);
        vault.deposit(address(token), amount);
        vm.stopPrank();
    }

    function _params(MockLendingAdapter adapter, address user) internal view returns (ProtectionManager.Params memory) {
        return ProtectionManager.Params({
            adapter: address(adapter),
            positionId: adapter.positionIdOf(user),
            trigger: 1.3e18,
            target: 1.6e18,
            maxPerExecution: 1_000 * USD,
            dailyLimit: 1_500 * USD,
            cooldown: 1 hours,
            expiry: uint64(block.timestamp + 90 days),
            tipBps: 0,
            tipMax: 0,
            keeperOnly: false
        });
    }

    /// @dev A budget that leaves at least 2.00 for the repayment after the tip (ProtectionManager._validateAmounts).
    ///      A sufficient bound for fuzzing, not always the smallest: 2.00 + the 0.01 tip floor, or 2.00 grossed up by the
    ///      tip rate, whichever is larger.
    function _minBudget(uint16 bps) internal pure returns (uint256) {
        if (bps == 0) return 2 * USD;
        uint256 byRate = (2 * USD * 10_000 + (10_000 - bps) - 1) / (10_000 - bps) + 1;
        uint256 byFloor = 2 * USD + 10_000;
        return byRate > byFloor ? byRate : byFloor;
    }

    function _create(address user, ProtectionManager.Params memory p, uint256 allocation) internal returns (uint256 id) {
        vm.prank(user);
        id = manager.createPolicy(p, allocation);
    }

    function _execute(uint256 id) internal returns (uint256) {
        uint32 ver = manager.policy(id).version;
        vm.prank(keeper);
        return manager.executeProtection(id, ver);
    }

    /// @dev Moves time forward and refreshes both mock prices so they are not stale.
    function _warpFresh(uint256 secs) internal {
        vm.warp(block.timestamp + secs);
        (, int256 pu,,,) = feedUsd.latestRoundData();
        (, int256 pe,,,) = feedEur.latestRoundData();
        feedUsd.setPrice(pu);
        feedEur.setPrice(pe);
    }
}
