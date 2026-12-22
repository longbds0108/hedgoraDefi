// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {ReserveVault} from "../src/ReserveVault.sol";
import {ProtectionManager} from "../src/ProtectionManager.sol";
import {RepayExecutor} from "../src/RepayExecutor.sol";
import {MockERC20} from "../src/mocks/MockERC20.sol";
import {MockLendingMarket} from "../src/mocks/MockLendingMarket.sol";
import {MockLendingAdapter} from "../src/mocks/MockLendingAdapter.sol";
import {DualBalanceUSDC, DualFeed} from "./helpers/DualBalanceUSDC.sol";
import {AdminOps} from "./helpers/AdminOps.sol";
import {ArcProbeReceiver, ArcProbeReverter} from "./helpers/ArcProbe.sol";

/// @notice USDC as one native balance read two ways (docs/ARC_USDC_DUALITY.md). The token is a SIMULATION built from
///         the public docs (DualBalanceUSDC), not Arc's precompile. These tests check our accounting under the
///         documented rules: native changes and ERC-20 view agree, rounding goes down, a donation to the vault,
///         manager or executor changes no ledger, and the price-update refund stays exact.
contract DualBalanceTest is Test {
    uint256 internal constant USD = 1e6;
    address internal admin = makeAddr("admin");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal carol = makeAddr("carol");
    address internal keeper = makeAddr("keeper");
    address internal donor = makeAddr("donor");

    DualBalanceUSDC internal usdc;
    MockERC20 internal mbtc;
    DualFeed internal feed;
    MockLendingMarket internal market;
    MockLendingAdapter internal adapter;
    ReserveVault internal vault;
    ProtectionManager internal manager;
    RepayExecutor internal executor;

    function setUp() public {
        vm.warp(1_780_000_000);
        usdc = new DualBalanceUSDC();
        mbtc = new MockERC20("Mock cirBTC", "mcirBTC", 8);
        feed = new DualFeed(usdc, 8, 80_000e8);
        market = new MockLendingMarket(mbtc, usdc, feed, 0.8e18);
        adapter = new MockLendingAdapter(market);
        address[] memory tokens = new address[](1);
        tokens[0] = address(usdc);
        vault = new ReserveVault(tokens);
        address[] memory adapters = new address[](1);
        adapters[0] = address(adapter);
        manager = new ProtectionManager(vault, admin, 1 hours, adapters);
        executor = new RepayExecutor(address(manager));
        vm.startPrank(admin);
        manager.bindExecutor(executor);
        vm.stopPrank();
        AdminOps.setKeeper(manager, admin, keeper, true);
        vault.bind(address(manager), address(executor));

        usdc.mint(address(this), 100_000 * USD);
        usdc.approve(address(market), type(uint256).max);
        market.supply(100_000 * USD);

        // alice: 0.1 cirBTC collateral, 4,000 borrowed (HF 1.6 at 80,000)
        mbtc.mint(alice, 0.1e8);
        vm.startPrank(alice);
        mbtc.approve(address(market), 0.1e8);
        market.depositCollateral(0.1e8);
        market.borrow(4_000 * USD);
        vm.stopPrank();
    }

    function _params(uint16 tipBps, uint256 tipMax) internal view returns (ProtectionManager.Params memory) {
        return ProtectionManager.Params({
            adapter: address(adapter),
            positionId: adapter.positionIdOf(alice),
            trigger: 1.3e18,
            target: 1.6e18,
            maxPerExecution: 1_000 * USD,
            dailyLimit: 1_500 * USD,
            cooldown: 60,
            expiry: uint64(block.timestamp + 90 days),
            tipBps: tipBps,
            tipMax: tipMax,
            keeperOnly: false
        });
    }

    function _create(uint256 alloc, uint16 tipBps, uint256 tipMax) internal returns (uint256 id) {
        ProtectionManager.Params memory p = _params(tipBps, tipMax);
        // createPolicy takes the allocation from the free balance, so deposit first (as in Base.t.sol)
        usdc.mint(alice, alloc);
        vm.startPrank(alice);
        usdc.approve(address(vault), alloc);
        vault.deposit(address(usdc), alloc);
        id = manager.createPolicy(p, alloc);
        vm.stopPrank();
    }

    /// @dev HF 0.4 at 20,000 (collateral 2,000 against 4,000 debt): desired repayment 3,000, so 1,000 per execution.
    function _drop() internal {
        feed.updatePrice(abi.encode(int256(20_000e8)));
    }

    function _execute(uint256 id) internal returns (uint256) {
        uint32 ver = manager.policy(id).version;
        vm.prank(keeper);
        return manager.executeProtection(id, ver);
    }

    // ------------------------------------------------------------------ one balance, two views

    /// The ERC-20 view rounds down; the native view keeps the sub-unit remainder.
    function test_OneBalance_ErcViewRoundsDown_NativeKeepsTheRemainder() public {
        uint256 v0 = usdc.balanceOf(address(vault));
        assertEq(address(vault).balance, 0);
        vm.deal(address(vault), address(vault).balance + 1.5e12); // 1.5 base units, native only sees it
        assertEq(usdc.balanceOf(address(vault)), v0 + 1, "ERC-20 view: floor(1.5)");
        vm.deal(address(vault), address(vault).balance + 0.4e12); // 1.9 base units in total
        assertEq(usdc.balanceOf(address(vault)), v0 + 1, "still floor(1.9)");
        assertEq(address(vault).balance, 1.9e12, "native keeps the remainder");
    }

    function test_OneBalance_TransfersMoveBothViews() public {
        usdc.mint(bob, 5 * USD);
        assertEq(bob.balance, 5e18);
        assertEq(usdc.balanceOf(bob), 5 * USD);
        vm.prank(bob);
        usdc.transfer(carol, 3 * USD);
        assertEq(carol.balance, 3e18, "native moves with the ERC-20 transfer");
        assertEq(usdc.balanceOf(carol), 3 * USD);
        assertEq(bob.balance, 2e18);
        assertEq(usdc.balanceOf(bob), 2 * USD);
    }

    /// Sub-unit native amounts stay with the sender when they cannot be moved as a whole base unit.
    function test_OneBalance_SubUnitRemainderStaysWithTheSender() public {
        vm.deal(bob, 1.5e12);
        assertEq(usdc.balanceOf(bob), 1);
        vm.prank(bob);
        usdc.transfer(carol, 1);
        assertEq(bob.balance, 0.5e12, "the remainder is not a base unit: it stays");
        assertEq(carol.balance, 1e12);
        assertEq(usdc.balanceOf(bob), 0);
    }

    /// The simulation never calls the recipient's hooks, so an ERC-20 transfer reaches a receive()-logging contract
    /// silently and a reverting receive() does not block it. (Documents the simulation's rule; not verified on Arc.)
    function test_Erc20Transfer_DoesNotCallReceive_InTheSimulation() public {
        ArcProbeReceiver probe = new ArcProbeReceiver();
        usdc.mint(bob, 6 * USD);
        vm.prank(bob);
        usdc.transfer(address(probe), 5 * USD);
        assertEq(probe.calls(), 0, "no receive() call on an ERC-20 transfer");
        assertEq(usdc.balanceOf(address(probe)), 5 * USD);

        ArcProbeReverter reverter = new ArcProbeReverter();
        vm.prank(bob);
        assertTrue(usdc.transfer(address(reverter), USD), "a reverting receive() does not stop an ERC-20 transfer");
    }

    /// A native send is different: a reverting receive() refuses it, and a 2,300-gas stipend is not enough for a
    /// logging receive(). These are the EVM's own rules, which the test runs as-is.
    function test_NativeSend_IsRefusedByARevertingReceive_AndNeedsGasForALoggingOne() public {
        ArcProbeReverter reverter = new ArcProbeReverter();
        vm.deal(bob, 1e18);
        vm.prank(bob);
        (bool ok,) = address(reverter).call{value: 1e18}("");
        assertFalse(ok);

        ArcProbeReceiver probe = new ArcProbeReceiver();
        vm.prank(bob);
        (bool stipendOk,) = address(probe).call{value: 1e18, gas: 2300}("");
        assertFalse(stipendOk, "2,300 gas is not enough for a receive() that writes and logs");
        assertEq(probe.calls(), 0);
        vm.prank(bob);
        (bool fullOk,) = address(probe).call{value: 1e18}("");
        assertTrue(fullOk);
        assertEq(probe.calls(), 1);
    }

    // ------------------------------------------------------------------ the policy path on one balance

    /// Deposit-free policy, execution with a tip, revoke, withdraw: every native balance agrees with the ledger.
    function test_FullFlow_OnOneBalance_WithTip() public {
        uint256 id = _create(3_000 * USD, 10, 500_000);
        _drop();
        // amount + tip <= maxPerExecution (1,000): the tip (0.5, capped by tipMax) comes out of the same budget
        assertEq(_execute(id), 999_500_000, "repaid 999.5 so that 999.5 + 0.5 tip fits the 1,000 budget");

        assertEq(usdc.balanceOf(keeper), 500_000, "the tip, 0.5 USD (capped by tipMax)");
        assertEq(keeper.balance, 0.5e18, "the same tip is visible in native");
        assertEq(vault.allocation(id), 2_000 * USD, "3,000 - 999.5 repaid - 0.5 tip");
        assertEq(market.debtOf(alice), 3_000_500_000, "debt 4,000 - 999.5");
        assertEq(address(vault).balance, usdc.balanceOf(address(vault)) * 1e12, "no sub-unit surplus in the vault");

        vm.prank(alice);
        manager.revokePolicy(id);
        uint256 aliceBefore = alice.balance;
        vm.prank(alice);
        vault.withdraw(address(usdc), 2_000 * USD);
        assertEq(alice.balance - aliceBefore, 2_000e18, "withdrawal arrives in native too");
        assertEq(address(vault).balance, 0, "the vault is empty again");
    }

    /// Fee 0.5 USD is charged from msg.value; the 0.5 USD change comes back to the keeper; the manager keeps nothing.
    function test_PriceUpdateFee_IsChargedExactly_AndTheChangeReturned() public {
        uint256 id = _create(3_000 * USD, 0, 0);
        vm.deal(keeper, 1e18);
        uint32 ver = manager.policy(id).version;
        vm.prank(keeper);
        manager.executeProtectionWithPrice{value: 1e18}(id, ver, abi.encode(int256(20_000e8)));

        assertEq(keeper.balance, 0.5e18, "paid 1, fee 0.5 kept by the feed, change 0.5 back");
        assertEq(address(feed).balance, 0.5e18, "the fee stays with the feed");
        assertEq(address(manager).balance, 0, "the manager keeps no native");
        assertEq(address(adapter).balance, 0, "the adapter keeps no native");
        assertEq(market.debtOf(alice), 3_000 * USD);
    }

    /// Reproduction of the case the owner asked about (scenario c): a donation from an allowlisted source during the
    /// update reaches the manager as an ERC-20 transfer (no receive()), so the balance-delta refund hands it to the
    /// caller. Decision: accepted, because the source is the admin-allowlisted feed and nothing user-owned moves.
    function test_DonationInsideTheUpdate_IsRefundedToTheCaller_ByDecision() public {
        uint256 id = _create(3_000 * USD, 0, 0);
        usdc.mint(address(feed), 1 * USD); // the feed holds some USDC to donate from
        feed.setDonation(address(manager), 1);
        vm.deal(keeper, 1e18);
        uint32 ver = manager.policy(id).version;
        vm.prank(keeper);
        manager.executeProtectionWithPrice{value: 1e18}(id, ver, abi.encode(int256(20_000e8)));
        assertEq(keeper.balance, 0.5e18 + 1e12, "fee change plus the donated base unit");
        assertEq(usdc.balanceOf(keeper), 500_001, "the caller ends with the donated unit");
    }

    // ------------------------------------------------------------------ donations to vault, manager, executor

    /// ERC-20 and native donations to all three contracts change no ledger; the policy still executes and exits.
    function test_Donations_ToVaultManagerExecutor_DoNotChangeAnyLedger() public {
        uint256 id = _create(3_000 * USD, 0, 0);
        usdc.mint(donor, 7 + 11 + 13);
        vm.startPrank(donor);
        usdc.transfer(address(manager), 7);
        usdc.transfer(address(executor), 11);
        usdc.transfer(address(vault), 13);
        vm.stopPrank();
        vm.deal(address(manager), address(manager).balance + 1e18);
        vm.deal(address(executor), address(executor).balance + 5e17);
        vm.deal(address(vault), address(vault).balance + 3e11);

        uint256 free0 = vault.freeBalance(alice, address(usdc));
        assertEq(vault.allocation(id), 3_000 * USD);
        _drop();
        assertEq(_execute(id), 1_000 * USD);
        assertEq(vault.allocation(id), 2_000 * USD, "donations are not part of the allocation");
        assertEq(vault.freeBalance(alice, address(usdc)), free0);

        vm.prank(alice);
        manager.revokePolicy(id);
        vm.prank(alice);
        vault.withdraw(address(usdc), 2_000 * USD);

        // one balance, two views: a native donation of 1 USD is also 1 USD in the ERC-20 view (1e18 / 1e12 = 1e6)
        assertEq(usdc.balanceOf(address(manager)), 7 + 1_000_000, "ERC-20 donation plus 1 USD native donation");
        assertEq(address(manager).balance, 1e18 + 7e12, "native: the 1 USD donation plus the 7 units sent in ERC-20");
        assertEq(usdc.balanceOf(address(executor)), 11 + 500_000, "ERC-20 donation plus 0.5 USD native");
        assertEq(address(executor).balance, 5e17 + 11e12, "native: the 0.5 USD donation plus the 11 units in ERC-20");
        assertEq(usdc.balanceOf(address(vault)), 13, "the 0.3e-6 native remainder does not show in the ERC-20 view");
        assertEq(address(vault).balance, 13e12 + 3e11, "native keeps the remainder");
    }
}
