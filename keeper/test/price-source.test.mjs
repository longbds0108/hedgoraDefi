// Unit tests for keeper/price-source.mjs. No network: fetch is replaced by a stub.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertNoJump, fetchSpotPrice, parsePairs, parseScaled } from '../price-source.mjs';

const FEED = '0xE7DdBb48f45c13D01869beF58d7231D0972f4d35';
const FEED_EUR = '0x7a4b134ed5826b86839AB10c81D99786B9549626';

test('parseScaled: exact decimal to 8 digits, extra digits truncated', () => {
  assert.equal(parseScaled('46664.24'), 4666424000000n);
  assert.equal(parseScaled('43300.375'), 4330037500000n);
  assert.equal(parseScaled('80000'), 8000000000000n);
  assert.equal(parseScaled('1.123456789'), 112345678n);
});

test('parseScaled: rejects zero, negatives and non-numbers', () => {
  for (const bad of ['0', '0.0', '-1', 'abc', '', '1e5', '1,000']) {
    assert.throws(() => parseScaled(bad), /not a positive decimal|must be positive/, `accepted ${bad}`);
  }
});

test('assertNoJump: allows a move up to 50 %, refuses more', () => {
  assert.doesNotThrow(() => assertNoJump(8000000000000n, 4666424000000n)); // about -42 %
  assert.throws(() => assertNoJump(8000000000000n, 3000000000000n), /more than 50%/); // -62.5 %
  assert.doesNotThrow(() => assertNoJump(0n, 4666424000000n)); // no previous price: nothing to compare
});

test('parsePairs: maps lower-case feed to pair; rejects bad entries', () => {
  const m = parsePairs(`${FEED}=BTC-USD, ${FEED_EUR}=BTC-EUR`);
  assert.equal(m.get(FEED.toLowerCase()), 'BTC-USD');
  assert.equal(m.get(FEED_EUR.toLowerCase()), 'BTC-EUR');
  assert.equal(parsePairs('').size, 0);
  assert.throws(() => parsePairs('0x123=BTC-USD'), /bad MOCK_PRICE_PAIRS/);
  assert.throws(() => parsePairs(`${FEED}=btc-usd`), /bad MOCK_PRICE_PAIRS/);
  assert.throws(() => parsePairs(`${FEED}=BTC-USD=EUR`), /bad MOCK_PRICE_PAIRS/);
});

function stub(body, { ok = true, status = 200 } = {}) {
  const calls = [];
  const fetchImpl = async (url, opts) => { calls.push({ url, opts }); return { ok, status, json: async () => body }; };
  return { fetchImpl, calls };
}

test('fetchSpotPrice: calls the public spot endpoint with no key and returns 8-decimal price', async () => {
  const { fetchImpl, calls } = stub({ data: { amount: '46664.24', base: 'BTC', currency: 'USD' } });
  const p = await fetchSpotPrice('BTC-USD', { baseUrl: 'https://example.test', fetchImpl });
  assert.equal(p, 4666424000000n);
  assert.equal(calls[0].url, 'https://example.test/v2/prices/BTC-USD/spot');
  assert.equal(calls[0].opts.headers.authorization, undefined, 'no credential is sent');
});

test('fetchSpotPrice: refuses an HTTP error, another pair, or a bad amount', async () => {
  await assert.rejects(fetchSpotPrice('BTC-USD', { fetchImpl: stub({}, { ok: false, status: 503 }).fetchImpl }), /HTTP 503/);
  await assert.rejects(fetchSpotPrice('BTC-USD', { fetchImpl: stub({ data: { amount: '1', base: 'ETH', currency: 'USD' } }).fetchImpl }), /another pair/);
  await assert.rejects(fetchSpotPrice('BTC-EUR', { fetchImpl: stub({ data: { amount: '1', base: 'BTC', currency: 'USD' } }).fetchImpl }), /another pair/);
  await assert.rejects(fetchSpotPrice('BTC-USD', { fetchImpl: stub({ data: { amount: 'NaN', base: 'BTC', currency: 'USD' } }).fetchImpl }), /not a positive decimal/);
  await assert.rejects(fetchSpotPrice('btc-usd', { fetchImpl: stub({}).fetchImpl }), /bad pair/);
});
