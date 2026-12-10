#!/usr/bin/env node
/**
 * Testnet feed refresher: keeps Hedgora's two mock price feeds on Arc Testnet on the live BTC price.
 *
 * No oracle publishes a live, public, keyless BTC/USD or EUR/USD price on Arc Testnet (docs/SOURCES.md, "Oracles"), so
 * the mock feeds (MockPriceFeed, Chainlink-style latestRoundData) are updated from public spot prices:
 *   cirBTC/USD feed  <- Coinbase BTC-USD
 *   cirBTC/EUR feed  <- Coinbase BTC-USD / EUR-USD
 * Signed by the feed owner (FEED_OWNER_PRIVATE_KEY in keeper/.env), never by the keeper. A feed is updated only when
 * the live price moved more than FEED_MIN_MOVE_BPS (default 10 = 0.1 %) from the feed, or the feed is older than
 * FEED_MAX_AGE_SEC (default 600 = 10 minutes). A single update never moves the price more than 50 %.
 *
 * Off switch (for proof runs, which move the price on purpose): while the file FEED_REFRESHER_PAUSE_FILE exists
 * (default keeper/.feed-refresher-paused) nothing is sent; reads and logs continue.
 *   node feed-refresher.mjs off | on | status     create / remove the pause file, or print it and the feed state
 *   node feed-refresher.mjs once                  one pass, then exit (respects the pause file)
 *   node feed-refresher.mjs                       loop every FEED_INTERVAL_MS (default 30 s)
 *
 * Env: ARC_RPC_URL, FEED_OWNER_PRIVATE_KEY, FEED_USD / FEED_EUR (default: contracts/deployments/arc-testnet.json),
 * PRICE_SOURCE_BASE_URL (Coinbase API base, for tests). Testnet only: refuses any other chain.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicClient, createWalletClient, defineChain, http, parseAbi } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { assertNoJump, fetchCoinbasePrice } from './price-source.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const env = (k, d) => (process.env[k] ?? '').trim() || d;
const TESTNET_ID = 5042002;
const RPC = env('ARC_RPC_URL', 'https://rpc.testnet.arc.io');
const MIN_MOVE_BPS = BigInt(env('FEED_MIN_MOVE_BPS', '10'));
const MAX_AGE_SEC = Number(env('FEED_MAX_AGE_SEC', '600'));
const INTERVAL_MS = Number(env('FEED_INTERVAL_MS', '30000'));
const PAUSE_FILE = env('FEED_REFRESHER_PAUSE_FILE', join(here, '.feed-refresher-paused'));
const COINBASE_URL = env('PRICE_SOURCE_BASE_URL', 'https://api.coinbase.com');
const manifestPath = join(here, '..', 'contracts', 'deployments', 'arc-testnet.json');
const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : null;
const FEEDS = [
  { label: 'cirBTC/USD', address: env('FEED_USD', manifest?.testnetMocks?.MockFeedCirBtcUsd), source: 'coinbase:BTC-USD' },
  { label: 'cirBTC/EUR', address: env('FEED_EUR', manifest?.testnetMocks?.MockFeedCirBtcEur), source: 'coinbase:BTC-USD/EUR-USD' },
];
const feedAbi = parseAbi([
  'function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)',
  'function owner() view returns (address)',
  'function setPrice(int256 price)',
]);

const log = (level, msg, extra = {}) =>
  console.log(JSON.stringify({ t: new Date().toISOString(), level, msg, ...extra }, (_, v) => (typeof v === 'bigint' ? v.toString() : v)));
const paused = () => existsSync(PAUSE_FILE);

/** Live price for each feed, 8 decimals. The EUR feed is BTC-USD divided by EUR-USD. */
export async function livePrices(fetchImpl = fetch) {
  const opts = { baseUrl: COINBASE_URL, fetchImpl };
  const [btcUsd, eurUsd] = await Promise.all([fetchCoinbasePrice('BTC-USD', opts), fetchCoinbasePrice('EUR-USD', opts)]);
  return { 'cirBTC/USD': btcUsd, 'cirBTC/EUR': (btcUsd * 10n ** 8n) / eurUsd };
}

/** Whether a feed at `current`, updated `ageSec` ago, should move to `next`. */
export function due(current, next, ageSec, minMoveBps = MIN_MOVE_BPS, maxAgeSec = MAX_AGE_SEC) {
  if (ageSec >= maxAgeSec) return 'age';
  const diff = next > current ? next - current : current - next;
  if (current > 0n && diff * 10_000n > current * minMoveBps) return 'move';
  return null;
}

