/** Terms copied from a legacy policy: the 2.00 floor with the tip, and the saved prefill store. Run with npm test. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { migrateTerms, parsePrefills, prefillFor, savePrefill, type PolicyTerms, type StoredPrefill } from '../lib/migration.ts';
import { tipFor, DEFAULT_TIP_BPS, DEFAULT_TIP_MAX_6DP } from '../lib/tip.ts';

const base = (maxPerExecution: bigint, tipBps = DEFAULT_TIP_BPS, tipMax = DEFAULT_TIP_MAX_6DP): PolicyTerms => ({
  trigger: 1_300000000000000000n, target: 1_500000000000000000n, maxPerExecution, dailyLimit: 10_000000n,
  cooldown: 60, expiryDays: 90, tipBps, tipMax, funds: 20_000000n,
});
const TWO = 2_000000n;

test('a limit that already leaves 2.00 after the tip is carried over unchanged', () => {
  const m = migrateTerms(base(5_000000n), 6);
  assert.equal(m.adjusted, false);
  assert.equal(m.maxPerExecution, 5_000000n);
});

test('a limit under the floor is raised to the smallest value that keeps maxPer − tip ≥ 2.00', () => {
  const m = migrateTerms(base(2_000000n), 6);
  assert.equal(m.adjusted, true);
  assert.equal(m.maxPerExecution, m.floor);
  assert.ok(m.maxPerExecution - tipFor(m.maxPerExecution, DEFAULT_TIP_BPS, DEFAULT_TIP_MAX_6DP) >= TWO);
  // One step lower would break the rule: the floor is the smallest value.
  const below = m.maxPerExecution - 1n;
  assert.ok(below - tipFor(below, DEFAULT_TIP_BPS, DEFAULT_TIP_MAX_6DP) < TWO);
});

test('the default tip puts the floor at 2.01 (see lib/presets.ts minRepayBudget)', () => {
  assert.equal(migrateTerms(base(2_000000n), 6).floor, 2_010000n);
});

test('a larger tip raises the floor, and the result still satisfies the rule', () => {
  const tipMax = 100_000n; // 0.10
  const m = migrateTerms(base(2_000000n, 50, tipMax), 6);
  assert.ok(m.maxPerExecution - tipFor(m.maxPerExecution, 50, tipMax) >= TWO);
  assert.ok(m.floor > 2_010000n);
});

test('the other terms are carried over exactly', () => {
  const old = base(1_000000n);
  const m = migrateTerms(old, 6);
  assert.equal(m.trigger, old.trigger);
  assert.equal(m.target, old.target);
  assert.equal(m.dailyLimit, old.dailyLimit);
  assert.equal(m.funds, old.funds);
  assert.equal(m.cooldown, old.cooldown);
  assert.equal(m.expiryDays, old.expiryDays);
  assert.equal(m.tipBps, old.tipBps);
  assert.equal(m.tipMax, old.tipMax);
});

const prefill = (over: Partial<StoredPrefill> = {}): StoredPrefill => ({
  adapter: '0xCa8C814E0F2e63331765CF16154F7a655AD2d4CC', positionId: '0xAB', trigger: '1', target: '2', maxPerExecution: '3',
  dailyLimit: '4', cooldown: 60, expiryDays: 90, tipBps: 10, tipMax: '5', funds: '6', version: 5, savedAt: 0, ...over,
});

test('parsePrefills ignores malformed storage', () => {
  assert.deepEqual(parsePrefills(null), []);
  assert.deepEqual(parsePrefills('{not json'), []);
  assert.deepEqual(parsePrefills('{"a":1}'), []);
  assert.equal(parsePrefills(JSON.stringify([prefill(), { foo: 1 }])).length, 1);
});

test('prefillFor matches the adapter and the position id without regard to case', () => {
  const list = [prefill()];
  assert.ok(prefillFor(list, '0xca8c814e0f2e63331765cf16154f7a655ad2d4cc', '0xab'));
  assert.equal(prefillFor(list, '0xca8c814e0f2e63331765cf16154f7a655ad2d4cc', '0xac'), null);
});

test('savePrefill replaces the entry for the same loan and keeps the others', () => {
  const other = prefill({ positionId: '0xCD' });
  const list = savePrefill([prefill({ maxPerExecution: '1' }), other], prefill({ positionId: '0xab', maxPerExecution: '9' }));
  assert.equal(list.length, 2);
  assert.equal(prefillFor(list, prefill().adapter, '0xAB')?.maxPerExecution, '9');
  assert.ok(list.includes(other));
});
