// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {BaseTest} from "./Base.t.sol";
import {ProtectionManager} from "../src/ProtectionManager.sol";
import {ReserveVault} from "../src/ReserveVault.sol";
import {RepayExecutor} from "../src/RepayExecutor.sol";
import {ILendingAdapter} from "../src/interfaces/ILendingAdapter.sol";
import {MockERC20} from "../src/mocks/MockERC20.sol";
import {MockPriceFeed} from "../src/mocks/MockPriceFeed.sol";
import {MockLendingMarket} from "../src/mocks/MockLendingMarket.sol";
import {MockLendingAdapter} from "../src/mocks/MockLendingAdapter.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {AdminOps} from "./helpers/AdminOps.sol";

/// @dev Adapter that reports an executable position and, when asked to repay, tries to re-enter the manager.
contract ReenteringAdapter is ILendingAdapter {
    ProtectionManager internal immutable manager;
    address internal immutable token;
    address internal immutable owner_;
    uint256 public pid;
    bool public tryVault;
    ReserveVault internal immutable vault;

    constructor(ProtectionManager m, ReserveVault v, address token_, address o) {
        manager = m;
        vault = v;
        token = token_;
        owner_ = o;
    }

    function arm(uint256 id, bool viaVault) external {
        pid = id;
        tryVault = viaVault;
    }

    function positionState(bytes32) external view returns (PositionState memory s) {
        s = PositionState({
            owner: owner_, debtToken: token, debt: 1_000e6, collateralValue: 1_500e6, lt: 0.8e18, priceUpdatedAt: block.timestamp
        });
    }

    function repay(bytes32, uint256) external {
        if (tryVault) vault.payTip(owner_, token, pid, 1, address(this));
        else manager.executeProtection(pid, manager.policy(pid).version);
    }
}

/// @dev ERC-20 whose every transfer calls back into the manager, as a hostile token would.
contract HookToken is MockERC20 {
    ProtectionManager public manager;
    uint256 public pid;

    constructor() MockERC20("Hook USD", "hUSD", 6) {}

    function arm(ProtectionManager m, uint256 id) external {
        manager = m;
        pid = id;
    }

    function _update(address from, address to, uint256 value) internal override {
        super._update(from, to, value);
        if (address(manager) != address(0) && from != address(0)) manager.executeProtection(pid, manager.policy(pid).version);
    }
}

