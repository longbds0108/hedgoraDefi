/**
 * Reserve-first funding on /protect (lib/funding.ts): the reserve/wallet split and the wallet prompts. Run with: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fundingPlan, maxProtectionFunds } from '../lib/funding.ts';

const U = 1_000_000n; // 1.00 in 6 decimals
const plan = (funds: bigint, free: bigint, over: Partial<Parameters<typeof fundingPlan>[0]> = {}) =>
  fundingPlan({ funds, free, useReserve: true, allowance: 0n, mode: 'permit', ...over });

test('empty reserve: the wallet-only flow is unchanged (permit 2, approve 2, allowance 1)', () => {
  assert.deepEqual(plan(20n * U, 0n).steps, ['permit', 'createWithDepositPermit']);
  assert.deepEqual(plan(20n * U, 0n, { mode: 'approve' }).steps, ['approve', 'createWithDeposit']);
  assert.deepEqual(plan(20n * U, 0n, { allowance: 20n * U }).steps, ['createWithDeposit']);
  for (const p of [plan(20n * U, 0n), plan(20n * U, 0n, { mode: 'approve' }), plan(20n * U, 0n, { allowance: 20n * U })]) {
    assert.equal(p.fromReserve, 0n);
    assert.equal(p.fromWallet, 20n * U);
    assert.equal(p.prompts, p.steps.length);
  }
});

test('reserve covers it all: one createPolicy, nothing from the wallet', () => {
  const p = plan(20n * U, 25n * U);
  assert.deepEqual(p.steps, ['createFromReserve']);
  assert.equal(p.prompts, 1);
  assert.equal(p.fromReserve, 20n * U);
  assert.equal(p.fromWallet, 0n);
  assert.equal(plan(25n * U, 25n * U).prompts, 1, 'exactly the free balance');
});

test('reserve covers part: the wallet pays only the rest, then the reserve part is added', () => {
  const p = plan(20n * U, 5n * U);
  assert.equal(p.fromReserve, 5n * U);
  assert.equal(p.fromWallet, 15n * U);
  assert.deepEqual(p.steps, ['permit', 'createWithDepositPermit', 'addFromReserve']);
  assert.equal(p.prompts, 3);
  assert.deepEqual(plan(20n * U, 5n * U, { allowance: 15n * U }).steps, ['createWithDeposit', 'addFromReserve']);
  assert.deepEqual(plan(20n * U, 5n * U, { mode: 'approve' }).steps, ['approve', 'createWithDeposit', 'addFromReserve']);
  // the allowance only needs to cover the wallet part, not the total
  assert.equal(plan(20n * U, 5n * U, { allowance: 15n * U }).prompts, 2);
});

test('the split always adds up to the funds', () => {
  for (const [funds, free] of [[1n, 0n], [1n, 1n], [7n * U, 3n * U], [3n * U, 7n * U], [10n * U + 1n, 10n * U]] as const) {
    const p = plan(funds, free);
    assert.equal(p.fromReserve + p.fromWallet, funds);
    assert.ok(p.fromReserve <= free);
  }
});

test('reserve option off: same as an empty reserve', () => {
  assert.deepEqual(plan(20n * U, 50n * U, { useReserve: false }), plan(20n * U, 0n));
});

test('a mix is never more than one prompt over the wallet-only flow', () => {
  for (const mode of ['permit', 'approve'] as const) for (const allowance of [0n, 15n * U]) {
    const mixed = plan(20n * U, 5n * U, { mode, allowance });
    const walletOnly = plan(15n * U, 0n, { mode, allowance });
    assert.equal(mixed.prompts, walletOnly.prompts + 1);
  }
});

test('Max = usable wallet balance + free reserve when the option is on', () => {
  assert.equal(maxProtectionFunds(9_900_000n, 5n * U, true), 14_900_000n);
  assert.equal(maxProtectionFunds(9_900_000n, 5n * U, false), 9_900_000n);
  assert.equal(maxProtectionFunds(0n, 5n * U, true), 5n * U);
});
