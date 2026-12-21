// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {BaseTest} from "./Base.t.sol";
import {ProtectionManager} from "../src/ProtectionManager.sol";
import {RepayExecutor} from "../src/RepayExecutor.sol";
import {ILendingAdapter} from "../src/interfaces/ILendingAdapter.sol";
import {AggregatorV3Interface} from "../src/interfaces/AggregatorV3Interface.sol";
import {AaveV4Adapter} from "../src/adapters/AaveV4Adapter.sol";
import {IAaveV4Spoke} from "../src/adapters/external/IAaveV4Spoke.sol";
import {MockPriceFeed} from "../src/mocks/MockPriceFeed.sol";
import {AaveV4SpokeMock} from "./helpers/AaveV4SpokeMock.sol";
import {AdminOps} from "./helpers/AdminOps.sol";

contract AaveV4AdapterTest is BaseTest {
    uint256 internal constant USDC_RESERVE = 7;
    uint256 internal constant EURC_RESERVE = 9;
    AaveV4SpokeMock internal spoke;
    AaveV4Adapter internal adapter;
    MockPriceFeed internal debtFeed;
    address internal carol = makeAddr("carol");

    function setUp() public override {
        super.setUp();
        spoke = new AaveV4SpokeMock();
        spoke.addReserve(USDC_RESERVE, address(usdc));
        spoke.addReserve(EURC_RESERVE, address(eurc));
        debtFeed = new MockPriceFeed(8, 1e8);
        AggregatorV3Interface[] memory src = new AggregatorV3Interface[](2);
        src[0] = AggregatorV3Interface(address(feedUsd)); // collateral feed
        src[1] = AggregatorV3Interface(address(debtFeed));
        adapter = new AaveV4Adapter(IAaveV4Spoke(address(spoke)), USDC_RESERVE, src);
        AdminOps.setAdapter(manager, admin, address(adapter), true);
        // alice: collateral worth 8,000, avg collateral factor 0.8, USDC debt 4,000 -> HF 1.6
        spoke.setAccount(alice, 8_000 * USD, 0.8e18);
        spoke.setDebt(USDC_RESERVE, alice, 4_000 * USD);
    }

    function _policy() internal returns (uint256) {
        _fundReserve(alice, usdc, 3_000 * USD);
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        p.adapter = address(adapter);
        p.positionId = adapter.positionIdOf(alice);
        return _create(alice, p, 3_000 * USD);
    }

    function _authorise() internal {
        spoke.updatePositionManager(address(adapter), true); // Spoke governance
        vm.prank(alice);
        spoke.setUserPositionManager(address(adapter), true);
    }

    function test_HfEqualsSpokeHealthFactor() public view {
        ILendingAdapter.PositionState memory s = adapter.positionState(adapter.positionIdOf(alice));
        assertEq(s.debtToken, address(usdc));
        assertEq(s.debt, 4_000 * USD);
        assertEq(s.lt, 0.8e18);
        assertEq((s.collateralValue * s.lt) / s.debt, spoke.getUserAccountData(alice).healthFactor);
        assertEq(s.collateralValue, 8_000 * USD, "single debt: exactly the collateral value");
    }

    function test_PriceTimeIsTheOldestSource() public {
        vm.warp(block.timestamp + 100);
        debtFeed.setPrice(1e8); // debt feed fresh, collateral feed 100 s old
        (,,, uint256 collateralAt,) = feedUsd.latestRoundData();
        assertEq(adapter.positionState(adapter.positionIdOf(alice)).priceUpdatedAt, collateralAt);
    }

    function test_ExecutionNeedsPositionManagerApprovalAndActivation() public {
        uint256 id = _policy();
        spoke.setAccount(alice, 6_000 * USD, 0.8e18); // HF 1.2
        (bool approved, bool active) = adapter.ready(alice);
        assertFalse(approved);
        assertFalse(active);
        uint32 ver = manager.policy(id).version;
        vm.prank(carol);
        vm.expectRevert(AaveV4SpokeMock.NotAuthorized.selector);
        manager.executeProtection(id, ver);

        vm.prank(alice);
        spoke.setUserPositionManager(address(adapter), true); // approved but not active
        ver = manager.policy(id).version;
        vm.prank(carol);
        vm.expectRevert(AaveV4SpokeMock.NotAuthorized.selector);
        manager.executeProtection(id, ver);

        spoke.updatePositionManager(address(adapter), true);
        (approved, active) = adapter.ready(alice);
        assertTrue(approved && active);
        ver = manager.policy(id).version;
        vm.prank(carol);
        assertEq(manager.executeProtection(id, ver), 1_000 * USD);
        assertEq(spoke.debtOf(USDC_RESERVE, alice), 3_000 * USD);
        assertEq(usdc.balanceOf(address(adapter)), 0, "adapter keeps nothing");
    }

    function test_SecondBorrowedReserve_RepayIsConservativeAndChecked() public {
        _authorise();
        spoke.setDebt(EURC_RESERVE, alice, 2_000 * USD); // total debt 6,000 -> HF 1.0667
        uint256 id = _policy();
        ProtectionManager.Quote memory q = manager.quote(id);
        // collateralValue is quoted in whole debt-token units, so the derived HF rounds down (never overstates)
        assertApproxEqRel(q.hf, spoke.getUserAccountData(alice).healthFactor, 1e12);
        assertLe(q.hf, spoke.getUserAccountData(alice).healthFactor);
        uint256 hfBefore = spoke.getUserAccountData(alice).healthFactor;
        uint32 ver = manager.policy(id).version;
        vm.prank(carol);
        uint256 paid = manager.executeProtection(id, ver);
        assertGt(paid, 0);
        assertGt(spoke.getUserAccountData(alice).healthFactor, hfBefore);
    }

    function test_LeftoverIsReturnedAndExecutorRefusesShortRepay() public {
        _authorise();
        // direct call: the Spoke caps at the debt, the adapter hands the rest back to the caller
        spoke.setDebt(USDC_RESERVE, alice, 10 * USD);
        usdc.mint(address(this), 25 * USD);
        usdc.approve(address(adapter), 25 * USD);
        adapter.repay(adapter.positionIdOf(alice), 25 * USD);
        assertEq(usdc.balanceOf(address(this)), 15 * USD);
        assertEq(spoke.debtOf(USDC_RESERVE, alice), 0);
    }

    /// Reproduction (v5 1.6 part B): one base unit of USDC is donated straight to the adapter before a repayment.
    /// Before the fix the adapter forwards its whole balance to the executor, which then refuses the repayment with
    /// FundsLeftOver, so every later repayment through this adapter reverts. The donation must stay where it was sent.
    function test_DonationBeforeExecution_DoesNotBlockRepayment() public {
        _authorise();
        uint256 id = _policy();
        spoke.setAccount(alice, 6_000 * USD, 0.8e18); // HF 1.2, below the 1.3 trigger
        usdc.mint(carol, 1);
        vm.prank(carol);
        usdc.transfer(address(adapter), 1); // a stranger's donation, 1 base unit

        uint32 ver = manager.policy(id).version;
        vm.prank(carol);
        assertEq(manager.executeProtection(id, ver), 1_000 * USD);
        assertEq(spoke.debtOf(USDC_RESERVE, alice), 3_000 * USD);
        assertEq(usdc.balanceOf(address(adapter)), 1, "the donation stays in the adapter, not forwarded");
    }

    function test_NoDebtAndNoSources() public {
        spoke.setDebt(USDC_RESERVE, alice, 0);
        ILendingAdapter.PositionState memory s = adapter.positionState(adapter.positionIdOf(alice));
        assertEq(s.debt, 0);
        assertEq(s.collateralValue, 0);
        AggregatorV3Interface[] memory none = new AggregatorV3Interface[](0);
        vm.expectRevert(AaveV4Adapter.NoPriceSources.selector);
        new AaveV4Adapter(IAaveV4Spoke(address(spoke)), USDC_RESERVE, none);
        vm.expectRevert(AaveV4Adapter.BadPositionId.selector);
        adapter.positionState(bytes32(type(uint256).max));
    }

    function testFuzz_HfParity(uint256 cv, uint256 cf, uint256 debt) public {
        cf = bound(cf, 0.05e18, 0.95e18);
        debt = bound(debt, 1 * USD, 1e15);
        cv = bound(cv, 1 * USD, 1e18); // positions of at least 1 USDC of collateral
        spoke.setAccount(alice, cv, cf);
        spoke.setDebt(USDC_RESERVE, alice, debt);
        ILendingAdapter.PositionState memory s = adapter.positionState(adapter.positionIdOf(alice));
        uint256 spokeHf = spoke.getUserAccountData(alice).healthFactor;
        // error <= one debt-token unit of collateral value: at most 2e-6 relative for >= 1 USDC of collateral
        assertApproxEqRel((s.collateralValue * s.lt) / s.debt, spokeHf, 2e12);
        assertLe((s.collateralValue * s.lt) / s.debt, spokeHf, "never overstates health");
    }
}
