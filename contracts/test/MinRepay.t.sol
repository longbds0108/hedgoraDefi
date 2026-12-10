// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {BaseTest} from "./Base.t.sol";
import {AdminOps} from "./helpers/AdminOps.sol";
import {ProtectionManager} from "../src/ProtectionManager.sol";
import {ReserveVault} from "../src/ReserveVault.sol";
import {RepayExecutor} from "../src/RepayExecutor.sol";
import {MockERC20} from "../src/mocks/MockERC20.sol";
import {ILendingAdapter} from "../src/interfaces/ILendingAdapter.sol";

/// Honest adapter whose position state the test sets directly: repay() takes the tokens and lowers the debt by
/// exactly the amount. Used to reach a final payoff below 2 units (collateral value close to 0).
contract SettableAdapter is ILendingAdapter {
    PositionState internal s;

    function set(PositionState memory s_) external {
        s = s_;
    }

    function positionState(bytes32) external view returns (PositionState memory) {
        return s;
    }

    function repay(bytes32, uint256 amount) external {
        IERC20(s.debtToken).transferFrom(msg.sender, address(this), amount);
        s.debt -= amount;
    }
}

/// v4 (docs/NEXT_CONTRACT_VERSION.md #1 and #1b): a repayment below minRepay(token) = 2 whole units is refused with
/// Skip.RepayTooSmall unless it clears the whole remaining debt, and maxPerExecution must be at least minRepay.
/// Together with MIN_TIP = 0.01 this bounds the tip at 0.5 % of every repayment except a final payoff below 2.00.
contract MinRepayTest is BaseTest {
    address internal carol = makeAddr("carol");

    function _repayTooSmall() internal pure returns (bytes memory) {
        return abi.encodeWithSelector(ProtectionManager.NotExecutable.selector, ProtectionManager.Skip.RepayTooSmall);
    }

    function _maxPerTooSmall() internal pure returns (bytes memory) {
        return abi.encodeWithSelector(ProtectionManager.InvalidParams.selector, "maxPerExecution");
    }

    function _settable(uint256 debt, uint256 collateralValue) internal returns (SettableAdapter a) {
        a = new SettableAdapter();
        a.set(
            ILendingAdapter.PositionState({
                owner: bob,
                debtToken: address(usdc),
                debt: debt,
                collateralValue: collateralValue,
                lt: 0.8e18,
                priceUpdatedAt: block.timestamp
            })
        );
        AdminOps.setAdapter(manager, admin, address(a), true);
    }

    function _settableParams(SettableAdapter a, uint256 maxPer, uint16 bps, uint256 tipMax)
        internal
        view
        returns (ProtectionManager.Params memory)
    {
        return ProtectionManager.Params({
            adapter: address(a),
            positionId: bytes32(uint256(7)),
            trigger: 1.3e18,
            target: 1.6e18,
            maxPerExecution: maxPer,
            dailyLimit: maxPer,
            cooldown: 0,
            expiry: uint64(block.timestamp + 1 days),
            tipBps: bps,
            tipMax: tipMax,
            keeperOnly: false
        });
    }

    // ------------------------------------------------------------------ minRepay

    function test_MinRepayIsTwoWholeUnits() public {
        assertEq(manager.MIN_REPAY_UNITS(), 2);
        assertEq(manager.minRepay(address(usdc)), 2 * USD);
        assertEq(manager.minRepay(address(eurc)), 2 * USD);
        MockERC20 dai = new MockERC20("Dai", "DAI", 18);
        assertEq(manager.minRepay(address(dai)), 2e18);
        // the floor tip is exactly 0.5 % of the smallest repayment of a 6-dp stablecoin
        assertEq(manager.MIN_TIP() * 10_000, manager.minRepay(address(usdc)) * manager.MAX_TIP_BPS());
    }

    // ------------------------------------------------------------------ _validate: maxPerExecution >= minRepay

    function test_MaxPerBelowTwoRejected_AtCreateUpdateDepositAndPreview() public {
        _openPosition(alice, marketUsd, 0.1e8, 4_000 * USD);
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        p.maxPerExecution = 2 * USD - 1;
        p.dailyLimit = 10 * USD;

        vm.prank(alice);
        vm.expectRevert(_maxPerTooSmall());
        manager.createPolicy(p, 0);

        usdc.mint(alice, 10 * USD);
        vm.startPrank(alice);
        usdc.approve(address(vault), 10 * USD);
        vm.expectRevert(_maxPerTooSmall());
        manager.createPolicyWithDeposit(p, 10 * USD);
        vm.stopPrank();

        vm.expectRevert(_maxPerTooSmall());
        manager.previewPolicy(p, 10 * USD);

        p.maxPerExecution = 2 * USD; // exactly the minimum is fine
        vm.prank(alice);
        uint256 id = manager.createPolicy(p, 0);

        p.maxPerExecution = 1;
        vm.prank(alice);
        vm.expectRevert(_maxPerTooSmall());
        manager.updatePolicy(id, p);
    }

    function test_DailyLimitBelowMaxPerRejected() public {
        _openPosition(alice, marketUsd, 0.1e8, 4_000 * USD);
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        p.maxPerExecution = 5 * USD;
        p.dailyLimit = 5 * USD - 1;
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.InvalidParams.selector, "dailyLimit"));
        manager.createPolicy(p, 0);
    }

    function test_PreviewRejectsUnsupportedToken() public {
        MockERC20 other = new MockERC20("Other", "OTH", 6);
        SettableAdapter a = new SettableAdapter();
        a.set(
            ILendingAdapter.PositionState({
                owner: bob,
                debtToken: address(other),
                debt: 10 * USD,
                collateralValue: 20 * USD,
                lt: 0.8e18,
                priceUpdatedAt: block.timestamp
            })
        );
        AdminOps.setAdapter(manager, admin, address(a), true);
        vm.expectRevert(ProtectionManager.UnsupportedToken.selector);
        manager.previewPolicy(_settableParams(a, 5 * USD, 0, 0), 5 * USD);
    }

    // ------------------------------------------------------------------ _quote: RepayTooSmall

    /// The proof case: allocation 1.50, debt 4,000. The repayment the policy could make is 1.50, below 2.00 and below
    /// the debt, so the quote says RepayTooSmall and no executor (keeper or anyone) can execute it.
    function test_AllocationBelowTwo_DebtAboveTwo_RepayTooSmall() public {
        _openPosition(alice, marketUsd, 0.1e8, 4_000 * USD);
        _fundReserve(alice, usdc, 1_500_000);
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        p.tipBps = 50;
        p.tipMax = 1 * USD;
        uint256 id = _create(alice, p, 1_500_000);
        feedUsd.setPrice(60_000e8); // HF 1.2 < 1.3 trigger

        ProtectionManager.Quote memory q = manager.quote(id);
        assertEq(uint8(q.skip), uint8(ProtectionManager.Skip.RepayTooSmall));
        assertEq(q.debt, 4_000 * USD);
        assertGt(q.desired, 2 * USD, "the position needs more than it can get");
        assertEq(q.amount + q.tip, 1_500_000, "the whole allocation would be used");

        uint32 ver = manager.policy(id).version;
        vm.prank(keeper);
        vm.expectRevert(_repayTooSmall());
        manager.executeProtection(id, ver);
        vm.prank(carol);
        vm.expectRevert(_repayTooSmall());
        manager.executeProtection(id, ver);
        assertEq(vault.allocation(id), 1_500_000, "nothing moved");
        assertEq(marketUsd.debtOf(alice), 4_000 * USD);

        // topping up to 2.00 + the tip makes it executable again
        _fundReserve(alice, usdc, 600_000);
        vm.prank(alice);
        manager.increaseAllocation(id, 600_000);
        q = manager.quote(id);
        assertEq(uint8(q.skip), uint8(ProtectionManager.Skip.None));
        // 2.10 budget at 0.5 %: tip(budget) = 0.0105, repayment 2.0895, tip(repayment) = 0.010447
        assertEq(q.amount, 2_089_500);
        assertEq(q.tip, 10_447);
        vm.prank(carol);
        assertEq(manager.executeProtection(id, ver), 2_089_500);
        assertEq(usdc.balanceOf(carol), 10_447);
    }

    /// The daily limit left can also make the repayment too small: refused until the next UTC day.
    function test_DailyLimitLeftBelowTwo_RepayTooSmall_ThenNextDay() public {
        _openPosition(alice, marketUsd, 0.1e8, 4_000 * USD);
        _fundReserve(alice, usdc, 100 * USD);
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        p.maxPerExecution = 10 * USD;
        p.dailyLimit = 11 * USD;
        p.cooldown = 0;
        uint256 id = _create(alice, p, 100 * USD);
        feedUsd.setPrice(60_000e8);
        assertEq(_execute(id), 10 * USD);
        assertEq(manager.remainingDaily(id), 1 * USD);
        assertEq(uint8(manager.quote(id).skip), uint8(ProtectionManager.Skip.RepayTooSmall));
        uint32 ver = manager.policy(id).version;
        vm.prank(keeper);
        vm.expectRevert(_repayTooSmall());
        manager.executeProtection(id, ver);

        _warpFresh(1 days);
        assertEq(uint8(manager.quote(id).skip), uint8(ProtectionManager.Skip.None));
        assertEq(_execute(id), 10 * USD);
    }

    /// The target can need less than 2.00 (HF just under the trigger): refused too, the repayment would not clear
    /// the debt. A larger drop makes it executable.
    function test_DesiredBelowTwo_RepayTooSmall() public {
        _openPosition(alice, marketUsd, 0.1e8, 4_000 * USD);
        _fundReserve(alice, usdc, 1_000 * USD);
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        p.target = 1.3e18 + 1; // a target just above the trigger: the repayment at the trigger is tiny
        uint256 id = _create(alice, p, 1_000 * USD);
        feedUsd.setPrice(64_999e8); // HF just below 1.3
        ProtectionManager.Quote memory q = manager.quote(id);
        assertGt(q.amount, 0);
        assertLt(q.amount, 2 * USD);
        assertEq(uint8(q.skip), uint8(ProtectionManager.Skip.RepayTooSmall));
    }

    /// Exactly 2.00 executes.
    function test_ExactlyTwoExecutes() public {
        _openPosition(alice, marketUsd, 0.1e8, 4_000 * USD);
        _fundReserve(alice, usdc, 2 * USD);
        uint256 id = _create(alice, _params(adapterUsd, alice), 2 * USD);
        feedUsd.setPrice(60_000e8);
        assertEq(uint8(manager.quote(id).skip), uint8(ProtectionManager.Skip.None));
        assertEq(_execute(id), 2 * USD);
    }

    /// A repayment below 2.00 that clears the whole remaining debt is allowed (the last step of a payoff). Here the
    /// floor tip is above 0.5 % of it: the only case where it can be.
    function test_FinalPayoffBelowTwoIsAllowed() public {
        SettableAdapter a = _settable(1_500_000, 1); // 1.50 of debt, collateral worth almost nothing
        _fundReserve(bob, usdc, 10 * USD);
        vm.prank(bob);
        uint256 id = manager.createPolicy(_settableParams(a, 5 * USD, 50, 1 * USD), 10 * USD);
        ProtectionManager.Quote memory q = manager.quote(id);
        assertEq(uint8(q.skip), uint8(ProtectionManager.Skip.None));
        assertEq(q.amount, 1_500_000, "the whole debt");
        assertEq(q.tip, 10_000);
        vm.prank(carol);
        assertEq(manager.executeProtection(id, 1), 1_500_000);
        assertEq(a.positionState(0).debt, 0, "paid off");
        assertEq(usdc.balanceOf(carol), 10_000);
    }

    // ------------------------------------------------------------------ previewPolicy

    function test_Preview_ShowsRepayTooSmallAndNothingToRepay() public {
        _openPosition(alice, marketUsd, 0.1e8, 4_000 * USD);
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        ProtectionManager.Preview memory r = manager.previewPolicy(p, 1_500_000);
        assertEq(uint8(r.skipAtTrigger), uint8(ProtectionManager.Skip.RepayTooSmall));
        assertEq(r.repayAtTrigger, 0);
        assertEq(r.tipAtTrigger, 0);
        assertEq(r.liquidationPriceRatioAfter, r.liquidationPriceRatio, "nothing repaid, nothing moves");

        r = manager.previewPolicy(p, 0);
        assertEq(uint8(r.skipAtTrigger), uint8(ProtectionManager.Skip.NothingToRepay));
        assertEq(r.repayAtTrigger, 0);

        r = manager.previewPolicy(p, 2 * USD);
        assertEq(uint8(r.skipAtTrigger), uint8(ProtectionManager.Skip.None));
        assertEq(r.repayAtTrigger, 2 * USD);
    }

    // ------------------------------------------------------------------ fuzz

    /// @dev A fuzzed position at or below the 1.3 trigger. One run in four is a dust position (debt below 2.00,
    ///      collateral worth 0 or 1 unit): only a full payoff improves its HF, and only a payoff can execute. The
    ///      others keep the HF at or above 0.08, so a partial repayment improves it.
    function _position(uint256 debt, uint256 cv, uint256 maxDebt) internal pure returns (uint256, uint256) {
        if (cv % 4 == 0) return (bound(debt, 1, 2 * USD - 1), cv % 8 == 0 ? 0 : 1);
        debt = bound(debt, 1, maxDebt);
        return (debt, bound(cv, debt / 10 + 1, debt * 13 / 8 + 1));
    }

    /// Never executes a repayment below 2.00 that leaves debt behind; every refused quote reverts on execution with
    /// nothing moved, and every executed repayment is >= 2.00 or clears the debt.
    function testFuzz_NeverExecutesBelowMinRepayUnlessPayoff(
        uint256 debt,
        uint256 cv,
        uint256 alloc,
        uint256 maxPer,
        uint16 bps,
        uint256 tipMax
    ) public {
        (debt, cv) = _position(debt, cv, 20 * USD);
        alloc = bound(alloc, 0, 30 * USD);
        maxPer = bound(maxPer, 2 * USD, 25 * USD);
        bps = uint16(bound(bps, 0, 50));
        tipMax = bps > 0 ? bound(tipMax, manager.MIN_TIP(), 5 * USD) : 0;

        SettableAdapter a = _settable(debt, cv);
        if (alloc > 0) _fundReserve(bob, usdc, alloc);
        vm.prank(bob);
        uint256 id = manager.createPolicy(_settableParams(a, maxPer, bps, tipMax), alloc);

        ProtectionManager.Quote memory q = manager.quote(id);
        if (q.amount > 0 && q.amount < 2 * USD && q.amount < q.debt) {
            assertEq(uint8(q.skip), uint8(ProtectionManager.Skip.RepayTooSmall));
        }
        vm.prank(carol);
        if (q.skip != ProtectionManager.Skip.None) {
            vm.expectPartialRevert(ProtectionManager.NotExecutable.selector);
            manager.executeProtection(id, 1);
            assertEq(vault.allocation(id), alloc, "nothing moved");
            assertEq(a.positionState(0).debt, debt);
            return;
        }
        uint256 paid = manager.executeProtection(id, 1);
        assertTrue(paid >= 2 * USD || a.positionState(0).debt == 0, ">= 2.00 or a payoff");
    }

    /// With tipBps <= 50 the tip is at most 0.5 % of every executable repayment of >= 2.00, and of every executable
    /// repayment at all except a final payoff below 2.00.
    function testFuzz_TipAtMostHalfAPercent(uint256 debt, uint256 cv, uint256 alloc, uint256 maxPer, uint16 bps, uint256 tipMax)
        public
    {
        (debt, cv) = _position(debt, cv, 50_000 * USD);
        alloc = bound(alloc, 0, 60_000 * USD);
        maxPer = bound(maxPer, 2 * USD, 60_000 * USD);
        bps = uint16(bound(bps, 1, 50));
        tipMax = bound(tipMax, manager.MIN_TIP(), 1_000 * USD);

        SettableAdapter a = _settable(debt, cv);
        if (alloc > 0) _fundReserve(bob, usdc, alloc);
        vm.prank(bob);
        uint256 id = manager.createPolicy(_settableParams(a, maxPer, bps, tipMax), alloc);

        ProtectionManager.Quote memory q = manager.quote(id);
        if (q.skip != ProtectionManager.Skip.None) return;
        if (q.amount >= 2 * USD || q.amount < debt) {
            assertLe(q.tip * 10_000, q.amount * 50, "tip <= 0.5 % of the repayment");
        }
        vm.prank(carol);
        manager.executeProtection(id, 1);
        assertEq(usdc.balanceOf(carol), q.tip);
    }
}
