// Tests for the v5 timelock executors (script/lib/timelock.mjs) with a fake chain: no network, no key.
// Run: node --test script/test/timelock-scripts.test.mjs   (from contracts/)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getAddress } from 'viem';
import {
  describeRow, executeItem, ictText, inspect, keeperItem, priceSourceItem, runAll, stateOf, verifyItem,
} from '../lib/timelock.mjs';

const addr = (byte) => getAddress('0x' + byte.repeat(20));
const KEEPER = addr('e1');
const USD_ADAPTER = addr('a1'), EUR_ADAPTER = addr('a2');
const PYTH_USD = addr('b1'), PYTH_EUR = addr('b2');
const CHRON_USD = addr('c1'), CHRON_EUR = addr('c2');
const ZERO = '0x0000000000000000000000000000000000000000';
const DAY = 86_400;
const KEEPER_READY = 1_798_017_885; // 2026-12-23 09:24:45 UTC (16:24:45 ICT)
const SOURCE_READY = { usd: 1_798_017_894, eur: 1_798_017_896, mockUsd: 1_798_017_898, mockEur: 1_798_017_910 };
const OWNER = addr('0f');

/** A fake ProtectionManager state: the clock, the queued readyAt by opId, the keeper set and the price sources. */
function fakeChain({ now, readyAt = {}, sendStatus = 'success', dropEffect = false, sources = {} }) {
  const state = {
    now, readyAt: { ...readyAt }, isKeeper: {}, sources: { ...sources }, sent: [], sendStatus, dropEffect,
  };
  const opIdOf = (fn, args) => `op:${fn}:${args.map((a) => String(a).toLowerCase()).join(',')}`;
  const client = {
    state,
    opIdOf,
    async chainNow() { return state.now; },
    async read(fn, args = []) {
      switch (fn) {
        case 'ADMIN_GRACE': return 14 * DAY;
        case 'owner': return OWNER;
        case 'setKeeperOpId': return opIdOf('executeSetKeeper', args);
        case 'priceSourcesOpId': return opIdOf('executePriceSources', args);
        case 'readyAt': return state.readyAt[args[0]] ?? 0;
        case 'isKeeper': return state.isKeeper[getAddress(args[0])] === true;
        case 'priceSources': {
          const s = state.sources[getAddress(args[0])];
          return s ?? [ZERO, ZERO];
        }
        default: throw new Error(`fake: unexpected read ${fn}`);
      }
    },
    async send(fn, args) {
      state.sent.push({ fn, args });
      if (state.sendStatus !== 'success') return { hash: '0xdead', status: state.sendStatus, blockNumber: 1 };
      if (!state.dropEffect) {
        if (fn === 'executeSetKeeper') state.isKeeper[getAddress(args[0])] = args[1];
        if (fn === 'executePriceSources') state.sources[getAddress(args[0])] = [args[1], args[2]];
      }
      return { hash: `0x${String(state.sent.length).padStart(64, '0')}`, status: 'success', blockNumber: 100 + state.sent.length };
    },
  };
  return client;
}

