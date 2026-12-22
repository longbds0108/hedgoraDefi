// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {BaseTest} from "./Base.t.sol";
import {ProtectionManager} from "../src/ProtectionManager.sol";
import {ReserveVault} from "../src/ReserveVault.sol";
import {RepayExecutor} from "../src/RepayExecutor.sol";
import {ILendingAdapter} from "../src/interfaces/ILendingAdapter.sol";
import {MockERC20} from "../src/mocks/MockERC20.sol";
import {MockLendingMarket} from "../src/mocks/MockLendingMarket.sol";
import {MockLendingAdapter} from "../src/mocks/MockLendingAdapter.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {AdminOps} from "./helpers/AdminOps.sol";
import {Vm} from "forge-std/Vm.sol";

/// @dev Adapter that reports debt but never pulls the repayment: the executor must refuse.
contract NoPullAdapter is ILendingAdapter {
    address internal immutable token;
    constructor(address token_) { token = token_; }
    function positionState(bytes32) external view returns (PositionState memory s) {
        s.owner = address(1); s.debtToken = token; s.debt = 1_000; s.collateralValue = 2_000; s.lt = 0.8e18; s.priceUpdatedAt = block.timestamp;
    }
    function repay(bytes32, uint256) external {}
}

/// @dev Adapter that takes the money but leaves the debt unchanged: the executor must refuse.
contract NoDebtChangeAdapter is ILendingAdapter {
    address internal immutable token;
    constructor(address token_) { token = token_; }
    function positionState(bytes32) external view returns (PositionState memory s) {
        s.owner = address(1); s.debtToken = token; s.debt = 1_000; s.collateralValue = 2_000; s.lt = 0.8e18; s.priceUpdatedAt = block.timestamp;
    }
    function repay(bytes32, uint256 amount) external {
        IERC20(token).transferFrom(msg.sender, address(this), amount);
    }
}

/// Lowers the debt by the amount minus `shortfall`, like a share-based market rounding in its own favour.
contract ShortDebtAdapter is ILendingAdapter {
    address internal immutable token;
    uint256 internal immutable shortfall;
    uint256 public debt = 1_000;
    constructor(address token_, uint256 shortfall_) { token = token_; shortfall = shortfall_; }
    function positionState(bytes32) external view returns (PositionState memory s) {
        s.owner = address(1); s.debtToken = token; s.debt = debt; s.collateralValue = 2_000; s.lt = 0.8e18; s.priceUpdatedAt = block.timestamp;
    }
    function repay(bytes32, uint256 amount) external {
        IERC20(token).transferFrom(msg.sender, address(this), amount);
        debt -= amount - shortfall;
    }
}

