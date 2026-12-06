// Unit tests for keeper/price-source.mjs. No network: fetch is replaced by a stub.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertNoJump, fetchCoinbasePrice, fetchHyperliquidPrice, fetchPrice, parsePairs, parseScaled } from '../price-source.mjs';

const FEED = '0xE7DdBb48f45c13D01869beF58d7231D0972f4d35';
const FEED_EUR = '0x7a4b134ed5826b86839AB10c81D99786B9549626';

test('parseScaled: exact decimal to 8 digits, extra digits truncated', () => {
  assert.equal(parseScaled('46664.24'), 4666424000000n);
  assert.equal(parseScaled('43300.375'), 4330037500000n);
  assert.equal(parseScaled('46704.5'), 4670450000000n);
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

test('parsePairs: default source is coinbase; explicit source and pair are kept', () => {
  const m = parsePairs(`${FEED}=BTC-USD, ${FEED_EUR}=coinbase:BTC-EUR, 0x0000000000000000000000000000000000000001=hyperliquid:BTC-USD`);
  assert.deepEqual(m.get(FEED.toLowerCase()), { source: 'coinbase', pair: 'BTC-USD' });
  assert.deepEqual(m.get(FEED_EUR.toLowerCase()), { source: 'coinbase', pair: 'BTC-EUR' });
  assert.deepEqual(m.get('0x0000000000000000000000000000000000000001'), { source: 'hyperliquid', pair: 'BTC-USD' });
  assert.equal(parsePairs('').size, 0);
});

test('parsePairs: rejects bad entries, unknown sources, and hyperliquid for a non-USD quote', () => {
  assert.throws(() => parsePairs('0x123=BTC-USD'), /bad MOCK_PRICE_PAIRS/);
  assert.throws(() => parsePairs(`${FEED}=btc-usd`), /bad MOCK_PRICE_PAIRS/);
  assert.throws(() => parsePairs(`${FEED}=BTC-USD=EUR`), /bad MOCK_PRICE_PAIRS/);
  assert.throws(() => parsePairs(`${FEED}=kraken:BTC-USD`), /bad MOCK_PRICE_PAIRS/);
  assert.throws(() => parsePairs(`${FEED_EUR}=hyperliquid:BTC-EUR`), /USD quotes only/);
});

function stub(body, { ok = true, status = 200 } = {}) {
  const calls = [];
  const fetchImpl = async (url, opts) => { calls.push({ url, opts }); return { ok, status, json: async () => body }; };
  return { fetchImpl, calls };
}

test('fetchCoinbasePrice: public spot endpoint, no key, 8-decimal price', async () => {
  const { fetchImpl, calls } = stub({ data: { amount: '46664.24', base: 'BTC', currency: 'USD' } });
  const p = await fetchCoinbasePrice('BTC-USD', { baseUrl: 'https://example.test', fetchImpl });
  assert.equal(p, 4666424000000n);
  assert.equal(calls[0].url, 'https://example.test/v2/prices/BTC-USD/spot');
  assert.equal(calls[0].opts.headers.authorization, undefined, 'no credential is sent');
});

test('fetchCoinbasePrice: refuses an HTTP error, another pair, or a bad amount', async () => {
  await assert.rejects(fetchCoinbasePrice('BTC-USD', { fetchImpl: stub({}, { ok: false, status: 503 }).fetchImpl }), /HTTP 503/);
  await assert.rejects(fetchCoinbasePrice('BTC-USD', { fetchImpl: stub({ data: { amount: '1', base: 'ETH', currency: 'USD' } }).fetchImpl }), /another pair/);
  await assert.rejects(fetchCoinbasePrice('BTC-EUR', { fetchImpl: stub({ data: { amount: '1', base: 'BTC', currency: 'USD' } }).fetchImpl }), /another pair/);
  await assert.rejects(fetchCoinbasePrice('BTC-USD', { fetchImpl: stub({ data: { amount: 'NaN', base: 'BTC', currency: 'USD' } }).fetchImpl }), /not a positive decimal/);
  await assert.rejects(fetchCoinbasePrice('btc-usd', { fetchImpl: stub({}).fetchImpl }), /bad pair/);
});

test('fetchHyperliquidPrice: POSTs allMids to /info with no key and reads the BTC mid', async () => {
  const { fetchImpl, calls } = stub({ BTC: '46704.5', ETH: '1433.95' });
  const p = await fetchHyperliquidPrice('BTC-USD', { baseUrl: 'https://hl.test', fetchImpl });
  assert.equal(p, 4670450000000n);
  assert.equal(calls[0].url, 'https://hl.test/info');
  assert.equal(calls[0].opts.method, 'POST');
  assert.deepEqual(JSON.parse(calls[0].opts.body), { type: 'allMids' });
  assert.equal(calls[0].opts.headers.authorization, undefined, 'no credential is sent');
});

test('fetchHyperliquidPrice: refuses an HTTP error, a missing coin, a non-USD pair, a bad value', async () => {
  await assert.rejects(fetchHyperliquidPrice('BTC-USD', { fetchImpl: stub({}, { ok: false, status: 429 }).fetchImpl }), /HTTP 429/);
  await assert.rejects(fetchHyperliquidPrice('BTC-USD', { fetchImpl: stub({ ETH: '1' }).fetchImpl }), /no BTC mid/);
  await assert.rejects(fetchHyperliquidPrice('BTC-USD', { fetchImpl: stub({ BTC: 46704.5 }).fetchImpl }), /no BTC mid/, 'number, not string');
  await assert.rejects(fetchHyperliquidPrice('BTC-USD', { fetchImpl: stub({ BTC: '-1' }).fetchImpl }), /not a positive decimal/);
  await assert.rejects(fetchHyperliquidPrice('BTC-EUR', { fetchImpl: stub({ BTC: '1' }).fetchImpl }), /needs a -USD pair/);
});

test('fetchPrice: dispatches on the source named in the mapping', async () => {
  const cb = stub({ data: { amount: '43208.085', base: 'BTC', currency: 'EUR' } });
  assert.equal(await fetchPrice({ source: 'coinbase', pair: 'BTC-EUR' }, { coinbaseUrl: 'https://cb.test', fetchImpl: cb.fetchImpl }), 4320808500000n);
  assert.equal(cb.calls[0].url, 'https://cb.test/v2/prices/BTC-EUR/spot');
  const hl = stub({ BTC: '46704.5' });
  assert.equal(await fetchPrice({ source: 'hyperliquid', pair: 'BTC-USD' }, { hyperliquidUrl: 'https://hl.test', fetchImpl: hl.fetchImpl }), 4670450000000n);
  assert.equal(hl.calls[0].url, 'https://hl.test/info');
});
