// The web ABI (lib/abi.ts, generated from contracts/out) must carry the v5 list API for price sources, and no pair API.
// The web reads sources with sourcesOf and never calls the pair functions. Runs with no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { protectionManagerAbi } from '../lib/abi.ts';

type Item = { type: string; name?: string; inputs?: { type: string }[]; outputs?: { type: string }[] };
const abi = protectionManagerAbi as readonly Item[];
const fns = (name: string) => abi.filter((x) => x.type === 'function' && x.name === name);

test('web ABI: price sources use the list API, the same as the v5 source', () => {
  const ex = fns('executePriceSources');
  assert.equal(ex.length, 1);
  assert.deepEqual(ex[0].inputs?.map((i) => i.type), ['address', 'address[]']);
  const q = fns('queuePriceSources');
  assert.deepEqual(q[0]?.inputs?.map((i) => i.type), ['address', 'address[]']);
  const id = fns('priceSourcesOpId');
  assert.deepEqual(id[0]?.inputs?.map((i) => i.type), ['address', 'address[]']);
  const of = fns('sourcesOf');
  assert.deepEqual(of[0]?.inputs?.map((i) => i.type), ['address']);
  assert.deepEqual(of[0]?.outputs?.map((o) => o.type), ['address[]']);
});

test('web ABI: no pair-API getter or setter is left', () => {
  assert.equal(fns('priceSources').length, 0);
  assert.equal(fns('executePriceSources').some((f) => f.inputs?.length === 3), false);
});
