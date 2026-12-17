/** The stored event history. Run with: npm test */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cacheKey, decodeCache, encodeCache, mergeLogs, type StoredLog } from '../lib/activity-cache.ts';

const log = (tx: string, logIndex: number, time: number | null, blockNumber = 5n): StoredLog => ({ address: '0xa', topics: ['0x01'], data: '0x', blockNumber, time, tx: tx as `0x${string}`, logIndex });

test('a stored history reads back the same, and anything else is ignored', () => {
  const c = { to: 77_804_400n, ids: ['14', '15'], logs: [log('0x1', 0, 10), log('0x2', 3, null, 9n)] };
  assert.deepEqual(decodeCache(encodeCache(c)), c);
  for (const bad of [null, '', '{', '{}', '{"to":"x","ids":[],"logs":[]}']) assert.equal(decodeCache(bad), null);
});
test('merging drops repeats and keeps the copy that knows its time', () => {
  const out = mergeLogs([log('0xAB', 1, null)], [log('0xab', 1, 42), log('0xab', 2, null)]);
  assert.equal(out.length, 2);
  assert.equal(out[0].time, 42);
});
test('one entry per wallet and contract version', () => {
  assert.equal(cacheKey('0xAA', '0xBB'), cacheKey('0xaa', '0xbb'));
  assert.notEqual(cacheKey('0xaa', '0xbb'), cacheKey('0xab', '0xbb'));
});
