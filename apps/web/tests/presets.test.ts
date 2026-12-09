/**
 * Form floor for "Max per repayment" and the low-funds warning (lib/presets.ts). Run with: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_PER_EXECUTION_TOO_LOW, MIN_MAX_PER_EXECUTION, fundsAlmostEmpty, maxPerExecutionError, minMaxPerExecution, minTipShareBps,
} from '../lib/presets.ts';
import { DEFAULT_TIP_BPS, DEFAULT_TIP_MAX_6DP, MIN_TIP_6DP, tipFor } from '../lib/tip.ts';

test('the floor is 2.00 in the token decimals', () => {
  assert.equal(MIN_MAX_PER_EXECUTION, 2_000_000n);
  assert.equal(minMaxPerExecution(6), 2_000_000n);
  assert.equal(minMaxPerExecution(18), 2n * 10n ** 18n);
});

test('the form refuses less than 2.00 with the documented message, and accepts 2.00', () => {
  assert.equal(maxPerExecutionError(1_999_999n, 6), MAX_PER_EXECUTION_TOO_LOW);
  assert.equal(maxPerExecutionError(20_000n, 6), MAX_PER_EXECUTION_TOO_LOW); // 0.02: the example from the review
  assert.equal(maxPerExecutionError(2_000_000n, 6), null);
  assert.equal(maxPerExecutionError(0n, 6), 'Enter an amount above zero');
  assert.equal(maxPerExecutionError(null, 6), 'Enter an amount above zero');
  assert.match(MAX_PER_EXECUTION_TOO_LOW, /^At least 2\.00 so the executor tip stays under 0\.5 % of each repayment\.$/);
});

test('at the floor the default tip is at most 0.5 % of the repayment; below it the share grows to 100 %', () => {
  const atFloor = tipFor(MIN_MAX_PER_EXECUTION, DEFAULT_TIP_BPS, DEFAULT_TIP_MAX_6DP);
  assert.equal(atFloor, MIN_TIP_6DP); // 0.01 on 2.00
  assert.ok(atFloor * 10_000n <= MIN_MAX_PER_EXECUTION * 50n);
  assert.equal(minTipShareBps(2_000_000n), 50n);
  assert.equal(minTipShareBps(1_000_000n), 100n);
  // The case from the review: repaying 0.005 pays a 0.005 tip, the whole repayment.
  assert.equal(tipFor(5_000n, DEFAULT_TIP_BPS, DEFAULT_TIP_MAX_6DP), 5_000n);
  for (let a = 2_000_000n; a <= 50_000_000n; a += 250_000n) {
    const t = tipFor(a, DEFAULT_TIP_BPS, DEFAULT_TIP_MAX_6DP);
    assert.ok(t * 10_000n <= a * 50n, `tip ${t} on ${a} is above 0.5 %`);
  }
});

test('funds are almost empty below 2.00, including zero', () => {
  assert.equal(fundsAlmostEmpty(0n, 6), true);
  assert.equal(fundsAlmostEmpty(1_990_000n, 6), true);
  assert.equal(fundsAlmostEmpty(2_000_000n, 6), false);
});
