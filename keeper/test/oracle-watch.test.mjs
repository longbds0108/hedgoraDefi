// Unit tests for the price-source watch (oracle-watch.mjs). Run: node --test test/oracle-watch.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseOracleGroups, deviationBps, evaluateOracle } from '../oracle-watch.mjs';

const A = '0x791cdfe4251b55d89081a45a1cbbea521767097d';
const B = '0x4640b2af58f6efc32b524c61e59c99d3845ad7c1';
const C = '0xa86aa49c9533f87da825a37635afca2e53f6df28';
const NOW = 1_800_000_000;
const USE = 900; // the contract's maxOracleAge on v5
const ALERT = 1800; // ORACLE_ALERT_AGE_SEC
const fresh = (price, dec = 8, age = 60) => ({ price, decimals: dec, updatedAt: NOW - age });
const P = 8_000_000_000_000n;
const run = (readings, maxDeviationBps = 200) =>
  evaluateOracle({ readings, now: NOW, maxAgeSec: ALERT, useAgeSec: USE, maxDeviationBps });
const types = (r) => r.alerts.map((a) => a.type);

test('parseOracleGroups: lower-cases, keeps priority order, empty is no groups, malformed throws', () => {
  assert.deepEqual(parseOracleGroups(''), []);
  assert.deepEqual(parseOracleGroups(`0x791CdfE4251B55D89081a45A1cbBEA521767097d:${B}`), [{ sources: [A, B] }]);
  assert.deepEqual(parseOracleGroups(`${A}:${B}:${C}`), [{ sources: [A, B, C] }]);
  assert.throws(() => parseOracleGroups('0x1234:0x5678'), /1 to 3 addresses/);
  assert.throws(() => parseOracleGroups(`${A}:${B}:${C}:${A}`), /1 to 3 addresses/);
});

test('deviationBps: 2 % apart is 200 bps, equal prices are 0, different decimals compare by value', () => {
  assert.equal(deviationBps(80_000n * 10n ** 8n, 8, 81_600n * 10n ** 8n, 8), 200);
  assert.equal(deviationBps(80_000n * 10n ** 8n, 8, 80_000n * 10n ** 8n, 8), 0);
  assert.equal(deviationBps(80_000n * 10n ** 8n, 8, 80_000n * 10n ** 18n, 18), 0);
});

test('evaluate: fresh and in agreement gives no alerts, and the primary is in use', () => {
  const r = run([fresh(P), fresh(P + 10_000_000_000n)]);
  assert.deepEqual(r.alerts, []);
  assert.equal(r.inUse, 0);
  assert.deepEqual(r.ages, [60, 60]);
});

test('evaluate: a primary older than the alert age is stale, and a fallback is then in use', () => {
  const r = run([fresh(P, 8, 1801), fresh(P)]);
  assert.deepEqual(types(r), ['oracle-stale', 'oracle-fallback']);
  assert.equal(r.inUse, 1);
});

test('evaluate: exactly 30 minutes is not stale, 30 minutes and one second is', () => {
  assert.equal(types(run([fresh(P, 8, 1800), fresh(P)])).includes('oracle-stale'), false);
  assert.equal(types(run([fresh(P, 8, 1801), fresh(P)])).includes('oracle-stale'), true);
});

test('evaluate: an unreadable primary is an oracle-stale alert', () => {
  const r = run([null, fresh(P)]);
  assert.equal(r.alerts.find((a) => a.type === 'oracle-stale').summary, 'primary feed cannot be read');
  assert.equal(r.inUse, 1);
});

test('evaluate: primary stale for the contract but under the alert age: fallback alert only', () => {
  const r = run([fresh(P, 8, 1000), fresh(P, 8, 300)]);
  assert.deepEqual(types(r), ['oracle-fallback']);
  assert.equal(r.inUse, 1, 'Chainlink, 5 min old');
});

test('evaluate: all three sources stale or unreadable is oracle-none', () => {
  const r = run([fresh(P, 8, 1000), null, fresh(P, 8, 2000)]);
  assert.equal(r.inUse, -1);
  assert.ok(types(r).includes('oracle-none'));
});

test('evaluate: a stale Chronicle alone raises no alert (it does not block anything)', () => {
  assert.deepEqual(run([fresh(P), fresh(P), fresh(P, 8, 1000)]).alerts, []);
});

test('evaluate: two fresh sources over the limit alert, at the limit do not', () => {
  const at = (bps) => run([fresh(P), fresh(P + (P * BigInt(bps)) / 10_000n)]);
  assert.deepEqual(at(200).alerts, []);
  const over = at(250);
  assert.equal(over.alerts[0].type, 'oracle-deviation');
  assert.equal(over.deviationBps, 250);
});

test('evaluate: the deviation compares fresh sources only, the widest pair counts', () => {
  // Chainlink is stale and far off: not compared. Chronicle fresh and 300 bps off the primary: alerts.
  const stale = run([fresh(P), fresh(P * 2n, 8, 1000), fresh(P)]);
  assert.equal(types(stale).includes('oracle-deviation'), false);
  const wide = run([fresh(P), fresh(P), fresh(P + (P * 300n) / 10_000n)]);
  assert.equal(types(wide).includes('oracle-deviation'), true);
  assert.equal(wide.deviationBps, 300);
});