async function main() {
  const cmd = process.argv[2] ?? 'loop';
  if (cmd === 'off') { writeFileSync(PAUSE_FILE, `paused ${new Date().toISOString()}\n`); log('info', 'feed refresher paused: no price is sent until `on`', { pauseFile: PAUSE_FILE }); return; }
  if (cmd === 'on') { rmSync(PAUSE_FILE, { force: true }); log('info', 'feed refresher resumed', { pauseFile: PAUSE_FILE }); return; }
  if (!['loop', 'once', 'status'].includes(cmd)) { console.error('usage: feed-refresher.mjs [loop|once|status|off|on]'); process.exit(2); }

  const chain = defineChain({ id: TESTNET_ID, name: 'Arc Testnet', nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
  const pub = createPublicClient({ chain, transport: http(RPC, { retryCount: 3 }) });
  if ((await pub.getChainId()) !== TESTNET_ID) { log('error', 'not Arc Testnet; refusing to run'); process.exit(2); }
  for (const f of FEEDS) if (!/^0x[0-9a-fA-F]{40}$/.test(f.address ?? '')) { log('error', 'feed address missing', { feed: f.label }); process.exit(2); }

  if (cmd === 'status') {
    const now = Number((await pub.getBlock()).timestamp);
    const live = await livePrices().catch((e) => ({ error: e.message }));
    for (const f of FEEDS) {
      const rd = await pub.readContract({ address: f.address, abi: feedAbi, functionName: 'latestRoundData' });
      log('info', 'feed', { feed: f.label, address: f.address, price: rd[1], ageSec: now - Number(rd[3]), live: live[f.label] ?? null, paused: paused() });
    }
    return;
  }

  const rawKey = env('FEED_OWNER_PRIVATE_KEY', '');
  if (!/^(0x)?[0-9a-fA-F]{64}$/.test(rawKey)) { log('error', 'FEED_OWNER_PRIVATE_KEY missing (keeper/.env)'); process.exit(2); }
  const account = privateKeyToAccount(rawKey.startsWith('0x') ? rawKey : `0x${rawKey}`);
  const wal = createWalletClient({ account, chain, transport: http(RPC, { retryCount: 0 }) });
  for (const f of FEEDS) {
    const owner = await pub.readContract({ address: f.address, abi: feedAbi, functionName: 'owner' });
    if (owner.toLowerCase() !== account.address.toLowerCase()) { log('error', 'this key does not own the feed; refusing to run', { feed: f.label, owner }); process.exit(2); }
  }
  log('info', 'feed refresher started', { feedOwner: account.address, feeds: FEEDS, minMoveBps: MIN_MOVE_BPS, maxAgeSec: MAX_AGE_SEC, intervalMs: INTERVAL_MS, pauseFile: PAUSE_FILE, paused: paused() });

  const pass = async () => {
    const now = Number((await pub.getBlock({ cacheTime: 0 })).timestamp);
    let live;
    try { live = await livePrices(); } catch (e) { log('warn', 'price source failed; nothing sent', { error: e.message }); return; }
    for (const f of FEEDS) {
      try {
        const rd = await pub.readContract({ address: f.address, abi: feedAbi, functionName: 'latestRoundData' });
        const current = rd[1];
        const ageSec = now - Number(rd[3]);
        const next = live[f.label];
        const why = due(current, next, ageSec);
        if (!why) continue;
        if (paused()) { log('info', 'due but paused; nothing sent', { feed: f.label, current, live: next, ageSec, why }); continue; }
        assertNoJump(current, next);
        const gas = (await pub.estimateContractGas({ account, address: f.address, abi: feedAbi, functionName: 'setPrice', args: [next] })) * 12n / 10n;
        const hash = await wal.writeContract({ address: f.address, abi: feedAbi, functionName: 'setPrice', args: [next], gas });
        const r = await pub.waitForTransactionReceipt({ hash, timeout: 60_000 });
        log(r.status === 'success' ? 'info' : 'error', 'feed updated', { feed: f.label, from: current, to: next, why, ageSec, source: f.source, tx: hash, block: r.blockNumber, status: r.status });
      } catch (e) { log('warn', 'feed update failed', { feed: f.label, error: e.shortMessage ?? e.message }); }
    }
  };

  if (cmd === 'once') { await pass(); return; }
  let stop = false;
  for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { stop = true; log('info', 'feed refresher stopping', { signal: s }); process.exit(0); });
  while (!stop) {
    await pass().catch((e) => log('warn', 'pass failed', { error: e.message }));
    await new Promise((r) => setTimeout(r, INTERVAL_MS));
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
