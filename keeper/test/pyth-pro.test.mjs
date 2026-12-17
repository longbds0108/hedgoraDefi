// Unit tests for the Pyth Pro price source (price-source.mjs) and feed-refresher's pyth-pro helpers. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decodePythProUpdate, fetchPythProUpdate, pythProPrice } from '../price-source.mjs';
import { HOLD_SEC, askFor, decide, livePythPro, retryWaitSec } from '../feed-refresher.mjs';

const FIX = JSON.parse(readFileSync(new URL('./fixtures/pyth-pro-updates.json', import.meta.url), 'utf8'));
const TOKEN = 'test-token-not-real';

test('decode: the real signed BTC/USD + EUR/USD update reads like the API parsed it', () => {
  const d = decodePythProUpdate(FIX.btcUsdEurUsd.update);
  assert.equal(d.timestampUs, BigInt(FIX.btcUsdEurUsd.parsed.timestampUs));
  for (const f of FIX.btcUsdEurUsd.parsed.priceFeeds) {
    const got = d.feeds.get(f.priceFeedId);
    assert.equal(got.price, BigInt(f.price));
    assert.equal(got.exponent, f.exponent);
    assert.equal(got.updatedUs, BigInt(f.feedUpdateTimestamp));
  }
  assert.equal(decodePythProUpdate(FIX.btcUsd.update).feeds.size, 1);
});

test('price: same integer maths as PythProFeedRelay (contracts/test/PythProFeedRelay.t.sol)', () => {
  const d = decodePythProUpdate(FIX.btcUsdEurUsd.update);
  assert.equal(pythProPrice(d.feeds.get(1)), 4_762_328_649_947n);
  assert.equal(pythProPrice(d.feeds.get(1), d.feeds.get(327)), 4_410_216_930_236n);
  assert.equal(pythProPrice({ price: 4_762_504_229_200n, exponent: -8 }, null, 18), 47_625_042_292_000_000_000_000n);
  assert.throws(() => pythProPrice({ price: 0n, exponent: -8 }), /base price missing/);
});

test('decode: refuses another envelope, a wrong length, extra bytes and a property the relay does not read', () => {
  const hex = FIX.btcUsd.update.slice(2);
  assert.throws(() => decodePythProUpdate('0x00' + hex.slice(2)), /not a Pyth Pro EVM update/);
  assert.throws(() => decodePythProUpdate('0x' + hex + '00'), /length does not match/);
  // payload with property 3 (confidence) instead of exponent
  const payload = Buffer.concat([Buffer.from('93c7d375', 'hex'), Buffer.alloc(8), Buffer.from([3, 1, 0, 0, 0, 1, 2, 0]), Buffer.alloc(8), Buffer.from([3, 0, 1])]);
  const env = Buffer.concat([Buffer.from('2a22999a', 'hex'), Buffer.alloc(65), Buffer.from([0, payload.length]), payload]);
  assert.throws(() => decodePythProUpdate('0x' + env.toString('hex')), /property 3 is not read/);
});

const stub = (replies) => {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts, body: JSON.parse(opts.body) });
    const r = replies.shift();
    return { ok: r.ok ?? true, status: r.status ?? 200, json: async () => r.json };
  };
  return { calls, fetchImpl };
};

test('fetch: Bearer token, EVM format and the three properties; errors never contain the token', async () => {
  const s = stub([{ json: { evm: { encoding: 'hex', data: FIX.btcUsdEurUsd.update.slice(2) } } }, { ok: false, status: 403 }]);
  const u = await fetchPythProUpdate([1, 327], { token: TOKEN, baseUrl: 'https://pyth.test', fetchImpl: s.fetchImpl });
  assert.equal(u.update, FIX.btcUsdEurUsd.update);
  assert.equal(s.calls[0].url, 'https://pyth.test/v1/latest_price');
  assert.equal(s.calls[0].opts.headers.authorization, `Bearer ${TOKEN}`);
  assert.deepEqual(s.calls[0].body.formats, ['evm']);
  assert.deepEqual(s.calls[0].body.properties, ['price', 'exponent', 'feedUpdateTimestamp']);
  await assert.rejects(fetchPythProUpdate([1], { token: TOKEN, fetchImpl: s.fetchImpl }), (e) => /HTTP 403/.test(e.message) && !e.message.includes(TOKEN));
  await assert.rejects(fetchPythProUpdate([1], { token: '', fetchImpl: s.fetchImpl }), /PYTH_PRO_TOKEN is not set/);
});

test('fetch: an update without a requested feed is refused', async () => {
  const s = stub([{ json: { evm: { data: FIX.btcUsd.update } } }]);
  await assert.rejects(fetchPythProUpdate([1, 327], { token: TOKEN, fetchImpl: s.fetchImpl }), /no feed 327/);
});