/// Permissionless execution and the optional executor tip.
/// Fixture (BaseTest): alice 0.1 cirBTC at 80,000, LT 0.8, debt 4,000 (HF 1.6); trigger 1.3, target 1.6.
contract PermissionlessTest is BaseTest {
    address internal carol = makeAddr("carol");
    address internal dave = makeAddr("dave");
    uint256 internal id;

    function setUp() public override {
        super.setUp();
        _openPosition(alice, marketUsd, 0.1e8, 4_000 * USD);
        _fundReserve(alice, usdc, 3_000 * USD);
        id = _create(alice, _params(adapterUsd, alice), 3_000 * USD);
    }

    function _setTip(uint256 pid, address owner, MockLendingAdapter a, uint16 bps, uint256 max) internal {
        ProtectionManager.Params memory p = _params(a, owner);
        p.tipBps = bps;
        p.tipMax = max;
        vm.prank(owner);
        manager.updatePolicy(pid, p);
    }

    // ------------------------------------------------------------------ open execution

    function test_AnyoneCanExecute_NoTipByDefault() public {
        feedUsd.setPrice(60_000e8); // HF 1.2, desired 1,000
        assertFalse(manager.isKeeper(carol));
        ProtectionManager.Quote memory q = manager.quote(id);
        assertEq(q.tip, 0, "no tip configured");
        uint32 ver = manager.policy(id).version;
        vm.prank(carol);
        uint256 paid = manager.executeProtection(id, ver);
        assertEq(paid, 1_000 * USD);
        assertEq(usdc.balanceOf(carol), 0, "caller earns nothing without a tip");
        assertEq(marketUsd.debtOf(alice), 3_000 * USD);
        assertEq(vault.allocation(id), 2_000 * USD);
    }

    function test_TipPaidToCallerAfterRepay_AndCountsTowardEveryCap() public {
        _setTip(id, alice, adapterUsd, 50, 100 * USD); // 0.5 %, at most 100
        feedUsd.setPrice(60_000e8);
        ProtectionManager.Quote memory q = manager.quote(id);
        // budget = min(3,000 alloc, 1,000 max, 1,500 daily) = 1,000; desired 1,000 + tip 5 > budget
        // -> amount = 1,000 - tip(1,000) = 995, tip = tip(995) = 4.975
        assertEq(q.amount, 995 * USD);
        assertEq(q.tip, 4_975_000);
        assertLe(q.amount + q.tip, 1_000 * USD);

        vm.expectEmit(true, true, true, true, address(manager));
        emit ProtectionManager.ProtectionExecuted(
            id, carol, address(usdc), 995 * USD, 1.2e18, (6_000 * USD * 0.8e18) / (3_005 * USD), 4_000 * USD, 3_005 * USD, 4_975_000
        );
        uint32 ver = manager.policy(id).version;
        vm.prank(carol);
        manager.executeProtection(id, ver);

        assertEq(usdc.balanceOf(carol), 4_975_000, "tip to msg.sender");
        assertEq(vault.allocation(id), 3_000 * USD - 995 * USD - 4_975_000, "tip comes out of the allocation");
        assertEq(manager.policy(id).spentWindow, 995 * USD + 4_975_000, "tip counts toward the daily limit");
        assertEq(usdc.balanceOf(address(executor)), 0);
    }

    function test_TipCappedByTipMax() public {
        _setTip(id, alice, adapterUsd, 50, 1 * USD);
        feedUsd.setPrice(60_000e8);
        ProtectionManager.Quote memory q = manager.quote(id);
        assertEq(q.tip, 1 * USD);
        assertEq(q.amount, 999 * USD, "1,000 budget minus the 1 USDC tip");
    }

    function test_TipZeroWhenOnlyOneSideConfigured() public {
        // a percentage without a cap of at least MIN_TIP is refused (it could never pay the floor)
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        p.tipBps = 50;
        p.tipMax = 0;
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.InvalidParams.selector, "tipMax"));
        manager.updatePolicy(id, p);
        feedUsd.setPrice(60_000e8);
        assertEq(manager.quote(id).tip, 0);
        _setTip(id, alice, adapterUsd, 0, 100 * USD);
        assertEq(manager.quote(id).tip, 0);
        assertEq(manager.quote(id).amount, 1_000 * USD);
    }

    function test_TipAboveCapRejected() public {
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        p.tipBps = 51;
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.InvalidParams.selector, "tip"));
        manager.updatePolicy(id, p);
    }

    /// Tip is not reached when the repayment does not improve HF: the whole execution reverts, nothing moves.
    function test_TipNotPaidWhenExecutionReverts() public {
        _setTip(id, alice, adapterUsd, 50, 100 * USD);
        feedUsd.setPrice(70_000e8); // HF 1.4: above trigger
        uint32 ver = manager.policy(id).version;
        vm.prank(carol);
        vm.expectRevert(
            abi.encodeWithSelector(ProtectionManager.NotExecutable.selector, ProtectionManager.Skip.AboveTrigger)
        );
        manager.executeProtection(id, ver);
        assertEq(usdc.balanceOf(carol), 0);
    }

    // ------------------------------------------------------------------ races

    function test_TwoExecutorsSameBlock_SecondRevertsOnCooldown() public {
        _setTip(id, alice, adapterUsd, 10, 10 * USD);
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        p.tipBps = 10;
        p.tipMax = 10 * USD;
        p.maxPerExecution = 100 * USD;
        vm.prank(alice);
        manager.updatePolicy(id, p);
        feedUsd.setPrice(60_000e8);

        uint32 ver = manager.policy(id).version;
        vm.prank(carol);
        manager.executeProtection(id, ver);
        ver = manager.policy(id).version;
        vm.prank(dave);
        vm.expectRevert(
            abi.encodeWithSelector(ProtectionManager.NotExecutable.selector, ProtectionManager.Skip.Cooldown)
        );
        manager.executeProtection(id, ver);
        assertGt(usdc.balanceOf(carol), 0);
        assertEq(usdc.balanceOf(dave), 0);
    }

    // ------------------------------------------------------------------ keeperOnly opt-in

    function test_KeeperOnlyPolicy() public {
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        p.keeperOnly = true;
        vm.prank(alice);
        manager.updatePolicy(id, p);
        feedUsd.setPrice(60_000e8);
        uint32 ver = manager.policy(id).version;
        vm.prank(carol);
        vm.expectRevert(ProtectionManager.NotKeeper.selector);
        manager.executeProtection(id, ver);
        ver = manager.policy(id).version;
        vm.prank(keeper);
        assertEq(manager.executeProtection(id, ver), 1_000 * USD);
    }

    // ------------------------------------------------------------------ EURC

    function test_TipInEurc() public {
        _openPosition(bob, marketEur, 0.1e8, 3_700 * EUR_UNIT());
        _fundReserve(bob, eurc, 1_000 * USD);
        ProtectionManager.Params memory p = _params(adapterEur, bob);
        p.tipBps = 50;
        p.tipMax = 5 * USD;
        uint256 pid = _create(bob, p, 1_000 * USD);
        feedEur.setPrice(55_000e8); // HF 5,500 * 0.8 / 3,700 = 1.189
        ProtectionManager.Quote memory q = manager.quote(pid);
        assertEq(uint8(q.skip), uint8(ProtectionManager.Skip.None));
        assertGt(q.tip, 0);
        uint256 usdcBefore = usdc.balanceOf(carol);
        uint32 ver = manager.policy(pid).version;
        vm.prank(carol);
        manager.executeProtection(pid, ver);
        assertEq(eurc.balanceOf(carol), q.tip, "tip paid in the policy's own token");
        assertEq(usdc.balanceOf(carol), usdcBefore, "never in another token");
        assertEq(vault.allocation(pid), 1_000 * USD - q.amount - q.tip);
    }

    function EUR_UNIT() internal pure returns (uint256) {
        return USD; // EURC also has 6 decimals
    }

    // ------------------------------------------------------------------ fuzz: the tip never breaks a cap

    function testFuzz_TipNeverBreaksAnyCap(
        uint256 price,
        uint256 alloc,
        uint256 maxPer,
        uint256 daily,
        uint16 bps,
        uint256 tipMax,
        address caller
    ) public {
        vm.assume(caller != address(0) && caller != address(vault) && caller != address(executor) && caller != alice);
        vm.assume(caller.code.length == 0);
        price = bound(price, 30_000e8, 64_999e8);
        alloc = bound(alloc, 0, 3_000 * USD);
        bps = uint16(bound(bps, 0, 50));
        maxPer = bound(maxPer, _minBudget(bps), 2_000 * USD);
        daily = bound(daily, maxPer, 4_000 * USD);
        tipMax = bps > 0 ? bound(tipMax, manager.MIN_TIP(), 500 * USD) : bound(tipMax, 0, 500 * USD);

        // reset the allocation to `alloc`
        vm.startPrank(alice);
        manager.decreaseAllocation(id, vault.allocation(id));
        if (alloc > 0) manager.increaseAllocation(id, alloc);
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        p.maxPerExecution = maxPer;
        p.dailyLimit = daily;
        p.tipBps = bps;
        p.tipMax = tipMax;
        manager.updatePolicy(id, p);
        vm.stopPrank();
        feedUsd.setPrice(int256(price));

        ProtectionManager.Quote memory q = manager.quote(id);
        assertLe(q.amount + q.tip, alloc, "allocation");
        assertLe(q.amount + q.tip, maxPer, "maxPerExecution");
        assertLe(q.amount + q.tip, daily, "daily limit");
        assertLe(q.tip, tipMax, "tipMax");
        assertLe(q.tip, q.amount, "never more than the repayment");
        _assertTipRules(q, bps);
        assertLe(q.amount, q.desired, "never more than the target needs");
        if (q.skip != ProtectionManager.Skip.None) return;

        uint256 before = usdc.balanceOf(caller);
        uint256 debtBefore = marketUsd.debtOf(alice);
        uint32 ver = manager.policy(id).version;
        vm.prank(caller);
        uint256 paid = manager.executeProtection(id, ver);
        assertEq(paid, q.amount);
        assertEq(usdc.balanceOf(caller) - before, q.tip, "caller gets exactly the quoted tip");
        assertEq(debtBefore - marketUsd.debtOf(alice), q.amount);
        assertEq(vault.allocation(id), alloc - q.amount - q.tip);
        assertLe(manager.policy(id).spentWindow, daily);
    }

    /// Tip rules (FIX 5): the percentage or the MIN_TIP floor, within 0.5 % once the amount is large, floor paid.
    function _assertTipRules(ProtectionManager.Quote memory q, uint16 bps) internal view {
        uint256 floor = manager.MIN_TIP();
        uint256 pct = (q.amount * bps) / 10_000;
        assertLe(q.tip, pct > floor ? pct : floor, "tipBps or the floor");
        uint256 maxPct = (q.amount * manager.MAX_TIP_BPS()) / 10_000;
        if (maxPct >= floor) assertLe(q.tip, maxPct, "0.5 % once the amount is large");
        // the floor is paid unless 0.5 % of a small repayment is lower than the floor
        if (bps > 0 && q.amount >= floor) assertGe(q.tip, maxPct < floor ? maxPct : floor, "floor paid, or the 0.5 % cap when lower");
        if (bps == 0) assertEq(q.tip, 0, "no tip unless offered");
    }

    // ------------------------------------------------------------------ vault.payTip guards

    function test_VaultPayTipGuards() public {
        vm.prank(carol);
        vm.expectRevert(ReserveVault.NotManager.selector);
        vault.payTip(alice, address(usdc), id, 1, carol);

        vm.startPrank(address(manager));
        vm.expectRevert(ReserveVault.ZeroAddress.selector);
        vault.payTip(alice, address(usdc), id, 1, address(0));
        vm.expectRevert(ReserveVault.InsufficientAllocation.selector);
        vault.payTip(alice, address(usdc), id, 3_000 * USD + 1, carol);
        vault.payTip(alice, address(usdc), id, 7, carol);
        vm.stopPrank();
        assertEq(usdc.balanceOf(carol), 7);
        assertEq(vault.allocation(id), 3_000 * USD - 7);
        assertEq(vault.allocatedBalance(alice, address(usdc)), 3_000 * USD - 7);
    }

    // ------------------------------------------------------------------ reentrancy

    function test_Reentrancy_AdapterCallingBackIsRefused() public {
        ReenteringAdapter bad = new ReenteringAdapter(manager, vault, address(usdc), bob);
        AdminOps.setAdapter(manager, admin, address(bad), true);
        _fundReserve(bob, usdc, 100 * USD);
        ProtectionManager.Params memory p = _params(adapterUsd, bob);
        p.adapter = address(bad);
        p.positionId = bytes32(uint256(1));
        p.trigger = 1.3e18; // reported HF 1.2
        uint256 pid = _create(bob, p, 100 * USD);

        bad.arm(pid, false);
        uint32 ver = manager.policy(pid).version;
        vm.prank(carol);
        vm.expectRevert(ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        manager.executeProtection(pid, ver);

        bad.arm(pid, true); // straight to the vault: not the manager
        ver = manager.policy(pid).version;
        vm.prank(carol);
        vm.expectRevert(ReserveVault.NotManager.selector);
        manager.executeProtection(pid, ver);
        assertEq(vault.allocation(pid), 100 * USD, "nothing moved");
    }

    function test_Reentrancy_TokenCallingBackIsRefused() public {
        // A separate system on a hostile token: every transfer re-enters executeProtection.
        HookToken h = new HookToken();
        MockPriceFeed f = new MockPriceFeed(8, 80_000e8);
        MockLendingMarket m = new MockLendingMarket(mbtc, h, f, 0.8e18);
        MockLendingAdapter a = new MockLendingAdapter(m);
        address[] memory tokens = new address[](1);
        tokens[0] = address(h);
        ReserveVault v = new ReserveVault(tokens);
        address[] memory adapters = new address[](1);
        adapters[0] = address(a);
        ProtectionManager pm = new ProtectionManager(v, admin, 1 hours, adapters);
        RepayExecutor ex = new RepayExecutor(address(pm));
        vm.startPrank(admin);
        pm.bindExecutor(ex);
        vm.stopPrank();
        v.bind(address(pm), address(ex));

        h.mint(address(this), 10_000 * USD);
        h.approve(address(m), type(uint256).max);
        m.supply(10_000 * USD);
        mbtc.mint(bob, 0.1e8);
        vm.startPrank(bob);
        mbtc.approve(address(m), 0.1e8);
        m.depositCollateral(0.1e8);
        m.borrow(4_000 * USD);
        vm.stopPrank();
        h.mint(bob, 1_000 * USD);
        vm.startPrank(bob);
        h.approve(address(v), 1_000 * USD);
        v.deposit(address(h), 1_000 * USD);
        ProtectionManager.Params memory p = _params(a, bob);
        p.tipBps = 50;
        p.tipMax = 10 * USD;
        uint256 pid = pm.createPolicy(p, 1_000 * USD);
        vm.stopPrank();

        f.setPrice(60_000e8);
        h.arm(pm, pid);
        uint32 ver = pm.policy(pid).version;
        vm.prank(carol);
        vm.expectRevert(ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        pm.executeProtection(pid, ver);
        assertEq(v.allocation(pid), 1_000 * USD);
        assertEq(m.debtOf(bob), 4_000 * USD);
    }
}
