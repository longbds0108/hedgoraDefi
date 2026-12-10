// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {BaseTest} from "./Base.t.sol";
import {ReserveVault} from "../src/ReserveVault.sol";
import {RepayExecutor} from "../src/RepayExecutor.sol";
import {ProtectionManager} from "../src/ProtectionManager.sol";
import {MockPriceFeed} from "../src/mocks/MockPriceFeed.sol";
import {MockLendingMarket} from "../src/mocks/MockLendingMarket.sol";
import {MockLendingAdapter} from "../src/mocks/MockLendingAdapter.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {IERC20Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {FeeToken} from "./helpers/FeeToken.sol";
import {PermitToken} from "./helpers/PermitToken.sol";

interface IMintable {
    function mint(address to, uint256 amount) external;
}

/// @dev One-transaction funding (createPolicyWithDeposit, topUpPolicy, their permit variants,
///      ReserveVault.depositAndAllocate) and previewPolicy.
contract FundedPolicyTest is BaseTest {
    struct Sys {
        ReserveVault vault;
        ProtectionManager pm;
        MockLendingMarket market;
        MockLendingAdapter adapter;
        MockPriceFeed feed;
    }

    bytes32 internal constant PERMIT_TYPEHASH =
        keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)");

    // ---------------- helpers ----------------

    /// @dev A full system (vault, manager, executor, market, adapter) on a single stablecoin `token`.
    function _system(address token) internal returns (Sys memory x) {
        x.feed = new MockPriceFeed(8, 80_000e8);
        x.market = new MockLendingMarket(mbtc, IERC20Metadata(token), x.feed, 0.8e18);
        x.adapter = new MockLendingAdapter(x.market);
        address[] memory tokens = new address[](1);
        tokens[0] = token;
        x.vault = new ReserveVault(tokens);
        address[] memory adapters = new address[](1);
        adapters[0] = address(x.adapter);
        x.pm = new ProtectionManager(x.vault, admin, 1 hours, adapters);
        RepayExecutor ex = new RepayExecutor(address(x.pm));
        vm.prank(admin);
        x.pm.bindExecutor(ex);
        x.vault.bind(address(x.pm), address(ex));
        IMintable(token).mint(address(this), 1_000_000 * USD);
        IERC20Metadata(token).approve(address(x.market), type(uint256).max);
        x.market.supply(1_000_000 * USD);
    }

    function _sign(PermitToken t, uint256 pk, address owner, address spender, uint256 value, uint256 deadline)
        internal
        view
        returns (uint8 v, bytes32 r, bytes32 s)
    {
        bytes32 structHash = keccak256(abi.encode(PERMIT_TYPEHASH, owner, spender, value, t.nonces(owner), deadline));
        (v, r, s) = vm.sign(pk, keccak256(abi.encodePacked("\x19\x01", t.DOMAIN_SEPARATOR(), structHash)));
    }

    function _ledger(ReserveVault v, address token, address a, address b) internal view returns (uint256) {
        return
            v.freeBalance(a, token) + v.allocatedBalance(a, token) + v.freeBalance(b, token)
                + v.allocatedBalance(b, token);
    }

    // ---------------- createPolicyWithDeposit / topUpPolicy ----------------

    function test_CreateWithDeposit_SameResultAsDepositThenCreate() public {
        _openPosition(alice, marketUsd, 1e8, 45_000 * USD);
        _openPosition(bob, marketUsd, 1e8, 45_000 * USD);

        // alice: the two-step path
        _fundReserve(alice, usdc, 500 * USD);
        uint256 idA = _create(alice, _params(adapterUsd, alice), 500 * USD);

        // bob: one transaction after an approval of the vault
        usdc.mint(bob, 500 * USD);
        ProtectionManager.Params memory pb = _params(adapterUsd, bob);
        uint256 idB = manager.nextPolicyId();
        vm.prank(bob);
        usdc.approve(address(vault), 500 * USD);
        vm.expectEmit(address(manager));
        emit ProtectionManager.PolicyCreated(idB, bob, address(adapterUsd), pb.positionId, address(usdc));
        vm.expectEmit(address(vault));
        emit ReserveVault.Deposited(bob, address(usdc), 500 * USD);
        vm.expectEmit(address(vault));
        emit ReserveVault.Allocated(bob, address(usdc), idB, 500 * USD);
        vm.expectEmit(address(manager));
        emit ProtectionManager.AllocationChanged(idB, 500 * USD);
        vm.prank(bob);
        assertEq(manager.createPolicyWithDeposit(pb, 500 * USD), idB);

        assertEq(vault.allocation(idA), vault.allocation(idB));
        assertEq(vault.allocatedBalance(alice, address(usdc)), vault.allocatedBalance(bob, address(usdc)));
        assertEq(vault.freeBalance(alice, address(usdc)), 0);
        assertEq(vault.freeBalance(bob, address(usdc)), 0);
        assertEq(usdc.balanceOf(alice), usdc.balanceOf(bob), "same wallet balance after either path");
        ProtectionManager.Policy memory a = manager.policy(idA);
        ProtectionManager.Policy memory b = manager.policy(idB);
        assertEq(uint8(a.status), uint8(b.status));
        assertEq(a.version, b.version);
        assertEq(a.token, b.token);
        assertEq(
            keccak256(abi.encode(a.params.trigger, a.params.target, a.params.maxPerExecution)),
            keccak256(abi.encode(b.params.trigger, b.params.target, b.params.maxPerExecution))
        );

        // and they execute the same way
        feedUsd.setPrice(70_000e8);
        assertEq(_execute(idA), _execute(idB));
        assertEq(vault.allocation(idA), vault.allocation(idB));
    }

    function test_CreateWithDeposit_RevertsWithoutApproval() public {
        _openPosition(bob, marketUsd, 1e8, 45_000 * USD);
        ProtectionManager.Params memory p = _params(adapterUsd, bob);
        uint256 next = manager.nextPolicyId();
        vm.prank(bob);
        vm.expectRevert(
            abi.encodeWithSelector(IERC20Errors.ERC20InsufficientAllowance.selector, address(vault), 0, 500 * USD)
        );
        manager.createPolicyWithDeposit(p, 500 * USD);
        assertEq(manager.nextPolicyId(), next, "no policy is left behind");
        assertEq(manager.livePolicyOf(address(adapterUsd), p.positionId), 0);
    }

    function test_CreateWithDeposit_ApprovingTheManagerIsNotEnough() public {
        _openPosition(bob, marketUsd, 1e8, 45_000 * USD);
        ProtectionManager.Params memory p = _params(adapterUsd, bob);
        vm.prank(bob);
        usdc.approve(address(manager), 500 * USD);
        vm.prank(bob);
        vm.expectRevert(
            abi.encodeWithSelector(IERC20Errors.ERC20InsufficientAllowance.selector, address(vault), 0, 500 * USD)
        );
        manager.createPolicyWithDeposit(p, 500 * USD);
    }

    function test_CreateWithDeposit_ZeroAmountReverts() public {
        _openPosition(bob, marketUsd, 1e8, 45_000 * USD);
        ProtectionManager.Params memory p = _params(adapterUsd, bob);
        vm.prank(bob);
        vm.expectRevert(ReserveVault.ZeroAmount.selector);
        manager.createPolicyWithDeposit(p, 0);
    }

    function test_TopUp_AddsToTheAllocation() public {
        _openPosition(alice, marketUsd, 1e8, 45_000 * USD);
        _fundReserve(alice, usdc, 100 * USD);
        uint256 id = _create(alice, _params(adapterUsd, alice), 100 * USD);
        usdc.mint(alice, 250 * USD);
        vm.startPrank(alice);
        usdc.approve(address(vault), 250 * USD);
        vm.expectEmit(address(manager));
        emit ProtectionManager.AllocationChanged(id, 350 * USD);
        manager.topUpPolicy(id, 250 * USD);
        vm.stopPrank();
        assertEq(vault.allocation(id), 350 * USD);
        assertEq(vault.allocatedBalance(alice, address(usdc)), 350 * USD);
        assertEq(vault.freeBalance(alice, address(usdc)), 0);
        assertEq(usdc.balanceOf(address(vault)), 350 * USD);
    }

    function test_TopUp_WorksOnAPausedPolicy() public {
        _openPosition(alice, marketUsd, 1e8, 45_000 * USD);
        uint256 id = _create(alice, _params(adapterUsd, alice), 0);
        vm.prank(alice);
        manager.pausePolicy(id);
        usdc.mint(alice, 10 * USD);
        vm.startPrank(alice);
        usdc.approve(address(vault), 10 * USD);
        manager.topUpPolicy(id, 10 * USD);
        vm.stopPrank();
        assertEq(vault.allocation(id), 10 * USD);
    }

    function test_TopUp_OnlyThePolicyOwner() public {
        _openPosition(alice, marketUsd, 1e8, 45_000 * USD);
        uint256 id = _create(alice, _params(adapterUsd, alice), 0);
        usdc.mint(bob, 10 * USD);
        vm.startPrank(bob);
        usdc.approve(address(vault), 10 * USD);
        vm.expectRevert(ProtectionManager.NotPolicyOwner.selector);
        manager.topUpPolicy(id, 10 * USD);
        vm.stopPrank();
    }

    function test_TopUp_RevokedPolicyRefused() public {
        _openPosition(alice, marketUsd, 1e8, 45_000 * USD);
        uint256 id = _create(alice, _params(adapterUsd, alice), 0);
        vm.prank(alice);
        manager.revokePolicy(id);
        usdc.mint(alice, 10 * USD);
        vm.startPrank(alice);
        usdc.approve(address(vault), 10 * USD);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.BadStatus.selector, ProtectionManager.Status.Revoked));
        manager.topUpPolicy(id, 10 * USD);
        vm.stopPrank();
    }

    /// @dev The vault pulls from the caller only: another account's approval cannot fund the caller's policy.
    function test_TopUp_CannotSpendSomeoneElsesApproval() public {
        _openPosition(bob, marketUsd, 1e8, 45_000 * USD);
        uint256 id = _create(bob, _params(adapterUsd, bob), 0);
        usdc.mint(alice, 1_000 * USD);
        vm.prank(alice);
        usdc.approve(address(vault), type(uint256).max);
        uint256 bobWallet = usdc.balanceOf(bob);
        vm.prank(bob);
        usdc.approve(address(vault), 0);
        vm.prank(bob);
        vm.expectRevert(
            abi.encodeWithSelector(IERC20Errors.ERC20InsufficientAllowance.selector, address(vault), 0, 100 * USD)
        );
        manager.topUpPolicy(id, 100 * USD);
        assertEq(usdc.balanceOf(alice), 1_000 * USD, "alice's tokens untouched");
        assertEq(usdc.balanceOf(bob), bobWallet);
    }

    function test_AdminPauseBlocksEveryNewFundingPath() public {
        _openPosition(alice, marketUsd, 1e8, 45_000 * USD);
        uint256 id = _create(alice, _params(adapterUsd, alice), 0);
        ProtectionManager.Params memory p = _params(adapterUsd, bob);
        vm.prank(admin);
        manager.pause();
        vm.startPrank(alice);
        vm.expectRevert(ProtectionManager.EnforcedPause.selector);
        manager.createPolicyWithDeposit(p, 1);
        vm.expectRevert(ProtectionManager.EnforcedPause.selector);
        manager.createPolicyWithDepositPermit(p, 1, block.timestamp, 27, bytes32(0), bytes32(0));
        vm.expectRevert(ProtectionManager.EnforcedPause.selector);
        manager.topUpPolicy(id, 1);
        vm.expectRevert(ProtectionManager.EnforcedPause.selector);
        manager.topUpPolicyWithPermit(id, 1, block.timestamp, 27, bytes32(0), bytes32(0));
        vm.stopPrank();
    }

    // ---------------- ReserveVault.depositAndAllocate ----------------

    function test_DepositAndAllocate_IsManagerOnly() public {
        usdc.mint(alice, 100 * USD);
        vm.prank(alice);
        usdc.approve(address(vault), 100 * USD);
        vm.prank(bob);
        vm.expectRevert(ReserveVault.NotManager.selector);
        vault.depositAndAllocate(alice, address(usdc), 1, 100 * USD);
        vm.prank(alice);
        vm.expectRevert(ReserveVault.NotManager.selector);
        vault.depositAndAllocate(alice, address(usdc), 1, 100 * USD);
        assertEq(usdc.balanceOf(alice), 100 * USD);
    }

    function test_DepositAndAllocate_ChecksTokenAndAmount() public {
        address m = address(manager);
        vm.prank(m);
        vm.expectRevert(ReserveVault.UnsupportedToken.selector);
        vault.depositAndAllocate(alice, address(mbtc), 1, 1);
        vm.prank(m);
        vm.expectRevert(ReserveVault.ZeroAmount.selector);
        vault.depositAndAllocate(alice, address(usdc), 1, 0);
    }

    function test_FeeOnTransfer_VaultCreditsOnlyWhatArrived() public {
        FeeToken fee = new FeeToken();
        address[] memory tokens = new address[](1);
        tokens[0] = address(fee);
        ReserveVault v = new ReserveVault(tokens);
        v.bind(address(this), address(0xE0));
        fee.mint(alice, 100 * USD);
        vm.prank(alice);
        fee.approve(address(v), 100 * USD);
        vm.expectEmit(address(v));
        emit ReserveVault.Deposited(alice, address(fee), 99 * USD);
        vm.expectEmit(address(v));
        emit ReserveVault.Allocated(alice, address(fee), 7, 99 * USD);
        assertEq(v.depositAndAllocate(alice, address(fee), 7, 100 * USD), 99 * USD);
        assertEq(v.allocation(7), 99 * USD);
        assertEq(v.allocatedBalance(alice, address(fee)), 99 * USD);
        assertEq(v.freeBalance(alice, address(fee)), 0);
        assertEq(fee.balanceOf(address(v)), 99 * USD);
    }

    function test_FeeOnTransfer_ManagerPathCreditsOnlyWhatArrived() public {
        FeeToken fee = new FeeToken();
        Sys memory x = _system(address(fee));
        _openPosition(alice, x.market, 1e8, 45_000 * USD); // alice receives 99 % of the borrow
        ProtectionManager.Params memory p = _params(x.adapter, alice);
        vm.prank(alice);
        fee.approve(address(x.vault), 1_100 * USD); // creation + the top-up below
        vm.prank(alice);
        uint256 id = x.pm.createPolicyWithDeposit(p, 1_000 * USD);
        assertEq(x.vault.allocation(id), 990 * USD);
        assertEq(fee.balanceOf(address(x.vault)), 990 * USD);
        vm.prank(alice);
        x.pm.topUpPolicy(id, 100 * USD);
        assertEq(x.vault.allocation(id), 1_089 * USD, "990 + 99");
        assertEq(fee.balanceOf(address(x.vault)), 1_089 * USD);
    }

    // ---------------- ledger invariant ----------------

    /// @dev Every path that moves funds keeps sum(free + allocated) equal to the vault's token balance.
    function testFuzz_FreePlusAllocatedEqualsVaultBalance(
        uint256 dep,
        uint256 create,
        uint256 top,
        uint256 dec,
        uint256 out,
        uint256 bobDep
    ) public {
        dep = bound(dep, 0, 10_000 * USD);
        create = bound(create, 1, 10_000 * USD);
        top = bound(top, 1, 10_000 * USD);
        bobDep = bound(bobDep, 1, 10_000 * USD);
        address t = address(usdc);
        _openPosition(alice, marketUsd, 1e8, 45_000 * USD);

        if (dep > 0) _fundReserve(alice, usdc, dep);
        assertEq(_ledger(vault, t, alice, bob), usdc.balanceOf(address(vault)));

        usdc.mint(alice, create + top);
        vm.prank(alice);
        usdc.approve(address(vault), create + top);
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        p.tipBps = 10;
        p.tipMax = 1 * USD;
        vm.prank(alice);
        uint256 id = manager.createPolicyWithDeposit(p, create);
        assertEq(_ledger(vault, t, alice, bob), usdc.balanceOf(address(vault)));

        vm.prank(alice);
        manager.topUpPolicy(id, top);
        assertEq(_ledger(vault, t, alice, bob), usdc.balanceOf(address(vault)));

        _fundReserve(bob, usdc, bobDep);
        assertEq(_ledger(vault, t, alice, bob), usdc.balanceOf(address(vault)));

        dec = bound(dec, 0, vault.allocation(id));
        if (dec > 0) {
            vm.prank(alice);
            manager.decreaseAllocation(id, dec);
        }
        assertEq(_ledger(vault, t, alice, bob), usdc.balanceOf(address(vault)));

        // an execution sends the repayment to the market and the tip to the caller
        feedUsd.setPrice(70_000e8);
        if (manager.quote(id).skip == ProtectionManager.Skip.None) _execute(id);
        assertEq(_ledger(vault, t, alice, bob), usdc.balanceOf(address(vault)));

        out = bound(out, 0, vault.freeBalance(alice, t));
        if (out > 0) {
            vm.prank(alice);
            vault.withdraw(t, out);
        }
        assertEq(_ledger(vault, t, alice, bob), usdc.balanceOf(address(vault)));
    }

    /// @dev The same invariant with a fee-on-transfer token, at the vault level.
    function testFuzz_FeeToken_FreePlusAllocatedEqualsVaultBalance(uint256 dep, uint256 alloc, uint256 rel, uint256 out)
        public
    {
        dep = bound(dep, 1, 1e12);
        alloc = bound(alloc, 1, 1e12);
        FeeToken fee = new FeeToken();
        address[] memory tokens = new address[](1);
        tokens[0] = address(fee);
        ReserveVault v = new ReserveVault(tokens);
        v.bind(address(this), address(0xE0));
        address t = address(fee);
        fee.mint(alice, dep + alloc);
        vm.startPrank(alice);
        fee.approve(address(v), dep + alloc);
        v.deposit(t, dep);
        vm.stopPrank();
        v.depositAndAllocate(alice, t, 1, alloc);
        assertEq(_ledger(v, t, alice, bob), fee.balanceOf(address(v)));
        rel = bound(rel, 0, v.allocation(1));
        if (rel > 0) v.release(alice, t, 1, rel);
        assertEq(_ledger(v, t, alice, bob), fee.balanceOf(address(v)));
        out = bound(out, 0, v.freeBalance(alice, t));
        if (out > 0) {
            vm.prank(alice);
            v.withdraw(t, out);
        }
        assertEq(_ledger(v, t, alice, bob), fee.balanceOf(address(v)));
    }

    // ---------------- EIP-2612 permit ----------------

    function test_Permit_CreateAndTopUpWithoutAnApproval() public {
        PermitToken pt = new PermitToken();
        Sys memory x = _system(address(pt));
        (address carol, uint256 pk) = makeAddrAndKey("carol");
        _openPosition(carol, x.market, 1e8, 45_000 * USD);
        ProtectionManager.Params memory p = _params(x.adapter, carol);
        uint256 deadline = block.timestamp + 1 hours;

        (uint8 v, bytes32 r, bytes32 s) = _sign(pt, pk, carol, address(x.vault), 500 * USD, deadline);
        vm.prank(carol);
        uint256 id = x.pm.createPolicyWithDepositPermit(p, 500 * USD, deadline, v, r, s);
        assertEq(x.vault.allocation(id), 500 * USD);
        assertEq(pt.allowance(carol, address(x.vault)), 0, "the permit allowance is used up exactly");
        assertEq(pt.nonces(carol), 1);

        (v, r, s) = _sign(pt, pk, carol, address(x.vault), 200 * USD, deadline);
        vm.prank(carol);
        x.pm.topUpPolicyWithPermit(id, 200 * USD, deadline, v, r, s);
        assertEq(x.vault.allocation(id), 700 * USD);
        assertEq(pt.balanceOf(address(x.vault)), 700 * USD);
    }

    function test_Permit_FrontRunSignatureStillFunds() public {
        PermitToken pt = new PermitToken();
        Sys memory x = _system(address(pt));
        (address carol, uint256 pk) = makeAddrAndKey("carol");
        _openPosition(carol, x.market, 1e8, 45_000 * USD);
        ProtectionManager.Params memory p = _params(x.adapter, carol);
        uint256 deadline = block.timestamp + 1 hours;
        (uint8 v, bytes32 r, bytes32 s) = _sign(pt, pk, carol, address(x.vault), 500 * USD, deadline);

        // someone copies the signature from the mempool and submits it first
        vm.prank(bob);
        pt.permit(carol, address(x.vault), 500 * USD, deadline, v, r, s);

        vm.prank(carol);
        uint256 id = x.pm.createPolicyWithDepositPermit(p, 500 * USD, deadline, v, r, s);
        assertEq(x.vault.allocation(id), 500 * USD);
    }

    function test_Permit_AnotherAccountsSignatureCannotFundTheCaller() public {
        PermitToken pt = new PermitToken();
        Sys memory x = _system(address(pt));
        (address carol, uint256 pk) = makeAddrAndKey("carol");
        _openPosition(carol, x.market, 1e8, 45_000 * USD);
        _openPosition(bob, x.market, 1e8, 45_000 * USD);
        ProtectionManager.Params memory p = _params(x.adapter, bob);
        uint256 deadline = block.timestamp + 1 hours;
        (uint8 v, bytes32 r, bytes32 s) = _sign(pt, pk, carol, address(x.vault), 500 * USD, deadline);
        uint256 carolWallet = pt.balanceOf(carol);

        vm.prank(bob);
        vm.expectRevert(
            abi.encodeWithSelector(IERC20Errors.ERC20InsufficientAllowance.selector, address(x.vault), 0, 500 * USD)
        );
        x.pm.createPolicyWithDepositPermit(p, 500 * USD, deadline, v, r, s);
        assertEq(pt.balanceOf(carol), carolWallet, "carol's funds untouched");
        assertEq(pt.nonces(carol), 0, "carol's signature unused");
    }

    function test_Permit_ExpiredOrWrongSignatureReverts() public {
        PermitToken pt = new PermitToken();
        Sys memory x = _system(address(pt));
        (address carol, uint256 pk) = makeAddrAndKey("carol");
        _openPosition(carol, x.market, 1e8, 45_000 * USD);
        ProtectionManager.Params memory p = _params(x.adapter, carol);
        bytes memory noAllowance =
            abi.encodeWithSelector(IERC20Errors.ERC20InsufficientAllowance.selector, address(x.vault), 0, 500 * USD);

        uint256 expired = block.timestamp - 1;
        (uint8 v, bytes32 r, bytes32 s) = _sign(pt, pk, carol, address(x.vault), 500 * USD, expired);
        vm.prank(carol);
        vm.expectRevert(noAllowance);
        x.pm.createPolicyWithDepositPermit(p, 500 * USD, expired, v, r, s);

        uint256 deadline = block.timestamp + 1 hours;
        (v, r, s) = _sign(pt, pk, carol, address(x.vault), 400 * USD, deadline); // signed for less
        vm.prank(carol);
        vm.expectRevert(noAllowance);
        x.pm.createPolicyWithDepositPermit(p, 500 * USD, deadline, v, r, s);

        (v, r, s) = _sign(pt, pk, carol, address(x.pm), 500 * USD, deadline); // signed for the wrong spender
        vm.prank(carol);
        vm.expectRevert(noAllowance);
        x.pm.createPolicyWithDepositPermit(p, 500 * USD, deadline, v, r, s);
    }

    // ---------------- previewPolicy ----------------

    /// @dev 1 BTC at 80,000, debt 40,000, LT 0.8: HF exactly 1.6, so every figure has an exact value.
    function test_Preview_ExactFigures() public {
        _openPosition(alice, marketUsd, 1e8, 40_000 * USD);
        ProtectionManager.Params memory p = _params(adapterUsd, alice); // trigger 1.3, target 1.6, max 1,000
        ProtectionManager.Preview memory r = manager.previewPolicy(p, 5_000 * USD);
        assertEq(r.hf, 1.6e18);
        assertEq(r.debt, 40_000 * USD);
        assertEq(r.collateralValue, 80_000 * USD);
        assertEq(r.triggerPriceRatio, 0.8125e18, "1.3 / 1.6");
        assertEq(r.liquidationPriceRatio, 0.625e18, "1 / 1.6");
        // at the trigger: collateral 65,000, wanted 40,000 - 65,000 * 0.8 / 1.6 = 7,500, capped at 1,000
        assertEq(r.repayAtTrigger, 1_000 * USD);
        assertEq(r.tipAtTrigger, 0);
        assertEq(r.hfAfter, Math.mulDiv(65_000 * USD, 0.8e18, 39_000 * USD));
        assertEq(r.liquidationPriceRatioAfter, 0.609375e18, "39,000 / (80,000 * 0.8)");
    }

    function test_Preview_MatchesQuoteAndExecutionBelowTheTrigger() public {
        _openPosition(alice, marketUsd, 1e8, 45_000 * USD);
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        p.tipBps = 20;
        p.tipMax = 1 * USD;
        _fundReserve(alice, usdc, 3_000 * USD);
        uint256 id = _create(alice, p, 3_000 * USD);
        feedUsd.setPrice(70_000e8);

        ProtectionManager.Preview memory r = manager.previewPolicy(p, vault.allocation(id));
        ProtectionManager.Quote memory q = manager.quote(id);
        assertEq(r.hf, q.hf);
        assertEq(r.repayAtTrigger, q.amount);
        assertEq(r.tipAtTrigger, q.tip);
        _execute(id);
        assertEq(manager.quote(id).debt, r.debt - r.repayAtTrigger);
        assertEq(manager.previewPolicy(p, 0).hf, r.hfAfter, "previewed HF after = HF after execution");
    }

    /// @dev Moving the price to the previewed trigger price makes the policy executable, with the previewed
    ///      repayment up to price rounding.
    function testFuzz_Preview_TriggerPriceGivesThePreviewedRepayment(
        uint256 debt,
        uint256 trigger,
        uint256 gap,
        uint256 alloc,
        uint16 tipBps
    ) public {
        debt = bound(debt, 1_000 * USD, 60_000 * USD);
        trigger = bound(trigger, 1.05e18, 2.5e18);
        gap = bound(gap, 0.05e18, 1.5e18);
        alloc = bound(alloc, 1 * USD, 50_000 * USD);
        tipBps = uint16(bound(tipBps, 0, 50));
        _openPosition(alice, marketUsd, 1e8, debt);
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        p.trigger = trigger;
        p.target = trigger + gap;
        p.maxPerExecution = 20_000 * USD;
        p.dailyLimit = 20_000 * USD;
        p.tipBps = tipBps;
        p.tipMax = tipBps > 0 ? 5 * USD : 0;
        _fundReserve(alice, usdc, alloc);
        uint256 id = _create(alice, p, alloc);

        ProtectionManager.Preview memory r = manager.previewPolicy(p, alloc);
        if (r.hf > trigger) {
            feedUsd.setPrice(int256(Math.mulDiv(80_000e8, r.triggerPriceRatio, WAD)));
        }
        ProtectionManager.Quote memory q = manager.quote(id);
        assertTrue(q.hf <= trigger, "the previewed trigger price reaches the trigger");
        // at that price the preview is the quote exactly, refusal included (v4: RepayTooSmall)
        ProtectionManager.Preview memory r2 = manager.previewPolicy(p, alloc);
        assertEq(uint8(r2.skipAtTrigger), uint8(q.skip));
        if (q.skip != ProtectionManager.Skip.None) {
            assertEq(r2.repayAtTrigger, 0, "a refused repayment previews as 0");
            assertEq(r2.tipAtTrigger, 0);
            return;
        }
        assertEq(r2.repayAtTrigger, q.amount);
        assertEq(r2.tipAtTrigger, q.tip);
        if (r.skipAtTrigger == ProtectionManager.Skip.None) {
            assertApproxEqAbs(q.amount, r.repayAtTrigger, 3);
            assertApproxEqAbs(q.tip, r.tipAtTrigger, 1);
        }
    }

    /// @dev 1 unit of debt: at the trigger, rounding leaves no debt the target allows, so all of it is repaid.
    function test_Preview_DustDebtIsRepaidInFull() public {
        _openPosition(alice, marketUsd, 1, 1); // 1 sat of collateral, 1 unit of debt
        ProtectionManager.Preview memory r = manager.previewPolicy(_params(adapterUsd, alice), 1 * USD);
        assertEq(r.repayAtTrigger, 1);
        assertEq(r.hfAfter, type(uint256).max);
        assertEq(r.liquidationPriceRatioAfter, 0);
    }

    function test_Preview_NoDebtReturnsOnlyTheHf() public {
        ProtectionManager.Params memory p = _params(adapterUsd, bob); // bob has no position
        ProtectionManager.Preview memory r = manager.previewPolicy(p, 1_000 * USD);
        assertEq(r.hf, type(uint256).max);
        assertEq(r.triggerPriceRatio, 0);
        assertEq(r.repayAtTrigger, 0);
    }

    function test_Preview_RefusesTermsCreatePolicyWouldRefuse() public {
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        p.trigger = 1e18;
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.InvalidParams.selector, "trigger"));
        manager.previewPolicy(p, 0);
        p = _params(adapterUsd, alice);
        p.adapter = address(0xBAD);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.InvalidParams.selector, "adapter"));
        manager.previewPolicy(p, 0);
    }
}
