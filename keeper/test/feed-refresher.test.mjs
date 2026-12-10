// Unit tests for keeper/feed-refresher.mjs: when an update is due, and how the EUR feed price is derived.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { due, livePrices } from '../feed-refresher.mjs';

const P = 50_000n * 10n ** 8n;

test('no update while the price is within 0.1 % and the feed is younger than 10 minutes', () => {
  assert.equal(due(P, P + P / 1000n, 599), null, 'exactly 0.1 % is not more than 0.1 %');
  assert.equal(due(P, P - P / 2000n, 0), null);
});

test('update when the price moved more than 0.1 %', () => {
  assert.equal(due(P, P + P / 1000n + 1n, 0), 'move');
  assert.equal(due(P, P - P / 999n, 10), 'move');
});

test('update when the feed is 10 minutes old, even at the same price', () => {
  assert.equal(due(P, P, 600), 'age');
  assert.equal(due(P, P, 599), null);
});

test('EUR feed = BTC-USD / EUR-USD, 8 decimals; a reply for another pair is refused', async () => {
  const replies = { 'BTC-USD': { base: 'BTC', currency: 'USD', amount: '48882.945' }, 'EUR-USD': { base: 'EUR', currency: 'USD', amount: '1.087732231524128' } };
  const fetchImpl = async (url) => {
    const pair = url.match(/prices\/([A-Z]+-[A-Z]+)\/spot/)[1];
    return { ok: true, json: async () => ({ data: replies[pair] }) };
  };
  const live = await livePrices(fetchImpl);
  assert.equal(live['cirBTC/USD'], 4_888_294_500_000n);
  assert.equal(live['cirBTC/EUR'], (4_888_294_500_000n * 10n ** 8n) / 108_773_223n);
  const wrong = async () => ({ ok: true, json: async () => ({ data: { base: 'ETH', currency: 'USD', amount: '1' } }) });
  await assert.rejects(livePrices(wrong), /another pair/);
});
