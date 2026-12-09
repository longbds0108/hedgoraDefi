/**
 * Tip defaults and the gas-cost warning. The measured cost comes from one real Arc Testnet receipt
 * (see lib/tip.ts). Run with the other web tests: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_TIP_MAX_6DP, DEFAULT_TIP_MAX_DISPLAY, MEASURED_EXEC_COST_6DP, MEASURED_EXEC_COST_WEI, MEASURED_EXEC_GAS_USED,
  MEASURED_EXEC_TX, measuredCostShort, tipGasWarning,
} from '../lib/tip.ts';

test('measured cost is gasUsed × 25 gwei from the cited receipt', () => {
  assert.equal(MEASURED_EXEC_GAS_USED, 290_752n);
  assert.equal(MEASURED_EXEC_COST_WEI, 7_268_800_000_000_000n); // 0.0072688 USDC, 18 dp native
  assert.equal(MEASURED_EXEC_COST_6DP, 7_269n); // rounded up to 6 dp
  assert.match(MEASURED_EXEC_TX, /^0x[0-9a-f]{64}$/);
});

test('default tip cap is at least the measured execution cost', () => {
  assert.equal(Number(DEFAULT_TIP_MAX_DISPLAY) * 1e6, Number(DEFAULT_TIP_MAX_6DP));
  assert.ok(DEFAULT_TIP_MAX_6DP >= MEASURED_EXEC_COST_6DP, 'default tipMax must cover the measured cost');
  assert.equal(tipGasWarning(DEFAULT_TIP_MAX_6DP), null, 'the default must not trigger the warning');
});

test('tip cap below the measured cost is warned, with the value and source tx', () => {
  const w = tipGasWarning(1_000n); // 0.001 USDC
  assert.ok(w);
  assert.match(w!, /Below the measured execution cost/);
  assert.ok(w!.includes('0.0072688 USDC'));
  assert.ok(w!.includes(MEASURED_EXEC_TX.slice(0, 10)));
  assert.ok(w!.includes(MEASURED_EXEC_TX.slice(-4)));
});

test('a cap exactly at the measured cost is not warned; zero means no tip and is not warned', () => {
  assert.equal(tipGasWarning(MEASURED_EXEC_COST_6DP), null);
  assert.equal(tipGasWarning(0n), null);
  assert.ok(tipGasWarning(MEASURED_EXEC_COST_6DP - 1n) !== null);
});

test('form hint text names the measured value and the source tx', () => {
  const s = measuredCostShort();
  assert.ok(s.startsWith('0.0072688 USDC'));
  assert.ok(s.includes(MEASURED_EXEC_TX.slice(0, 8)));
});

// ---- contract v3 tip formula (ProtectionManager._tipOf / _quote), FIX 5 ----
import { MIN_TIP_6DP, DEFAULT_TIP_BPS, MAX_TIP_BPS_CONTRACT, defaultTipMax, splitBudget, tipFor, tipMaxError } from '../lib/tip.ts';

test('the contract floor covers the measured gas, and the defaults are valid', () => {
  assert.equal(MIN_TIP_6DP, 10_000n);
  assert.ok(MIN_TIP_6DP >= MEASURED_EXEC_COST_6DP);
  assert.ok(DEFAULT_TIP_BPS > 0 && DEFAULT_TIP_BPS <= MAX_TIP_BPS_CONTRACT);
  assert.ok(DEFAULT_TIP_MAX_6DP >= MIN_TIP_6DP);
  assert.equal(tipMaxError(DEFAULT_TIP_BPS, DEFAULT_TIP_MAX_6DP), null);
});

test('tipFor matches the cases in contracts/test/TipEconomics.t.sol', () => {
  // floor on a small repayment: 4.99 USDC at 0.1 % -> 0.01
  assert.equal(tipFor(4_990_000n, 10, 1_000_000n), 10_000n);
  // percentage above the floor: 1,000 at 0.1 % -> 1.00
  assert.equal(tipFor(1_000_000_000n, 10, 5_000_000n), 1_000_000n);
  // capped by tipMax: 1,000 at 0.5 % capped at 1 -> 1
  assert.equal(tipFor(1_000_000_000n, 50, 1_000_000n), 1_000_000n);
  // never above the repayment
  assert.equal(tipFor(5_000n, 50, 1_000_000n), 5_000n);
  // no tip offered
  assert.equal(tipFor(1_000_000_000n, 0, 100_000_000n), 0n);
});

test('splitBudget matches the contract on the documented examples', () => {
  assert.deepEqual(splitBudget(1_000_000_000n, 5_000_000n, 10, 1_000_000n), { amount: 4_990_000n, tip: 10_000n });
  assert.deepEqual(splitBudget(1_000_000_000n, 1_000_000_000n, 50, 100_000_000n), { amount: 995_000_000n, tip: 4_975_000n });
  assert.deepEqual(splitBudget(1_000_000_000n, 15_000n, 50, 1_000_000n), { amount: 5_000n, tip: 5_000n });
  assert.deepEqual(splitBudget(1_000_000_000n, 10_000n, 50, 1_000_000n), { amount: 0n, tip: 0n });
});

test('splitBudget never exceeds the budget (sweep)', () => {
  for (const budget of [1n, 9_999n, 10_000n, 10_001n, 19_999n, 2_000_000n, 2_000_001n, 123_456_789n]) {
    for (const bps of [0, 1, 10, 50]) {
      for (const max of [0n, 10_000n, 1_000_000n, 500_000_000n]) {
        if (tipMaxError(bps, max)) continue;
        for (const desired of [0n, 1n, budget / 2n, budget, budget * 3n]) {
          const { amount, tip } = splitBudget(desired, budget, bps, max);
          assert.ok(amount + tip <= budget, `budget ${budget} bps ${bps} max ${max} desired ${desired}`);
          assert.ok(tip <= amount);
          assert.ok(amount <= desired);
        }
      }
    }
  }
});

test('a tip percentage without a cap of at least 0.01 is refused, as on chain', () => {
  assert.match(tipMaxError(10, 9_999n)!, /At least 0\.01/);
  assert.equal(tipMaxError(10, 10_000n), null);
  assert.equal(tipMaxError(0, 0n), null);
});

test('default cap fits a small max per repayment and never drops below the floor', () => {
  assert.equal(defaultTipMax(1_705_483n), 1_000_000n);
  assert.equal(defaultTipMax(400_000n), 400_000n);
  assert.equal(defaultTipMax(5_000n), MIN_TIP_6DP);
});
