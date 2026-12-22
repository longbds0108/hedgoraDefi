/** Price-source wording for the protect page (lib/price-source.ts). Run with npm test. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  chronicleStaleNotice, fallbackNotice, minutes, orderedSources, roleOf, sourceInUse, sourceName, sourceNotice, spreadBps,
} from '../lib/price-source.ts';

const CIRBTC_USD = '0x791CdfE4251B55D89081a45A1cbBEA521767097d';
const ZERO = '0x0000000000000000000000000000000000000000';

test('names: Chronicle feeds by address, every other feed is the Hedgora relay feed', () => {
  assert.equal(sourceName(CIRBTC_USD), 'Chronicle CIRBTC/USD');
  assert.equal(sourceName(CIRBTC_USD.toLowerCase()), 'Chronicle CIRBTC/USD');
  assert.equal(sourceName('0x5B234eFa8e6A9A2De78C123B4db39c147711263C'), 'Hedgora feed (Pyth Pro relay)');
});

test('sources: an empty list means one source, the market feed; zero entries are dropped', () => {
  assert.deepEqual(orderedSources([], '0xabc'), ['0xabc']);
  assert.deepEqual(orderedSources([ZERO, ZERO], '0xabc'), ['0xabc']);
  assert.deepEqual(orderedSources(['0x1', '0x2', '0x3'], '0xabc'), ['0x1', '0x2', '0x3'], 'kept in priority order');
});

test('roles: Chronicle by address, otherwise by position (primary Pyth Pro, second Chainlink)', () => {
  assert.equal(roleOf('0x2E4E1017699EecE3251503D4081FC8C52f63B9A9', 1), 'Chronicle');
  assert.equal(roleOf('0x5B234eFa8e6A9A2De78C123B4db39c147711263C', 0), 'Pyth Pro');
  assert.equal(roleOf('0xdeadbeef00000000000000000000000000000000', 1), 'Chainlink');
  assert.equal(roleOf('0xdeadbeef00000000000000000000000000000000', 2), 'Source');
});

test('in use: the first fresh source in priority order; none when all are stale or unreadable', () => {
  assert.equal(sourceInUse([{ ageSec: 60 }, { ageSec: 300 }], 900), 0);
  assert.equal(sourceInUse([{ ageSec: 7200 }, { ageSec: 300 }, { ageSec: 10 }], 900), 1, 'Chainlink, not Chronicle');
  assert.equal(sourceInUse([{ ageSec: null }, { ageSec: 60 }], 900), 1, 'an unreadable primary is skipped');
  assert.equal(sourceInUse([{ ageSec: 7200 }, { ageSec: null }], 900), -1);
});

test('fallback warning: only when the primary is not the source in use', () => {
  assert.equal(fallbackNotice(0, 'Pyth Pro'), null);
  const n = fallbackNotice(1, 'Chainlink');
  assert.equal(n?.tone, 'warning');
  assert.match(n!.title, /Chainlink/);
});

test('Chronicle stale warning: stale or unreadable Chronicle says it is not compared, and does not block', () => {
  assert.equal(chronicleStaleNotice(false), null);
  assert.match(chronicleStaleNotice(true)!.body, /not compared/);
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