/// Edge cases and guards not covered by the scenario tests: policy lifecycle, admin bounds,
/// vault binding, and adapters that misbehave.
contract BranchesTest is BaseTest {
    uint256 internal id;

    function setUp() public override {
        super.setUp();
        _openPosition(alice, marketUsd, 0.1e8, 4_000 * USD);
        _fundReserve(alice, usdc, 2_500 * USD);
        id = _create(alice, _params(adapterUsd, alice), 1_500 * USD);
    }

    // ------------------------------------------------------------------ policy lifecycle

    function test_UpdatePolicy_AppliesAndBumpsVersion() public {
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        p.trigger = 1.4e18;
        p.target = 1.8e18;
        vm.prank(alice);
        manager.updatePolicy(id, p);
        ProtectionManager.Policy memory pol = manager.policy(id);
        assertEq(pol.version, 2);
        assertEq(pol.params.trigger, 1.4e18);
        assertEq(pol.params.target, 1.8e18);
    }

    function test_UpdatePolicy_CannotMoveToAnotherPosition() public {
        ProtectionManager.Params memory p = _params(adapterUsd, bob);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.InvalidParams.selector, "position"));
        manager.updatePolicy(id, p);
    }

    function test_UpdatePolicy_OnlyOwner() public {
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        vm.prank(bob);
        vm.expectRevert(ProtectionManager.NotPolicyOwner.selector);
        manager.updatePolicy(id, p);
    }

    function test_UpdatePolicy_ValidatesParams() public {
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        p.dailyLimit = p.maxPerExecution - 1;
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.InvalidParams.selector, "dailyLimit"));
        manager.updatePolicy(id, p);
    }

    function test_RevokedPolicyIsFinal() public {
        vm.prank(alice);
        manager.revokePolicy(id);
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        bytes memory bad = abi.encodeWithSelector(ProtectionManager.BadStatus.selector, ProtectionManager.Status.Revoked);
        vm.startPrank(alice);
        vm.expectRevert(bad);
        manager.updatePolicy(id, p);
        vm.expectRevert(bad);
        manager.increaseAllocation(id, 1);
        vm.expectRevert(bad);
        manager.decreaseAllocation(id, 1);
        vm.expectRevert(bad);
        manager.revokePolicy(id);
        vm.expectRevert(bad);
        manager.pausePolicy(id);
        vm.stopPrank();
        // the position is free again: a new policy can be created for it
        ProtectionManager.Params memory again = _params(adapterUsd, alice);
        assertGt(_create(alice, again, 0), id);
    }

    function test_PauseResume_StatusGuards() public {
        vm.startPrank(alice);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.BadStatus.selector, ProtectionManager.Status.Active));
        manager.resumePolicy(id);
        manager.pausePolicy(id);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.BadStatus.selector, ProtectionManager.Status.Paused));
        manager.pausePolicy(id);
        vm.stopPrank();
    }

    function test_ResumeAfterExpiryIsRejected() public {
        vm.prank(alice);
        manager.pausePolicy(id);
        vm.warp(block.timestamp + 91 days);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.InvalidParams.selector, "expired"));
        manager.resumePolicy(id);
    }

    function test_GlobalPauseBlocksCreateAndResume() public {
        vm.prank(alice);
        manager.pausePolicy(id);
        vm.prank(admin);
        manager.pause();

        vm.prank(alice);
        vm.expectRevert(ProtectionManager.EnforcedPause.selector);
        manager.resumePolicy(id);

        _openPosition(bob, marketUsd, 0.1e8, 1_000 * USD);
        ProtectionManager.Params memory p = _params(adapterUsd, bob);
        vm.prank(bob);
        vm.expectRevert(ProtectionManager.EnforcedPause.selector);
        manager.createPolicy(p, 0);

        vm.prank(admin);
        manager.unpause();
        vm.prank(alice);
        manager.resumePolicy(id);
        assertEq(uint8(manager.policy(id).status), uint8(ProtectionManager.Status.Active));
    }

    function test_AllocationIncreaseAndDecrease() public {
        vm.startPrank(alice);
        manager.increaseAllocation(id, 500 * USD);
        assertEq(vault.allocation(id), 2_000 * USD);
        assertEq(vault.freeBalance(alice, address(usdc)), 500 * USD);

        manager.decreaseAllocation(id, 300 * USD);
        assertEq(vault.allocation(id), 1_700 * USD);
        assertEq(vault.freeBalance(alice, address(usdc)), 800 * USD);

        vm.expectRevert(ReserveVault.InsufficientAllocation.selector);
        manager.decreaseAllocation(id, 1_701 * USD);
        vm.expectRevert(ReserveVault.InsufficientFree.selector);
        manager.increaseAllocation(id, 801 * USD);
        vm.stopPrank();

        vm.prank(bob);
        vm.expectRevert(ProtectionManager.NotPolicyOwner.selector);
        manager.increaseAllocation(id, 1);
    }

    function test_RemainingDailyStartsAtLimit() public view {
        assertEq(manager.remainingDaily(id), 1_500 * USD);
    }

    // ------------------------------------------------------------------ quote skips

    function test_Quote_NoDebtAfterFullRepay() public {
        usdc.mint(alice, 4_000 * USD);
        vm.startPrank(alice);
        usdc.approve(address(marketUsd), 4_000 * USD);
        marketUsd.repay(alice, 4_000 * USD);
        vm.stopPrank();
        assertEq(uint8(manager.quote(id).skip), uint8(ProtectionManager.Skip.NoDebt));
    }

    function test_Quote_NothingToRepayWithoutAllocation() public {
        _openPosition(bob, marketUsd, 0.1e8, 4_000 * USD);
        ProtectionManager.Params memory p = _params(adapterUsd, bob);
        uint256 bobId = _create(bob, p, 0);
        feedUsd.setPrice(60_000e8); // HF 1.20, below the 1.30 trigger
        ProtectionManager.Quote memory q = manager.quote(bobId);
        assertEq(uint8(q.skip), uint8(ProtectionManager.Skip.NothingToRepay));
        assertEq(q.amount, 0);
        assertGt(q.desired, 0);
    }

    function test_Execute_NotActive() public {
        vm.prank(alice);
        manager.pausePolicy(id);
        uint32 ver = manager.policy(id).version;
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.NotExecutable.selector, ProtectionManager.Skip.NotActive));
        manager.executeProtection(id, ver);
    }

    // ------------------------------------------------------------------ create guards

    function test_Create_RejectsSomeoneElsesPosition() public {
        _openPosition(bob, marketUsd, 0.1e8, 1_000 * USD);
        ProtectionManager.Params memory p = _params(adapterUsd, bob);
        vm.prank(alice);
        vm.expectRevert(ProtectionManager.NotPositionOwner.selector);
        manager.createPolicy(p, 0);
    }

    function test_Create_RejectsDebtTokenTheVaultDoesNotHold() public {
        MockERC20 dai = new MockERC20("Dai", "DAI", 18);
        MockLendingMarket m3 = new MockLendingMarket(mbtc, dai, feedUsd, 0.8e18);
        MockLendingAdapter a3 = new MockLendingAdapter(m3);
        dai.mint(address(this), 1e24);
        dai.approve(address(m3), 1e24);
        m3.supply(1e24);
        AdminOps.setAdapter(manager, admin, address(a3), true);
        _openPosition(bob, m3, 0.1e8, 1_000e18);
        ProtectionManager.Params memory p = _params(a3, bob);
        vm.prank(bob);
        vm.expectRevert(ProtectionManager.UnsupportedToken.selector);
        manager.createPolicy(p, 0);
    }

    // ------------------------------------------------------------------ admin bounds

    function test_ExecutorMustBeBound() public {
        ProtectionManager m2 = new ProtectionManager(vault, admin, 1 hours, new address[](0));
        vm.prank(admin);
        m2.setKeeper(keeper, true);
        uint32 ver = m2.policy(1).version;
        vm.prank(keeper);
        vm.expectRevert(ProtectionManager.ExecutorNotBound.selector);
        m2.executeProtection(1, ver);
    }

    function test_BindExecutorGuards() public {
        vm.prank(admin);
        vm.expectRevert(ProtectionManager.ExecutorAlreadyBound.selector);
        manager.bindExecutor(executor);

        ProtectionManager m2 = new ProtectionManager(vault, admin, 1 hours, new address[](0));
        RepayExecutor foreign = new RepayExecutor(address(manager));
        vm.prank(admin);
        vm.expectRevert(ProtectionManager.ExecutorMismatch.selector);
        m2.bindExecutor(foreign);
    }

    function test_OracleAgeBounds() public {
        vm.startPrank(admin);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.InvalidParams.selector, "oracle age"));
        manager.queueSetMaxOracleAge(0);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.InvalidParams.selector, "oracle age"));
        manager.queueSetMaxOracleAge(1 hours + 1);
        vm.stopPrank();
        AdminOps.setMaxOracleAge(manager, admin, 1 hours);
        assertEq(manager.maxOracleAge(), 1 hours);
    }

    function test_AdminFunctionsAreOwnerOnly() public {
        bytes memory err = abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, bob);
        vm.startPrank(bob);
        vm.expectRevert(err);
        manager.setKeeper(bob, true);
        vm.expectRevert(err);
        manager.queueSetAdapter(bob, true);
        vm.expectRevert(err);
        manager.executeSetAdapter(bob, true);
        vm.expectRevert(err);
        manager.queueSetMaxOracleAge(2 hours);
        vm.expectRevert(err);
        manager.executeSetMaxOracleAge(2 hours);
        vm.expectRevert(err);
        manager.cancel(bytes32(0));
        vm.expectRevert(err);
        manager.pause();
        vm.expectRevert(err);
        manager.unpause();
        vm.stopPrank();
    }

    function test_OwnershipTransferIsTwoStep() public {
        vm.prank(admin);
        manager.transferOwnership(bob);
        assertEq(manager.owner(), admin, "pending until accepted");
        vm.prank(bob);
        manager.acceptOwnership();
        assertEq(manager.owner(), bob);
    }

    // ------------------------------------------------------------------ vault binding and bounds

    function test_VaultBindGuards() public {
        address[] memory tokens = new address[](1);
        tokens[0] = address(usdc);
        ReserveVault v2 = new ReserveVault(tokens);

        vm.prank(bob);
        vm.expectRevert(ReserveVault.NotDeployer.selector);
        v2.bind(address(manager), address(executor));

        vm.expectRevert(ReserveVault.ZeroAddress.selector);
        v2.bind(address(0), address(executor));

        v2.bind(address(manager), address(executor));
        vm.expectRevert(ReserveVault.AlreadyBound.selector);
        v2.bind(address(manager), address(executor));
    }

    function test_VaultRejectsZeroTokenAndZeroAmounts() public {
        address[] memory tokens = new address[](1);
        vm.expectRevert(ReserveVault.ZeroAddress.selector);
        new ReserveVault(tokens);

        vm.startPrank(alice);
        vm.expectRevert(ReserveVault.ZeroAmount.selector);
        vault.deposit(address(usdc), 0);
        vm.expectRevert(ReserveVault.ZeroAmount.selector);
        vault.withdraw(address(usdc), 0);
        vm.stopPrank();
    }

    function test_VaultReleaseAndSpendCappedByAllocation() public {
        vm.startPrank(address(manager));
        vm.expectRevert(ReserveVault.InsufficientAllocation.selector);
        vault.release(alice, address(usdc), id, 1_500 * USD + 1);
        vm.expectRevert(ReserveVault.InsufficientAllocation.selector);
        vault.spend(alice, address(usdc), id, 1_500 * USD + 1);
        vm.stopPrank();
    }

    // ------------------------------------------------------------------ misbehaving adapters

    function test_Executor_RefusesAdapterThatDoesNotPull() public {
        NoPullAdapter bad = new NoPullAdapter(address(usdc));
        usdc.mint(address(executor), 100);
        vm.prank(address(manager));
        vm.expectRevert(RepayExecutor.FundsLeftOver.selector);
        executor.repay(bad, bytes32(0), address(usdc), 100);
    }

    function test_Executor_RefusesRepayThatDoesNotReduceDebt() public {
        NoDebtChangeAdapter bad = new NoDebtChangeAdapter(address(usdc));
        usdc.mint(address(executor), 100);
        vm.prank(address(manager));
        vm.expectRevert(abi.encodeWithSelector(RepayExecutor.RepayNotApplied.selector, 1_000, 1_000, 100));
        executor.repay(bad, bytes32(0), address(usdc), 100);
    }

    function test_Executor_AcceptsMarketRoundingUpToTheAllowance() public {
        assertEq(executor.ROUNDING_ALLOWANCE(), 2);
        ShortDebtAdapter ok = new ShortDebtAdapter(address(usdc), 2);
        usdc.mint(address(executor), 100);
        vm.prank(address(manager));
        assertEq(executor.repay(ok, bytes32(0), address(usdc), 100), 902);
    }

    function test_Executor_RefusesShortfallBeyondTheAllowance() public {
        ShortDebtAdapter bad = new ShortDebtAdapter(address(usdc), 3);
        usdc.mint(address(executor), 100);
        vm.prank(address(manager));
        vm.expectRevert(abi.encodeWithSelector(RepayExecutor.RepayNotApplied.selector, 1_000, 903, 100));
        executor.repay(bad, bytes32(0), address(usdc), 100);
    }

    // ------------------------------------------------------------------ views and edge branches (coverage, FIX 7)

    function test_QuoteOfUnknownPolicyIsNotActive() public view {
        ProtectionManager.Quote memory q = manager.quote(999);
        assertEq(uint8(q.skip), uint8(ProtectionManager.Skip.NotActive));
        assertEq(q.hf + q.debt + q.desired + q.amount + q.tip, 0);
    }

    function test_PoliciesOfListsOwnersPolicies() public {
        uint256[] memory ids = manager.policiesOf(alice);
        assertEq(ids.length, 1);
        assertEq(ids[0], id);
        assertEq(manager.policiesOf(bob).length, 0);
    }

    function test_Create_RejectsZeroMaxPerExecution() public {
        _openPosition(bob, marketUsd, 0.1e8, 1_000 * USD);
        ProtectionManager.Params memory p = _params(adapterUsd, bob);
        p.maxPerExecution = 0;
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.InvalidParams.selector, "maxPerExecution"));
        manager.createPolicy(p, 0);
    }

    /// Collateral worth almost nothing: the target needs the whole debt repaid. With a budget that covers it the
    /// debt reaches zero, and the HF after is reported as the maximum (no debt), which counts as an improvement.
    function test_RepayingTheWholeDebtGivesInfiniteHf() public {
        _openPosition(bob, marketUsd, 0.1e8, 1_000 * USD);
        _fundReserve(bob, usdc, 1_000 * USD);
        ProtectionManager.Params memory p = _params(adapterUsd, bob);
        p.maxPerExecution = 1_000 * USD;
        p.dailyLimit = 1_000 * USD;
        uint256 pid = _create(bob, p, 1_000 * USD);
        feedUsd.setPrice(1); // 1e-8 USD per cirBTC: collateral value rounds to 0
        ProtectionManager.Quote memory q = manager.quote(pid);
        assertEq(q.desired, 1_000 * USD);
        assertEq(q.amount, 1_000 * USD);
        vm.recordLogs();
        assertEq(_execute(pid), 1_000 * USD);
        assertEq(marketUsd.debtOf(bob), 0);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bytes32 sig = keccak256("ProtectionExecuted(uint256,address,address,uint256,uint256,uint256,uint256,uint256,uint256)");
        bool seen;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics[0] != sig) continue;
            (, , uint256 hfAfter,,,) = abi.decode(logs[i].data, (uint256, uint256, uint256, uint256, uint256, uint256));
            assertEq(hfAfter, type(uint256).max);
            seen = true;
        }
        assertTrue(seen);
    }

    function test_ExecutorRejectsZeroManager() public {
        vm.expectRevert(RepayExecutor.ZeroManager.selector);
        new RepayExecutor(address(0));
    }
}