test('livePythPro: both prices from one update; falls back to BTC/USD alone, but not on a refused token', async () => {
  const both = stub([{ json: { evm: { data: FIX.btcUsdEurUsd.update } } }]);
  const live = await livePythPro({ token: TOKEN, fetchImpl: both.fetchImpl });
  assert.equal(live['cirBTC/USD'], 4_762_328_649_947n);
  assert.equal(live['cirBTC/EUR'], 4_410_216_930_236n);
  assert.equal(live.update, FIX.btcUsdEurUsd.update);
  assert.equal(live.quoteUpdatedSec, 1_796_915_459);

  const fallback = stub([{ ok: false, status: 500 }, { json: { evm: { data: FIX.btcUsd.update } } }]);
  const usdOnly = await livePythPro({ token: TOKEN, fetchImpl: fallback.fetchImpl });
  assert.deepEqual(fallback.calls.map((c) => c.body.priceFeedIds), [[1, 327], [1]]);
  assert.equal(usdOnly['cirBTC/USD'], 4_762_504_229_200n);
  assert.equal(usdOnly['cirBTC/EUR'], null);

  const refused = stub([{ ok: false, status: 403 }]);
  await assert.rejects(livePythPro({ token: TOKEN, fetchImpl: refused.fetchImpl }), /HTTP 403/);
  assert.equal(refused.calls.length, 1);
});

test('decide: no EUR quote, or one older than maxQuoteAge → nothing sent, reading not recorded', () => {
  const P = 50_000n * 10n ** 8n;
  const base = { current: P, ageSec: 900, nowSec: 10_000, prev: undefined, isPaused: false };
  assert.deepEqual(decide({ ...base, next: null }), { action: 'no-quote', accept: false });
  assert.deepEqual(decide({ ...base, next: P, quoteTooOld: true }), { action: 'no-quote', accept: false });
  assert.equal(decide({ ...base, next: P }).action, 'send');
});

test('askFor: Pyth Pro is asked only for a feed that moved or is old', () => {
  const base = { current: 100_000n, watch: 100_400n, ageSec: 30, nowSec: 1000, minMoveBps: 50n, maxAgeSec: 600 };
  assert.equal(askFor(base), null);
  assert.equal(askFor({ ...base, watch: 100_501n }), 'move');
  assert.equal(askFor({ ...base, watch: 99_400n }), 'move');
  assert.equal(askFor({ ...base, ageSec: 600 }), 'age');
  assert.equal(askFor({ ...base, watch: null }), null, 'no watched price: only the age counts');
  assert.equal(askFor({ ...base, watch: null, ageSec: 600 }), 'age');
});

test('askFor: a request that did not update the feed is not repeated every pass', () => {
  const held = { until: 1000 + HOLD_SEC, why: 'move', watch: 100_600n };
  const base = { current: 100_000n, watch: 100_600n, ageSec: 60, nowSec: 1030, held, minMoveBps: 50n, maxAgeSec: 600 };
  assert.equal(askFor(base), null);
  assert.equal(askFor({ ...base, watch: 100_701n }), 'move', 'the price went on moving: ask at once');
  assert.equal(askFor({ ...base, ageSec: 600 }), 'age', 'a move hold never delays the 10-minute update');
  assert.equal(askFor({ ...base, nowSec: held.until }), 'move');
  const strict = { until: 1000 + HOLD_SEC, why: 'age', watch: null }; // no EUR/USD quote, abnormal reading, no gas
  assert.equal(askFor({ ...base, ageSec: 700, held: strict }), null);
  assert.equal(askFor({ ...base, ageSec: 700, held: strict, nowSec: strict.until }), 'age');
});

test('retryWaitSec: 1, 2, 4, 8, then 15 minutes; a longer Retry-After wins, up to an hour', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 50].map((n) => retryWaitSec(n, { base: 60 })), [60, 120, 240, 480, 900, 900, 900]);
  assert.equal(retryWaitSec(1, { base: 60, retryAfterSec: 300 }), 300);
  assert.equal(retryWaitSec(5, { base: 60, retryAfterSec: 30 }), 900);
  assert.equal(retryWaitSec(1, { base: 60, retryAfterSec: 86_400 }), 3600);
});

test('a rate limit costs one request, not two, and carries its Retry-After', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; return new Response('/v1/latest_price is rate limited', { status: 429, headers: { 'retry-after': '120' } }); };
  await assert.rejects(livePythPro({ token: TOKEN, fetchImpl }), (e) => e.status === 429 && e.retryAfterSec === 120 && /HTTP 429/.test(e.message));
  assert.equal(calls, 1);
});
