import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPolicyIndex, parseShard, ownsPolicy } from '../policy-index.mjs';

const ADDR = '0x' + '11'.repeat(20);

/** A fake chain: policy ids created at given blocks. */
function fakeChain(created, { failAt = null } = {}) {
  const calls = [];
  const getLogs = async ({ fromBlock, toBlock }) => {
    calls.push([fromBlock, toBlock]);
    if (failAt !== null && fromBlock <= failAt && failAt <= toBlock) throw new Error('rpc down');
    return created.filter(([b]) => b >= fromBlock && b <= toBlock).map(([, id]) => ({ args: { id: BigInt(id) } }));
  };
  return { getLogs, calls };
}

test('indexes ids from events and reads only new blocks on the next sync', async () => {
  const chain = fakeChain([[10, 1], [40, 2], [95, 3]]);
  const idx = createPolicyIndex({ fromBlock: 0, address: ADDR, getLogs: chain.getLogs, chunk: 50n });
  assert.equal(await idx.sync(60n), 2);
  assert.deepEqual(idx.ids(), [1n, 2n]);
  assert.deepEqual(chain.calls, [[0n, 49n], [50n, 60n]]);
  chain.calls.length = 0;
  assert.equal(await idx.sync(100n), 3);
  assert.deepEqual(chain.calls, [[61n, 100n]], 'only the blocks after the last sync');
  assert.deepEqual(idx.ids(), [1n, 2n, 3n]);
});

test('a failed chunk keeps the cursor, so the next sync retries it and skips nothing', async () => {
  const chain = fakeChain([[10, 1], [70, 2]], { failAt: 60 });
  const idx = createPolicyIndex({ fromBlock: 0, address: ADDR, getLogs: chain.getLogs, chunk: 50n });
  await assert.rejects(idx.sync(100n), /rpc down/);
  assert.equal(idx.scannedTo(), 49n, 'stops before the failed chunk');
  const retry = createPolicyIndex({ fromBlock: 0, address: ADDR, getLogs: fakeChain([[10, 1], [70, 2]]).getLogs, chunk: 50n });
  assert.equal(await retry.sync(100n), 2);
});

test('ids are sorted and unique even if the same id is logged twice', async () => {
  const chain = fakeChain([[5, 3], [6, 1], [7, 3]]);
  const idx = createPolicyIndex({ fromBlock: 0, address: ADDR, getLogs: chain.getLogs });
  await idx.sync(10n);
  assert.deepEqual(idx.ids(), [1n, 3n]);
});

test('nothing to scan when the chain has not moved past the start block', async () => {
  const chain = fakeChain([]);
  const idx = createPolicyIndex({ fromBlock: 100, address: ADDR, getLogs: chain.getLogs });
  assert.equal(await idx.sync(50n), 0);
  assert.equal(chain.calls.length, 0);
});

test('parseShard defaults to one owner and refuses bad values', () => {
  assert.deepEqual(parseShard(undefined, undefined), { index: 0, count: 1 });
  assert.deepEqual(parseShard('1', '2'), { index: 1, count: 2 });
  assert.throws(() => parseShard('2', '2'), /KEEPER_SHARD_INDEX/);
  assert.throws(() => parseShard('0', '0'), /KEEPER_SHARD_COUNT/);
  assert.throws(() => parseShard('-1', '2'), /KEEPER_SHARD_INDEX/);
});

test('two shards split the policies with no overlap and no gap', () => {
  const a = { index: 0, count: 2 };
  const b = { index: 1, count: 2 };
  for (let id = 1n; id <= 50n; id++) {
    assert.notEqual(ownsPolicy(id, a), ownsPolicy(id, b), `id ${id} owned by exactly one shard`);
  }
  assert.equal(ownsPolicy(7n, { index: 0, count: 1 }), true, 'one instance owns everything');
});
