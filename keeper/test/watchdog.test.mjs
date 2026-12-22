import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keeperHealthAlert, checkKeepers } from '../watchdog.mjs';
import { evaluateOracle, deviationBps } from '../oracle-watch.mjs';

const URL_ = 'https://keeper.example/health';
const NOW = Date.parse('2026-12-22T12:00:00Z');
const iso = (ms) => new Date(ms).toISOString();

test('keeper dead: a round older than one hour alerts', () => {
  const a = keeperHealthAlert({ url: URL_, health: { lastRoundAt: iso(NOW - 3601_000) }, now: NOW });
  assert.equal(a.type, 'keeper-dead');
  assert.match(a.summary, /3601s ago/);
});

test('keeper alive: a round within one hour does not alert', () => {
  assert.equal(keeperHealthAlert({ url: URL_, health: { lastRoundAt: iso(NOW - 3600_000) }, now: NOW }), null);
  assert.equal(keeperHealthAlert({ url: URL_, health: { lastRoundAt: iso(NOW - 5_000) }, now: NOW }), null);
});

test('keeper dead: health unreadable or no round yet', () => {
  assert.equal(keeperHealthAlert({ url: URL_, error: 'ECONNREFUSED', now: NOW }).type, 'keeper-dead');
  assert.equal(keeperHealthAlert({ url: URL_, health: { lastRoundAt: null }, now: NOW }).type, 'keeper-dead');
});

test('checkKeepers: a 503 body is read, a network error alerts, no throw', async () => {
  const fetchImpl = async (url) => {
    if (url.includes('down')) throw new Error('fetch failed');
    return { status: 503, json: async () => ({ ok: false, lastRoundAt: iso(NOW - 10_000) }) };
  };
  const alerts = await checkKeepers(['https://down/health', 'https://up/health'], { now: NOW, fetchImpl });
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].key, 'https://down/health');
});

test('feed older than 30 minutes alerts; 200 bps two-source deviation alerts', () => {
  const fresh = { price: 100_000_000n, decimals: 8, updatedAt: NOW / 1000 - 60 };
  const stale = { price: 100_000_000n, decimals: 8, updatedAt: NOW / 1000 - 1801 };
  const r = evaluateOracle({ readings: { primary: stale, reference: fresh }, now: NOW / 1000, maxAgeSec: 1800, maxDeviationBps: 200 });
  assert.ok(r.alerts.some((a) => a.type === 'oracle-stale' && a.name === 'primary'));

  // 2.00 % apart is exactly 200 bps: not above the limit; 2.01 % is
  const ref = { price: 100_000_000n, decimals: 8, updatedAt: NOW / 1000 };
  const at200 = { price: 102_000_000n, decimals: 8, updatedAt: NOW / 1000 };
  const at201 = { price: 102_010_000n, decimals: 8, updatedAt: NOW / 1000 };
  const d200 = evaluateOracle({ readings: { primary: at200, reference: ref }, now: NOW / 1000, maxAgeSec: 1800, maxDeviationBps: 200 });
  const d201 = evaluateOracle({ readings: { primary: at201, reference: ref }, now: NOW / 1000, maxAgeSec: 1800, maxDeviationBps: 200 });
  assert.equal(d200.alerts.filter((a) => a.type === 'oracle-deviation').length, 0, `${d200.deviationBps} bps is not above 200`);
  assert.equal(d201.alerts.filter((a) => a.type === 'oracle-deviation').length, 1, `${d201.deviationBps} bps is above 200`);
  assert.equal(deviationBps(102_000_000n, 8, 100_000_000n, 8), 200);
});
