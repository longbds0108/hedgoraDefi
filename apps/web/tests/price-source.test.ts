/** Price-source wording for the protect page (lib/price-source.ts). Run with npm test. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { minutes, sourceName, sourceNotice, sourcesOf } from '../lib/price-source.ts';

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
