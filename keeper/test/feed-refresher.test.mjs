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

// ---- decision logic (feed-refresher.mjs decide / abnormal / gasCheck) and the image entry point (start.mjs)
import { ABNORMAL_WINDOW_SEC, LOW_GAS_WEI, TESTNET_FEEDS, abnormal, decide, gasCheck } from '../feed-refresher.mjs';
import { roleOf } from '../start.mjs';

const base = { current: P, ageSec: 60, nowSec: 10_000, prev: undefined, isPaused: false };

test('decide: not due → skip; due by move or age → send', () => {
  assert.deepEqual(decide({ ...base, next: P }), { action: 'skip', accept: true });
  assert.deepEqual(decide({ ...base, next: P + P / 500n }), { action: 'send', why: 'move', accept: true });
  assert.deepEqual(decide({ ...base, next: P, ageSec: 600 }), { action: 'send', why: 'age', accept: true });
});

test('decide: paused (FEED_REFRESHER_PAUSED or the pause file) → nothing sent, reading still accepted', () => {
  assert.deepEqual(decide({ ...base, next: P + P / 100n, isPaused: true }), { action: 'paused', why: 'move', accept: true });
  assert.deepEqual(decide({ ...base, next: P, isPaused: true }), { action: 'skip', accept: true }, 'not due: nothing to log');
});

test('abnormal reading: more than 20 % from the last accepted reading of the past 10 minutes → not used', () => {
  const prev = { price: P, at: 10_000 - 300 };
  assert.equal(abnormal(prev, P + P / 5n, 10_000), false, 'exactly 20 % is not more than 20 %');
  assert.equal(abnormal(prev, P + P / 5n + 1n, 10_000), true);
  assert.equal(abnormal(prev, P - P / 4n, 10_000), true);
  assert.equal(abnormal({ price: P, at: 10_000 - ABNORMAL_WINDOW_SEC - 1 }, P * 2n, 10_000), false, 'older than 10 min: a lasting new level is accepted');
  assert.equal(abnormal(undefined, P * 3n, 10_000), false, 'nothing to compare with');
  assert.deepEqual(decide({ ...base, next: P * 13n / 10n, prev }), { action: 'abnormal', accept: false }, 'checked before anything else, and not recorded');
});

test('decide: a single update never moves the feed more than 50 % (after the abnormal check)', () => {
  assert.deepEqual(decide({ ...base, next: P * 2n }), { action: 'jump', why: 'move', accept: true });
  assert.deepEqual(decide({ ...base, next: P * 3n / 2n }), { action: 'send', why: 'move', accept: true }, 'exactly 50 % is allowed');
});

test('gas: cannot pay one transaction → empty (error, nothing sent); under 1 USDC → low (warn, sent); else ok', () => {
  const cost = 36_000n * 25n * 10n ** 9n; // 36,000 gas at 25 gwei
  assert.equal(gasCheck(cost - 1n, cost), 'empty');
  assert.equal(gasCheck(0n, cost), 'empty');
  assert.equal(gasCheck(cost, cost), 'low');
  assert.equal(gasCheck(LOW_GAS_WEI - 1n, cost), 'low');
  assert.equal(gasCheck(LOW_GAS_WEI, cost), 'ok');
});

test('default feed addresses are the Arc Testnet mock feeds (the image has no contracts manifest)', async () => {
  const { readFileSync } = await import('node:fs');
  const m = JSON.parse(readFileSync(new URL('../../contracts/deployments/arc-testnet.json', import.meta.url), 'utf8'));
  assert.equal(TESTNET_FEEDS.usd, m.testnetMocks.MockFeedCirBtcUsd);
  assert.equal(TESTNET_FEEDS.eur, m.testnetMocks.MockFeedCirBtcEur);
});

test('start.mjs: HEDGORA_ROLE unset or "keeper" runs the keeper; "feed-refresher" the refresher; anything else stops', () => {
  assert.equal(roleOf(undefined), 'keeper');
  assert.equal(roleOf(''), 'keeper');
  assert.equal(roleOf(' Keeper '), 'keeper');
  assert.equal(roleOf('feed-refresher'), 'feed-refresher');
  assert.throws(() => roleOf('feed_refresher'), /HEDGORA_ROLE must be one of/);
});

test('FEED_DEVIATION_BPS sets the move threshold (default 10 = 0.1 %), older FEED_MIN_MOVE_BPS still read', async () => {
  const { deviationBps } = await import('../feed-refresher.mjs');
  assert.equal(deviationBps({}), 10n);
  assert.equal(deviationBps({ FEED_DEVIATION_BPS: '50' }), 50n);
  assert.equal(deviationBps({ FEED_DEVIATION_BPS: ' 50 ', FEED_MIN_MOVE_BPS: '20' }), 50n, 'the new name wins');
  assert.equal(deviationBps({ FEED_MIN_MOVE_BPS: '20' }), 20n);
  assert.equal(deviationBps({ FEED_DEVIATION_BPS: '' }), 10n);
  for (const bad of ['0', '-5', '0.5', 'abc', '2000']) assert.throws(() => deviationBps({ FEED_DEVIATION_BPS: bad }), /FEED_DEVIATION_BPS/);
  // at 50 bps a 0.4 % move waits, a 0.6 % move updates, and the 10-minute age rule still applies
  assert.equal(due(100_000_00000000n, 100_400_00000000n, 60, 50n), null);
  assert.equal(due(100_000_00000000n, 100_600_00000000n, 60, 50n), 'move');
  assert.equal(due(100_000_00000000n, 100_000_00000000n, 601, 50n), 'age');
});
