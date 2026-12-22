/** Price-source wording for the protect page (lib/price-source.ts). Run with npm test. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { minutes, sourceName, sourceNotice, sourcesOf, spreadBps } from '../lib/price-source.ts';

const CIRBTC_USD = '0x791CdfE4251B55D89081a45A1cbBEA521767097d';
const ZERO = '0x0000000000000000000000000000000000000000';

test('names: Chronicle feeds by address, every other feed is the Hedgora relay feed', () => {
  assert.equal(sourceName(CIRBTC_USD), 'Chronicle CIRBTC/USD');
  assert.equal(sourceName(CIRBTC_USD.toLowerCase()), 'Chronicle CIRBTC/USD');
  assert.equal(sourceName('0x5B234eFa8e6A9A2De78C123B4db39c147711263C'), 'Hedgora feed (Pyth Pro relay)');
});

test('sources: a zero pair means one source, the market feed', () => {
  assert.deepEqual(sourcesOf(ZERO, ZERO, '0xabc'), { primary: '0xabc', reference: null });
  assert.deepEqual(sourcesOf(CIRBTC_USD, '0xdef', '0xabc'), { primary: CIRBTC_USD, reference: '0xdef' });
});

test('notice: nothing when the price is fresh and the sources agree', () => {
  assert.equal(sourceNotice({ ageSec: 120, maxAgeSec: 900, deviation: false }), null);
  assert.equal(sourceNotice({ ageSec: 120, maxAgeSec: null, deviation: false }), null);
});

test('notice: a price older than the limit is a warning that names both times', () => {
  const n = sourceNotice({ ageSec: 1200, maxAgeSec: 900, deviation: false });
  assert.equal(n?.tone, 'warning');
  assert.match(n?.body ?? '', /20 min ago; the limit is 15 min/);
});

test('notice: disagreeing sources are a danger notice and win over age', () => {
  const n = sourceNotice({ ageSec: 1200, maxAgeSec: 900, deviation: true });
  assert.equal(n?.tone, 'danger');
});

test('minutes: at least one minute, rounded', () => {
  assert.equal(minutes(0), '1 min');
  assert.equal(minutes(89), '1 min');
  assert.equal(minutes(90), '2 min');
});

test('spread: |a - b| / min in bps, across decimals', () => {
  assert.equal(spreadBps(102_000_000n, 8, 100_000_000n, 8), 200);
  assert.equal(spreadBps(102_000_000n, 8, 10_200_000_000n, 10), 0, '1.02 at 8 and at 10 decimals is the same price');
  assert.equal(spreadBps(0n, 8, 100n, 8), Number.MAX_SAFE_INTEGER, 'a zero price is never called close');
});

test('two sources more than maxDeviationBps apart warn; exactly at the limit does not', () => {
  const at = (spread: number) => sourceNotice({ ageSec: 60, maxAgeSec: 3600, deviation: false, spreadBps: spread, maxDeviationBps: 200 });
  assert.equal(at(200), null);
  const n = at(201);
  assert.equal(n?.tone, 'warning');
  assert.match(n!.body, /201 bps apart; the limit is 200 bps/);
});

test('a stale price is reported before a disagreement, and no spread means no disagreement warning', () => {
  const both = sourceNotice({ ageSec: 7200, maxAgeSec: 3600, deviation: false, spreadBps: 900, maxDeviationBps: 200 });
  assert.match(both!.title, /out of date/);
  assert.equal(sourceNotice({ ageSec: 60, maxAgeSec: 3600, deviation: false, spreadBps: null, maxDeviationBps: 200 }), null);
});
