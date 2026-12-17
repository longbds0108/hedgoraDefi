/**
 * The simulator must agree with ProtectionManager to the last base unit.
 * Expected numbers are copied from real Arc Testnet ProtectionExecuted events (policy #3, 2026-12-05)
 * and from the Foundry fixture in contracts/test/Boundaries.t.sol.
 * Run: node --test tests/   (Node 22.6+ strips the types)
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compute, splitBudget, w } from '../lib/risk.ts';

const base = { quantity: w('0.0005'), price: w('80000'), lt: w('0.8'), trigger: w('1.7'), target: w('1.9'), allocation: w('3'), maxPerExecution: w('1'), remainingDaily: w('1.5') };

test('testnet tx 0xa35c6abe…: debt 21 -> 20, capped by maxPerExecution', () => {
  const r = compute({ ...base, debt: w('21') });
  assert.equal(r.hf, 1523809523809523809n); // hfBefore in the event
  assert.equal(r.desiredRepay, w('4.157895')); // quote().desired
  assert.equal(r.actualRepay, w('1'));
  assert.equal(r.limitedBy, 'per-execution');
  assert.equal(r.postHF, 1600000000000000000n); // hfAfter in the event
});

test('testnet tx 0x4d01bd0a…: 0.5 left today, capped by the daily limit', () => {
  const r = compute({ ...base, debt: w('20'), allocation: w('2'), remainingDaily: w('0.5') });
  assert.equal(r.actualRepay, w('0.5'));
  assert.equal(r.limitedBy, 'daily');
  assert.equal(r.postHF, 1641025641025641025n);
});

test('testnet tx 0x45e4b637…: allocation 1.5 binds', () => {
  const r = compute({ ...base, debt: w('19.5'), allocation: w('1.5'), maxPerExecution: w('5'), remainingDaily: w('8.5') });
  assert.equal(r.desiredRepay, w('2.657895'));
  assert.equal(r.actualRepay, w('1.5'));
  assert.equal(r.limitedBy, 'allocation');
  assert.equal(r.postHF, 1777777777777777777n);
});

test('Foundry fixture: HF exactly at trigger is triggered, desired 1,000 at price 60,000', () => {
  const f = { quantity: w('0.1'), lt: w('0.8'), debt: w('4000'), trigger: w('1.3'), target: w('1.6'), allocation: w('3000'), maxPerExecution: w('3000'), remainingDaily: w('3000') };
  const at = compute({ ...f, price: w('65000') });
  assert.equal(at.hf, w('1.3'));
  assert.equal(at.triggered, true);
  const drop = compute({ ...f, price: w('60000') });
  assert.equal(drop.desiredRepay, w('1000'));
  assert.ok(drop.postHF! >= w('1.6'));
});

test('collateral value is truncated to 1e-6 like the market', () => {
  // 0.1 cirBTC at 65,000.00000999: value 6,500.000000999 -> 6,500.000000, HF stays exactly 1.3
  const r = compute({ quantity: w('0.1'), price: w('65000.00000999'), lt: w('0.8'), debt: w('4000'), trigger: w('1.3'), target: w('1.6'), allocation: 0n, maxPerExecution: 0n, remainingDaily: 0n });
  assert.equal(r.hf, w('1.3'));
});

// Executor tip (ProtectionManager v2), numbers from contracts/test/Permissionless.t.sol (USDC base units).
const U = 1_000_000n;
test('Permissionless.t.sol: desired 1,000 + 0.5% tip > 1,000 budget -> amount 995, tip 4.975', () => {
  assert.deepEqual(splitBudget(1_000n * U, 4_000n * U, 1_000n * U, 50, 100n * U), { amount: 995n * U, tip: 4_975_000n });
});
test('Permissionless.t.sol: tip capped by tipMax -> amount 999, tip 1', () => {
  assert.deepEqual(splitBudget(1_000n * U, 4_000n * U, 1_000n * U, 50, 1n * U), { amount: 999n * U, tip: 1n * U });
});
test('Permissionless.t.sol: tip is zero unless both tipBps and tipMax are set', () => {
  assert.deepEqual(splitBudget(1_000n * U, 4_000n * U, 1_000n * U, 50, 0n), { amount: 1_000n * U, tip: 0n });
  assert.deepEqual(splitBudget(1_000n * U, 4_000n * U, 1_000n * U, 0, 100n * U), { amount: 1_000n * U, tip: 0n });
});
test('amount + tip never exceeds the budget', () => {
  for (const [desired, budget, bps, max] of [[7n, 7n, 50, 1n], [10_000n, 9_999n, 50, 10_000n], [1n, 1n, 50, 5n], [123_456n, 100_000n, 37, 300n]] as const) {
    const r = splitBudget(desired, 10n ** 12n, budget, bps, max);
    assert.ok(r.amount + r.tip <= budget, `${desired}/${budget}`);
    const share = (r.amount * BigInt(bps)) / 10_000n;
    assert.ok(r.tip <= max && r.tip <= r.amount && r.tip <= (share > 10_000n ? share : 10_000n), 'the share, or the 0.01 floor');
  }
});
test('compute() with a tip matches the Foundry fixture split', () => {
  const f = { quantity: w('0.1'), lt: w('0.8'), debt: w('4000'), trigger: w('1.3'), target: w('1.6'), allocation: w('3000'), maxPerExecution: w('1000'), remainingDaily: w('1500'), price: w('60000') };
  const r = compute({ ...f, tipBps: 50, tipMax: w('100') });
  assert.equal(r.actualRepay, w('995'));
  assert.equal(r.tip, w('4.975'));
  assert.equal(compute(f).tip, 0n);
});