const keeperQueued = (readyAt = KEEPER_READY) => ({ [fakeKeeperOpId()]: readyAt });
function fakeKeeperOpId() {
  return `op:executeSetKeeper:${KEEPER.toLowerCase()},true`;
}
function fakeSourceOpId(adapter, primary, reference) {
  return `op:executePriceSources:${adapter.toLowerCase()},${primary.toLowerCase()},${reference.toLowerCase()}`;
}
const sourceEntries = [
  { market: 'cirbtc-usdc', adapter: USD_ADAPTER, primary: PYTH_USD, reference: CHRON_USD, opId: fakeSourceOpId(USD_ADAPTER, PYTH_USD, CHRON_USD), readyAt: SOURCE_READY.usd },
  { market: 'cirbtc-eurc', adapter: EUR_ADAPTER, primary: PYTH_EUR, reference: CHRON_EUR, opId: fakeSourceOpId(EUR_ADAPTER, PYTH_EUR, CHRON_EUR), readyAt: SOURCE_READY.eur },
  { market: 'mock-usdc', adapter: addr('a3'), primary: PYTH_USD, reference: CHRON_USD, opId: fakeSourceOpId(addr('a3'), PYTH_USD, CHRON_USD), readyAt: SOURCE_READY.mockUsd },
  { market: 'mock-eurc', adapter: addr('a4'), primary: PYTH_EUR, reference: CHRON_EUR, opId: fakeSourceOpId(addr('a4'), PYTH_EUR, CHRON_EUR), readyAt: SOURCE_READY.mockEur },
];
/** The four source changes as the v5 deploy queued them, with the readyAt on chain. */
function queuedSources() {
  const readyAt = {};
  for (const e of sourceEntries) readyAt[e.opId] = e.readyAt;
  return readyAt;
}
const allItems = () => [keeperItem(KEEPER), ...sourceEntries.map(priceSourceItem)];

// ----------------------------------------------------------------- states and time text

test('stateOf: waiting before readyAt, ready from it, expired after the grace window, not-queued at 0', () => {
  assert.equal(stateOf({ readyAt: 100, now: 99, grace: 50 }).state, 'waiting');
  assert.equal(stateOf({ readyAt: 100, now: 99, grace: 50 }).secondsLeft, 1);
  assert.equal(stateOf({ readyAt: 100, now: 100, grace: 50 }).state, 'ready');
  assert.equal(stateOf({ readyAt: 100, now: 150, grace: 50 }).state, 'ready', 'the grace window is inclusive');
  assert.equal(stateOf({ readyAt: 100, now: 151, grace: 50 }).state, 'expired');
  assert.equal(stateOf({ readyAt: 0, now: 151, grace: 50 }).state, 'not-queued');
});

test('ictText: the Vietnam time of the keeper and the last source change', () => {
  assert.equal(ictText(KEEPER_READY), '2026-12-23 16:24:45 ICT');
  assert.equal(ictText(SOURCE_READY.mockEur), '2026-12-23 16:25:10 ICT');
});

// ----------------------------------------------------------------- dry-run

test('dry-run: prints the state of every item and sends nothing', async () => {
  const client = fakeChain({ now: KEEPER_READY - 3600, readyAt: { ...keeperQueued(), ...queuedSources() } });
  const out = await runAll(client, allItems(), { execute: false });
  assert.equal(out.mode, 'dry-run');
  assert.equal(out.rows.length, 5);
  assert.ok(out.rows.every((r) => r.state === 'waiting'));
  assert.equal(client.state.sent.length, 0, 'dry-run sends nothing');
  assert.match(describeRow(out.rows[0]), /waiting .*2026-12-23 16:24:45 ICT/);
});

test('dry-run: the keeper alone, while it is still waiting, shows the time it can run', async () => {
  const client = fakeChain({ now: KEEPER_READY - 60, readyAt: keeperQueued() });
  const [row] = await inspect(client, [keeperItem(KEEPER)]);
  assert.equal(row.state, 'waiting');
  assert.equal(row.secondsLeft, 60);
  assert.equal(client.state.sent.length, 0);
});

// ----------------------------------------------------------------- not yet ready

test('not yet ready: execute refuses, sends nothing, and gives the Vietnam time', async () => {
  const client = fakeChain({ now: KEEPER_READY - 1, readyAt: keeperQueued() });
  const [row] = await inspect(client, [keeperItem(KEEPER)]);
  await assert.rejects(executeItem(client, row), (e) => /not executable before .* = 2026-12-23 16:24:45 ICT/.test(e.message));
  assert.equal(client.state.sent.length, 0, 'no transaction is sent before readyAt');
});

