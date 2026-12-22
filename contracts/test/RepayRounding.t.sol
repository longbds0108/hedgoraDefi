// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {BaseTest} from "./Base.t.sol";
import {ProtectionManager} from "../src/ProtectionManager.sol";

/// Item 1 (v5.x): on a very large debt the HF is floored to WAD, and a 2 USDC repayment changes it by less than one
/// WAD unit. The old check (hfAfter > hfBefore) then reverted HfNotImproved on a repayment that did lower the debt.
contract RepayRoundingTest is BaseTest {
    function setUp() public override {
        super.setUp();
        // debt 1e26 base units (1e20 USDC) at HF 1.2: the HF moves by about 0.02 WAD units per 2 USDC, so it floors
        usdc.mint(address(this), 1e26);
        usdc.approve(address(marketUsd), type(uint256).max);
        marketUsd.supply(1e26);
        // collateral value 1.5e26 (1.875e23 cirBTC base units at 80,000 USD): HF = 1.5e26 * 0.8 / 1e26 = 1.2
        _openPosition(alice, marketUsd, 1.875e23, 1e26);
    }

    function test_TwoUsdcRepaymentOnAHugeDebtIsNotRefusedAsNoProgress() public {
        uint256 debtBefore = marketUsd.debtOf(alice);
        // the HF before the repayment, floored: 1.2e18
        ProtectionManager.Params memory p = _params(adapterUsd, alice);
        p.maxPerExecution = 2 * USD;
        p.dailyLimit = 2 * USD;
        p.trigger = 1.3e18;
        p.target = 1.6e18;
        _fundReserve(alice, usdc, 2 * USD);
        uint256 id = _create(alice, p, 2 * USD);

        ProtectionManager.Quote memory q = manager.quote(id);
        assertEq(uint8(q.skip), uint8(ProtectionManager.Skip.None), "executable");
        assertEq(q.amount, 2 * USD, "a 2 USDC repayment");
        _execute(id);

        assertEq(debtBefore - marketUsd.debtOf(alice), 2 * USD, "the debt fell by exactly 2 USDC");
        assertEq(vault.allocation(id), 0, "the allocation paid the repayment");
    }
}
