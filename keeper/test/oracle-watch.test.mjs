// Unit tests for the Chronicle / Pyth oracle watch (oracle-watch.mjs). Run: node --test test/oracle-watch.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseOraclePairs, deviationBps, evaluateOracle } from '../oracle-watch.mjs';

const A = '0x791cdfe4251b55d89081a45a1cbbea521767097d';
const B = '0x4640b2af58f6efc32b524c61e59c99d3845ad7c1';
const NOW = 1_800_000_000;
const fresh = (price, dec = 8, age = 60) => ({ price, decimals: dec, updatedAt: NOW - age });

test('parseOraclePairs: lower-cases addresses, empty is no pairs, malformed throws', () => {
  assert.deepEqual(parseOraclePairs(''), []);
  assert.deepEqual(parseOraclePairs(`0x791CdfE4251B55D89081a45A1cbBEA521767097d:${B}`), [{ primary: A, reference: B }]);
  assert.throws(() => parseOraclePairs('0x1234:0x5678'), /primary:reference/);
});

test('deviationBps: 2 % apart is 200 bps, equal prices are 0, different decimals compare by value', () => {
  assert.equal(deviationBps(80_000n * 10n ** 8n, 8, 81_600n * 10n ** 8n, 8), 200);
  assert.equal(deviationBps(80_000n * 10n ** 8n, 8, 80_000n * 10n ** 8n, 8), 0);
  assert.equal(deviationBps(80_000n * 10n ** 8n, 8, 80_000n * 10n ** 18n, 18), 0);
});

test('evaluate: fresh and in agreement gives no alerts', () => {
  const r = evaluateOracle({ readings: { primary: fresh(8_000_000_000_000n), reference: fresh(8_010_000_000_000n) }, now: NOW, maxAgeSec: 1800, maxDeviationBps: 200 });
  assert.deepEqual(r.alerts, []);
  assert.equal(r.primaryAgeSec, 60);
});

test('evaluate: a feed older than the alert age is stale, and the name says which', () => {
  const r = evaluateOracle({ readings: { primary: fresh(8_000_000_000_000n, 8, 1801), reference: fresh(8_000_000_000_000n) }, now: NOW, maxAgeSec: 1800, maxDeviationBps: 200 });
  assert.equal(r.alerts.length, 1);
  assert.equal(r.alerts[0].type, 'oracle-stale');
  assert.equal(r.alerts[0].name, 'primary');
});

test('evaluate: exactly 30 minutes is not stale, 30 minutes and one second is', () => {
  const at = (age) => evaluateOracle({ readings: { primary: fresh(8_000_000_000_000n, 8, age), reference: fresh(8_000_000_000_000n) }, now: NOW, maxAgeSec: 1800, maxDeviationBps: 200 });
  assert.deepEqual(at(1800).alerts, []);
  assert.equal(at(1801).alerts[0].type, 'oracle-stale');
});

test('evaluate: a feed that cannot be read is an oracle-stale alert for that feed', () => {
  const r = evaluateOracle({ readings: { primary: fresh(8_000_000_000_000n), reference: null }, now: NOW, maxAgeSec: 1800, maxDeviationBps: 200 });
  assert.equal(r.alerts[0].type, 'oracle-stale');
  assert.equal(r.alerts[0].name, 'reference');
});

test('evaluate: deviation over the limit alerts, at the limit does not', () => {
  const base = 8_000_000_000_000n;
  const at = (bps) => evaluateOracle({ readings: { primary: fresh(base), reference: fresh(base + (base * BigInt(bps)) / 10_000n) }, now: NOW, maxAgeSec: 1800, maxDeviationBps: 200 });
  assert.deepEqual(at(200).alerts, []);
  const over = at(250);
  assert.equal(over.alerts[0].type, 'oracle-deviation');
  assert.equal(over.deviationBps, 250);
});