test('execute-all: one item still waiting means nothing is sent, not even the ready ones', async () => {
  // the keeper and three sources are ready; mock-eurc (16:25:10 ICT) is still ten seconds away
  const now = SOURCE_READY.mockEur - 10;
  const client = fakeChain({ now, readyAt: { ...keeperQueued(), ...queuedSources() } });
  const out = await runAll(client, allItems(), { execute: true });
  assert.equal(out.mode, 'not-ready');
  assert.equal(out.rows.filter((r) => r.state === 'waiting').length, 1);
  assert.equal(client.state.sent.length, 0, 'the run is all or nothing');
});

// ----------------------------------------------------------------- execute succeeds

test('execute: the keeper is executed when ready, its effect is read back, and the hash is returned', async () => {
  const client = fakeChain({ now: KEEPER_READY, readyAt: keeperQueued() });
  const [row] = await inspect(client, [keeperItem(KEEPER)]);
  assert.equal(row.state, 'ready');
  const result = await executeItem(client, row);
  assert.deepEqual(client.state.sent.map((s) => s.fn), ['executeSetKeeper']);
  assert.deepEqual(client.state.sent[0].args, [KEEPER, true]);
  assert.match(result.hash, /^0x[0-9a-f]{64}$/);
  assert.equal(await verifyItem(client, keeperItem(KEEPER)), true);
});

test('execute-all: keeper first, then the four sources in order, each read back', async () => {
  const client = fakeChain({ now: SOURCE_READY.mockEur, readyAt: { ...keeperQueued(), ...queuedSources() } });
  const out = await runAll(client, allItems(), { execute: true });
  assert.equal(out.mode, 'done');
  assert.deepEqual(client.state.sent.map((s) => s.fn), [
    'executeSetKeeper', 'executePriceSources', 'executePriceSources', 'executePriceSources', 'executePriceSources',
  ]);
  assert.equal(out.results.length, 5);
  assert.equal(client.state.isKeeper[KEEPER], true);
  for (const e of sourceEntries) {
    assert.deepEqual(client.state.sources[getAddress(e.adapter)], [getAddress(e.primary), getAddress(e.reference)]);
  }
  // every result carries a distinct hash
  assert.equal(new Set(out.results.map((r) => r.hash)).size, 5);
});

// ----------------------------------------------------------------- refusals on chain

test('a manifest opId that differs from the chain stops the run before anything is sent', async () => {
  const client = fakeChain({ now: SOURCE_READY.mockEur, readyAt: { ...keeperQueued(), ...queuedSources() } });
  const bad = { ...sourceEntries[0], opId: '0x' + '99'.repeat(32) };
  await assert.rejects(inspect(client, [priceSourceItem(bad)]), /opId on chain .* differs from the manifest/);
  assert.equal(client.state.sent.length, 0);
});

test('a readyAt that differs from the manifest stops the run', async () => {
  const client = fakeChain({ now: SOURCE_READY.mockEur, readyAt: { ...queuedSources() } });
  const bad = { ...sourceEntries[1], readyAt: sourceEntries[1].readyAt + 1 };
  await assert.rejects(inspect(client, [priceSourceItem(bad)]), /readyAt on chain .* differs from the manifest/);
});

test('a reverted transaction is an error, not a success', async () => {
  const client = fakeChain({ now: KEEPER_READY, readyAt: keeperQueued(), sendStatus: 'reverted' });
  const [row] = await inspect(client, [keeperItem(KEEPER)]);
  await assert.rejects(executeItem(client, row), /reverted/);
});

test('a transaction that succeeds but leaves no effect is reported, not treated as done', async () => {
  const client = fakeChain({ now: KEEPER_READY, readyAt: keeperQueued(), dropEffect: true });
  const [row] = await inspect(client, [keeperItem(KEEPER)]);
  await assert.rejects(executeItem(client, row), /state does not match/);
});

test('an expired change is refused: the owner must queue it again', async () => {
  const client = fakeChain({ now: KEEPER_READY + 15 * DAY, readyAt: keeperQueued() });
  const [row] = await inspect(client, [keeperItem(KEEPER)]);
  assert.equal(row.state, 'expired');
  await assert.rejects(executeItem(client, row), /expired/);
  assert.equal(client.state.sent.length, 0);
});
