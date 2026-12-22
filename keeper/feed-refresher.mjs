#!/usr/bin/env node
/**
 * Testnet feed refresher: keeps Hedgora's two mock price feeds on Arc Testnet on the live BTC price.
 *
 * No oracle publishes a live, public, keyless BTC/USD or EUR/USD price on Arc Testnet (docs/SOURCES.md, "Price feed on
 * Arc Testnet"), so the mock feeds (MockPriceFeed, Chainlink-style latestRoundData) are updated by this process.
 * MOCK_PRICE_SOURCE picks how:
 *   coinbase (default)  public spot prices, written with feed.setPrice by the feed owner:
 *                         cirBTC/USD feed  <- Coinbase BTC-USD
 *                         cirBTC/EUR feed  <- Coinbase BTC-USD / EUR-USD
 *   pyth-pro            prices signed by Pyth Pro (token PYTH_PRO_TOKEN), relayed through PythProFeedRelay, which owns the
 *                       feed and writes only what the Pyth Pro verifier on Arc accepts:
 *                         cirBTC/USD feed  <- Pyth Pro Crypto.BTC/USD (feed 1)
 *                         cirBTC/EUR feed  <- Pyth Pro Crypto.BTC/USD / FX.EUR/USD (feeds 1 and 327)
 *                       Anyone may relay; this process pays gas from the FEED_OWNER_PRIVATE_KEY wallet. FX.EUR/USD pauses
 *                       while the FX market is closed; the relay accepts a quote up to its maxQuoteAge (3 days) old, and
 *                       past that the EUR feed waits ("EUR/USD quote too old", nothing sent).
 *                       Pyth Pro limits how often it may be asked, so the free Coinbase price is watched every pass and
 *                       Pyth Pro is asked only when a feed needs an update (askFor). After a refusal it is left alone for
 *                       PYTH_RETRY_SEC (60 s), doubling up to 15 minutes (retryWaitSec).
 * Signed by the feed owner wallet (FEED_OWNER_PRIVATE_KEY), never by the keeper. A feed is updated only when the live price
 * moved more than FEED_DEVIATION_BPS (default 10 = 0.1 %; 50 = 0.5 % on Railway) from the feed, or the feed is older than FEED_MAX_AGE_SEC
 * (default 600 = 10 minutes).
 *
 * Guards (nothing is sent, a log line says why, the next pass tries again):
 * - the price source failed;
 * - a reading moved more than 20 % from the last accepted reading of the past 10 minutes (abnormal source reply);
 *   with pyth-pro it is compared with the watched Coinbase price of the same pass;
 * - one update would move the feed more than 50 % (proof runs restore the base price, so this only catches bad data);
 * - the feed owner cannot pay for one transaction (error); under 1 USDC it still sends and warns "feed owner low on gas".
 * A transaction is signed once with gas = estimate + 20 %; on an RPC error the same signed bytes are sent once more
 * (through the next KEEPER_RPC_URLS entry when there is one), so a retry can never become a second transaction.
 *
 * Off switch (proof runs move the price on purpose): FEED_REFRESHER_PAUSED=true (for a hosted service), or the file
 * FEED_REFRESHER_PAUSE_FILE (default keeper/.feed-refresher-paused) on a local machine. While paused nothing is sent;
 * reads and logs continue.
 *   node feed-refresher.mjs off | on | status     create / remove the pause file, or print it and the feed state
 *   node feed-refresher.mjs once                  one pass, then exit
 *   node feed-refresher.mjs                       loop every FEED_INTERVAL_MS (default 30 s)
 * In the keeper image: HEDGORA_ROLE=feed-refresher (start.mjs).
 *
 * Env: FEED_OWNER_PRIVATE_KEY, ARC_RPC_URL, KEEPER_RPC_URLS (optional list, as in the keeper), MOCK_PRICE_SOURCE
 * (coinbase or pyth-pro), FEED_USD / FEED_EUR (default: contracts/deployments/arc-testnet.json, else the Arc Testnet
 * addresses below), PRICE_SOURCE_BASE_URL (Coinbase API base, for tests). For pyth-pro also PYTH_PRO_TOKEN (secret),
 * PYTH_RELAY_USD / PYTH_RELAY_EUR (default: pythProRelays in the manifest, else TESTNET_RELAYS), PYTH_PRO_BASE_URL (for tests),
 * PYTH_RETRY_SEC. Testnet only.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicClient, createWalletClient, defineChain, encodeFunctionData, fallback, http, keccak256, parseAbi } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { assertNoJump, fetchCoinbasePrice, fetchPythProUpdate, PYTH_PRO_FEEDS, PYTH_PRO_URL, pythProPrice } from './price-source.mjs';
import { parseRpcUrls, rpcHosts } from './rpc-urls.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const env = (k, d) => (process.env[k] ?? '').trim() || d;
const TESTNET_ID = 5042002;
const RPC = env('ARC_RPC_URL', 'https://rpc.testnet.arc.io');
const MIN_MOVE_BPS = deviationBps(process.env);
const MAX_AGE_SEC = Number(env('FEED_MAX_AGE_SEC', '600'));
const INTERVAL_MS = Number(env('FEED_INTERVAL_MS', '30000'));
const PAUSE_FILE = env('FEED_REFRESHER_PAUSE_FILE', join(here, '.feed-refresher-paused'));
const PAUSED_ENV = /^(1|true|yes|on)$/i.test(env('FEED_REFRESHER_PAUSED', ''));
const PRICE_SOURCE = env('MOCK_PRICE_SOURCE', 'coinbase');
const COINBASE_URL = env('PRICE_SOURCE_BASE_URL', 'https://api.coinbase.com');
const PYTH_URL = env('PYTH_PRO_BASE_URL', PYTH_PRO_URL);
const PYTH_RETRY_SEC = Number(env('PYTH_RETRY_SEC', '60'));
// After a Pyth Pro rate limit (HTTP 429) the source is left alone for at least this long; never less than 5 minutes.
const PYTH_RATE_LIMIT_BACKOFF_SEC = Math.max(300, Number(env('PYTH_RATE_LIMIT_BACKOFF_SEC', '300')));
// Alerts go to ALERT_WEBHOOK_URL, the same receiver as the keeper's. A feed older than FEED_STALE_ALERT_SEC, or a price
// source that failed SOURCE_FAILS_ALERT passes in a row, is reported once when it starts and once when it ends.
const ALERT_WEBHOOK_URL = env('ALERT_WEBHOOK_URL', '');
const FEED_STALE_ALERT_SEC = Number(env('FEED_STALE_ALERT_SEC', '1800'));
const SOURCE_FAILS_ALERT = 3;
export const PRICE_SOURCES = ['coinbase', 'pyth-pro'];

/**
 * Price move (basis points) that triggers an update: FEED_DEVIATION_BPS, else the older name FEED_MIN_MOVE_BPS, else 10.
 * A whole number from 1 to 1999 (below the 20 % abnormal-jump guard); anything else stops the process at start.
 */
export function deviationBps(e) {
  const raw = (e.FEED_DEVIATION_BPS ?? '').trim() || (e.FEED_MIN_MOVE_BPS ?? '').trim() || '10';
  if (!/^\d+$/.test(raw) || BigInt(raw) < 1n || BigInt(raw) >= 2000n) {
    throw new Error(`FEED_DEVIATION_BPS must be a whole number of basis points from 1 to 1999 (50 = 0.5 %); got "${raw}".`);
  }
  return BigInt(raw);
}

/** A reading further than this from the last accepted one (within ABNORMAL_WINDOW_SEC) is not used. */
export const ABNORMAL_BPS = 2000n;
export const ABNORMAL_WINDOW_SEC = 600;
/** Under this balance (1 USDC, Arc's 18-decimal native unit) the refresher warns on every send. */
export const LOW_GAS_WEI = 10n ** 18n;
/** The two mock feeds on Arc Testnet (contracts/deployments/arc-testnet.json, testnetMocks), for images without it. */
export const TESTNET_FEEDS = { usd: '0x5B234eFa8e6A9A2De78C123B4db39c147711263C', eur: '0x629B6C38b64Edf89b67A1AD23E4054Ca318028D5' };
/** The Pyth Pro relays that own those feeds since 2026-12-10 (manifest pythProRelays), for images without it. */
export const TESTNET_RELAYS = { usd: '0x468998A279834cfE5c60133e471C29C4663001A9', eur: '0xd4c2dCA97F4Ee6363783Fbc201B79D7a7Dae46D2' };

const manifestPath = join(here, '..', 'contracts', 'deployments', 'arc-testnet.json');
const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : null;
const PYTH = PRICE_SOURCE === 'pyth-pro';
const FEEDS = [
  {
    label: 'cirBTC/USD', address: env('FEED_USD', manifest?.testnetMocks?.MockFeedCirBtcUsd ?? TESTNET_FEEDS.usd),
    relay: env('PYTH_RELAY_USD', manifest?.pythProRelays?.cirBtcUsd ?? TESTNET_RELAYS.usd),
    source: PYTH ? 'pyth-pro:Crypto.BTC/USD' : 'coinbase:BTC-USD',
  },
  {
    label: 'cirBTC/EUR', address: env('FEED_EUR', manifest?.testnetMocks?.MockFeedCirBtcEur ?? TESTNET_FEEDS.eur),
    relay: env('PYTH_RELAY_EUR', manifest?.pythProRelays?.cirBtcEur ?? TESTNET_RELAYS.eur),
    source: PYTH ? 'pyth-pro:Crypto.BTC/USD/FX.EUR/USD' : 'coinbase:BTC-USD/EUR-USD',
  },
];
const feedAbi = parseAbi([
  'function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)',
  'function owner() view returns (address)',
  'function setPrice(int256 price)',
  'event PriceSet(int256 answer, uint256 updatedAt)',
]);
const relayAbi = parseAbi([
  'function relay(bytes update) payable',
  'function feed() view returns (address)',
  'function pyth() view returns (address)',
  'function maxQuoteAge() view returns (uint256)',
  'function quoteFeedId() view returns (uint32)',
]);
const pythAbi = parseAbi(['function verification_fee() view returns (uint256)']);

const log = (level, msg, extra = {}) =>
  console.log(JSON.stringify({ t: new Date().toISOString(), level, msg, ...extra }, (_, v) => (typeof v === 'bigint' ? v.toString() : v)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const paused = () => PAUSED_ENV || existsSync(PAUSE_FILE);
const errText = (e) => String(e?.shortMessage ?? e?.message ?? e).split('\n')[0].slice(0, 200);

/** Live price for each feed, 8 decimals. The EUR feed is BTC-USD divided by EUR-USD. */
export async function livePrices(fetchImpl = fetch, baseUrl = COINBASE_URL) {
  const opts = { baseUrl, fetchImpl };
  const [btcUsd, eurUsd] = await Promise.all([fetchCoinbasePrice('BTC-USD', opts), fetchCoinbasePrice('EUR-USD', opts)]);
  return { 'cirBTC/USD': btcUsd, 'cirBTC/EUR': (btcUsd * 10n ** 8n) / eurUsd };
}

/**
 * Live prices from one signed Pyth Pro update (8 decimals, the integer maths of PythProFeedRelay), plus the update to
 * relay. Asks for BTC/USD and EUR/USD together; if that fails (for example while the FX feed is unavailable), asks for
 * BTC/USD alone so the USD feed still moves, and the EUR price is null.
 * Returns { 'cirBTC/USD', 'cirBTC/EUR', update, quoteUpdatedSec }.
 */
export async function livePythPro({ token, baseUrl = PYTH_URL, fetchImpl = fetch } = {}) {
  const { btcUsd, eurUsd } = PYTH_PRO_FEEDS;
  const opts = { token, baseUrl, fetchImpl };
  let u;
  try { u = await fetchPythProUpdate([btcUsd, eurUsd], opts); }
  catch (e) {
    // a refused token or a rate limit would refuse the second request too, and count it
    if (/PYTH_PRO_TOKEN|HTTP (40[13]|429)/.test(e.message)) throw e;
    u = await fetchPythProUpdate([btcUsd], opts);
  }
  const base = u.feeds.get(btcUsd);
  const quote = u.feeds.get(eurUsd) ?? null;
  return {
    'cirBTC/USD': pythProPrice(base),
    'cirBTC/EUR': quote && quote.price > 0n ? pythProPrice(base, quote) : null,
    update: u.update,
    timestampSec: Number(u.timestampUs / 1_000_000n),
    quoteUpdatedSec: quote ? Number(quote.updatedUs / 1_000_000n) : null,
  };
}

/** Whether a feed at `current`, updated `ageSec` ago, should move to `next`: 'age', 'move' or null. */
export function due(current, next, ageSec, minMoveBps = MIN_MOVE_BPS, maxAgeSec = MAX_AGE_SEC) {
  if (ageSec >= maxAgeSec) return 'age';
  const diff = next > current ? next - current : current - next;
  if (current > 0n && diff * 10_000n > current * minMoveBps) return 'move';
  return null;
}

/**
 * Whether a reading looks abnormal: more than `maxBps` away from the last accepted reading `prev` ({ price, at }) taken
 * within `windowSec`. With no recent accepted reading there is nothing to compare with, so the reading is accepted
 * (the 50 % guard against the feed still applies), and a lasting new level is accepted once the window has passed.
 */
export function abnormal(prev, next, nowSec, maxBps = ABNORMAL_BPS, windowSec = ABNORMAL_WINDOW_SEC) {
  if (!prev || prev.price <= 0n || nowSec - prev.at > windowSec) return false;
  const diff = next > prev.price ? next - prev.price : prev.price - next;
  return diff * 10_000n > prev.price * maxBps;
}

/**
 * What to do with one feed in one pass, before any gas is spent:
 *   'no-quote'  pyth-pro: no EUR/USD quote, or one older than the relay's maxQuoteAge (FX market closed); nothing sent
 *   'abnormal'  the reading is not used (and not recorded as accepted)
 *   'skip'      not due
 *   'paused'    due, but the off switch is on
 *   'jump'      due, but the update would move the feed more than 50 %
 *   'send'      due: estimate gas, check the balance (gasCheck), send
 * `accept` says whether the reading becomes the new reference for the abnormal check.
 */
export function decide({ current, next, ageSec, nowSec, prev, isPaused, quoteTooOld = false, minMoveBps = MIN_MOVE_BPS, maxAgeSec = MAX_AGE_SEC }) {
  if (next == null || quoteTooOld) return { action: 'no-quote', accept: false };
  if (abnormal(prev, next, nowSec)) return { action: 'abnormal', accept: false };
  const why = due(current, next, ageSec, minMoveBps, maxAgeSec);
  if (!why) return { action: 'skip', accept: true };
  if (isPaused) return { action: 'paused', why, accept: true };
  try { assertNoJump(current, next); } catch { return { action: 'jump', why, accept: true }; }
  return { action: 'send', why, accept: true };
}

/** With pyth-pro, a feed this close to its maximum age is updated together with the other one: one request for both. */
export const ALIGN_SEC = Math.min(60, MAX_AGE_SEC / 10);
/** How long one feed does not cause another Pyth Pro request after a request that did not update it. */
export const HOLD_SEC = 300;
/** A hold ends early when the watched price moves this much further (10 = 0.1 %), so a fast fall is never waited out. */
export const HOLD_MOVE_BPS = 10n;

/**
 * Whether one feed is a reason to ask Pyth Pro now: 'age', 'move' or null. `watch` is the free Coinbase price (null when
 * it could not be read: then only the age counts). `held` = { until, why, watch } is set after a request that did not
 * update the feed, for example when Coinbase and Pyth Pro stand on two sides of the threshold.
 */
export function askFor({ current, watch, ageSec, nowSec, held = null, minMoveBps = MIN_MOVE_BPS, maxAgeSec = MAX_AGE_SEC }) {
  const why = watch == null ? (ageSec >= maxAgeSec ? 'age' : null) : due(current, watch, ageSec, minMoveBps, maxAgeSec);
  if (!why || !held || nowSec >= held.until) return why;
  if (why === 'age' && held.why !== 'age') return why;
  if (held.watch != null && watch != null && due(held.watch, watch, 0, HOLD_MOVE_BPS, Infinity)) return why;
  return null;
}

/** Seconds to leave the price source alone after `failures` refusals in a row: base, doubling, at most `max`, or its Retry-After. */
export function retryWaitSec(failures, { base = PYTH_RETRY_SEC, max = 900, retryAfterSec = 0 } = {}) {
  return Math.max(Math.min(base * 2 ** (failures - 1), max), Math.min(retryAfterSec, 3600));
}

/** 'empty' when the balance cannot pay `txCost` (gas limit × max fee), 'low' under `low` (1 USDC), else 'ok'. */
export function gasCheck(balance, txCost, low = LOW_GAS_WEI) {
  if (balance < txCost) return 'empty';
  if (balance < low) return 'low';
  return 'ok';
}

const SAME_BYTES = /already known|known transaction|already imported/i;

// One message when a problem starts and one when it ends. The state is kept in memory: a restart reports a problem
// again only if it is still there, and nothing is repeated every pass.
const alertsOn = new Set();
async function sendAlert(type, key, state, details = {}) {
  if (!ALERT_WEBHOOK_URL) return;
  // `text` is what Slack incoming webhooks require; other receivers ignore it.
  const payload = { text: `Hedgora feed refresher ${type} ${state}: ${key}`, source: 'hedgora-feed-refresher', type, key, state, at: new Date().toISOString(), ...details };
  try {
    const response = await fetch(ALERT_WEBHOOK_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload, (_, v) => (typeof v === 'bigint' ? v.toString() : v)), signal: AbortSignal.timeout(5000) });
    if (!response.ok) log('warn', 'alert webhook returned non-2xx', { type, status: response.status });
  } catch (e) { log('warn', 'alert webhook delivery failed', { type, error: errText(e) }); }
}
function raiseAlert(type, key, details) {
  const id = `${type}:${key}`;
  if (alertsOn.has(id)) return;
  alertsOn.add(id);
  void sendAlert(type, key, 'raised', details);
}
function resolveAlert(type, key, details) {
  if (!alertsOn.delete(`${type}:${key}`)) return;
  void sendAlert(type, key, 'resolved', details);
}

export async function main(argv = process.argv.slice(2)) {
  const cmd = argv[0] ?? 'loop';
  if (cmd === 'off') { writeFileSync(PAUSE_FILE, `paused ${new Date().toISOString()}\n`); log('info', 'feed refresher paused: no price is sent until `on`', { pauseFile: PAUSE_FILE }); return; }
  if (cmd === 'on') { rmSync(PAUSE_FILE, { force: true }); log('info', 'feed refresher resumed', { pauseFile: PAUSE_FILE, stillPausedByEnv: PAUSED_ENV }); return; }
  if (!['loop', 'once', 'status'].includes(cmd)) { console.error('usage: feed-refresher.mjs [loop|once|status|off|on]'); process.exit(2); }
  if (!PRICE_SOURCES.includes(PRICE_SOURCE)) { log('error', `MOCK_PRICE_SOURCE must be ${PRICE_SOURCES.join(' or ')}`, { got: PRICE_SOURCE }); process.exit(2); }
  const PYTH_TOKEN = env('PYTH_PRO_TOKEN', '');
  if (PYTH && !PYTH_TOKEN) { log('error', 'MOCK_PRICE_SOURCE=pyth-pro needs PYTH_PRO_TOKEN'); process.exit(2); }

  let urls;
  try { urls = parseRpcUrls(env('KEEPER_RPC_URLS', ''), RPC).urls; } catch (e) { log('error', e.message); process.exit(2); }
  const chain = defineChain({ id: TESTNET_ID, name: 'Arc Testnet', nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 }, rpcUrls: { default: { http: urls } } });
  const readTransport = urls.length > 1 ? fallback(urls.map((u) => http(u, { retryCount: 1, timeout: 20_000 })), { rank: false }) : http(urls[0], { retryCount: 3, timeout: 20_000 });
  const pub = createPublicClient({ chain, transport: readTransport });
  if ((await pub.getChainId()) !== TESTNET_ID) { log('error', 'not Arc Testnet; refusing to run'); process.exit(2); }
  for (const f of FEEDS) if (!/^0x[0-9a-fA-F]{40}$/.test(f.address ?? '')) { log('error', 'feed address missing', { feed: f.label }); process.exit(2); }
  if (PYTH) {
    for (const f of FEEDS) {
      if (!/^0x[0-9a-fA-F]{40}$/.test(f.relay)) { log('error', 'relay address missing (PYTH_RELAY_USD / PYTH_RELAY_EUR)', { feed: f.label }); process.exit(2); }
      const feedOfRelay = await pub.readContract({ address: f.relay, abi: relayAbi, functionName: 'feed' }).catch(() => null);
      if (feedOfRelay?.toLowerCase() !== f.address.toLowerCase()) { log('error', 'this relay does not write this feed; refusing to run', { feed: f.label, relay: f.relay, relayFeed: feedOfRelay }); process.exit(2); }
      f.pyth = await pub.readContract({ address: f.relay, abi: relayAbi, functionName: 'pyth' });
      f.maxQuoteAge = Number(await pub.readContract({ address: f.relay, abi: relayAbi, functionName: 'maxQuoteAge' }));
      f.hasQuote = Number(await pub.readContract({ address: f.relay, abi: relayAbi, functionName: 'quoteFeedId' })) !== 0;
    }
  }

  if (cmd === 'status') {
    const now = Number((await pub.getBlock()).timestamp);
    const live = await livePrices().catch((e) => ({ error: e.message })); // the watched price: status never spends a Pyth Pro request
    for (const f of FEEDS) {
      const rd = await pub.readContract({ address: f.address, abi: feedAbi, functionName: 'latestRoundData' });
      log('info', 'feed', { feed: f.label, address: f.address, price: rd[1], ageSec: now - Number(rd[3]), live: live[f.label] ?? null, paused: paused() });
    }
    return;
  }

  const rawKey = env('FEED_OWNER_PRIVATE_KEY', '');
  if (!/^(0x)?[0-9a-fA-F]{64}$/.test(rawKey)) { log('error', 'FEED_OWNER_PRIVATE_KEY is missing or malformed'); process.exit(2); }
  const account = privateKeyToAccount(rawKey.startsWith('0x') ? rawKey : `0x${rawKey}`);
  const wallet = createWalletClient({ account, chain, transport: readTransport });
  // one raw sender per URL, no transport retries: every re-send of the signed bytes is decided here
  const rawSenders = urls.map((u) => createWalletClient({ account, chain, transport: http(u, { retryCount: 0, timeout: 20_000 }) }));
  for (const f of FEEDS) {
    const owner = await pub.readContract({ address: f.address, abi: feedAbi, functionName: 'owner' });
    const writer = PYTH ? f.relay : account.address; // with pyth-pro the relay owns the feed; anyone may relay
    if (owner.toLowerCase() !== writer.toLowerCase()) {
      log('error', PYTH ? 'the relay does not own the feed; refusing to run' : 'this key does not own the feed; refusing to run', { feed: f.label, owner, expected: writer });
      process.exit(2);
    }
  }
  log('info', 'feed refresher started', {
    feedOwner: account.address, feeds: FEEDS.map((f) => ({ feed: f.label, address: f.address, source: f.source, ...(PYTH ? { relay: f.relay } : {}) })),
    priceSource: `${PRICE_SOURCE} (${PYTH ? PYTH_URL : COINBASE_URL})`, ...(PYTH ? { watch: `coinbase (${COINBASE_URL}); Pyth Pro is asked only for a due feed` } : {}), minMove: `${Number(MIN_MOVE_BPS) / 100} % (FEED_DEVIATION_BPS=${MIN_MOVE_BPS})`, maxAge: `${MAX_AGE_SEC / 60} min`,
    intervalMs: INTERVAL_MS, alerts: ALERT_WEBHOOK_URL ? 'webhook' : 'none (set ALERT_WEBHOOK_URL)', abnormalReading: `> ${Number(ABNORMAL_BPS) / 100} % from the last accepted reading within ${ABNORMAL_WINDOW_SEC / 60} min`,
    rpc: rpcHosts(urls), paused: paused(), pausedBy: PAUSED_ENV ? 'FEED_REFRESHER_PAUSED' : existsSync(PAUSE_FILE) ? PAUSE_FILE : null,
  });

  /** Sign once; send; on an RPC error send the same bytes once more (next URL if any). Returns the hash or throws. */
  const send = async (f, next, live) => {
    const tx = PYTH
      ? { to: f.relay, data: encodeFunctionData({ abi: relayAbi, functionName: 'relay', args: [live.update] }), value: await pub.readContract({ address: f.pyth, abi: pythAbi, functionName: 'verification_fee' }) }
      : { to: f.address, data: encodeFunctionData({ abi: feedAbi, functionName: 'setPrice', args: [next] }) };
    const prepared = await wallet.prepareTransactionRequest({ account, chain, ...tx });
    prepared.gas = (prepared.gas * 12n) / 10n;
    const fee = prepared.maxFeePerGas ?? prepared.gasPrice ?? 0n;
    const balance = await pub.getBalance({ address: account.address });
    const g = gasCheck(balance, prepared.gas * fee + (prepared.value ?? 0n));
    if (g === 'empty') { log('error', 'feed owner cannot pay for one transaction; nothing sent', { feed: f.label, feedOwner: account.address, balanceWei: balance, neededWei: prepared.gas * fee }); return null; }
    if (g === 'low') log('warn', 'feed owner low on gas', { feedOwner: account.address, balanceWei: balance, lowWei: LOW_GAS_WEI });
    const raw = await wallet.signTransaction(prepared);
    const hash = keccak256(raw);
    for (let attempt = 0; attempt < 2; attempt++) {
      const idx = Math.min(attempt, rawSenders.length - 1); // the retry goes through the second URL when there is one
      try { await rawSenders[idx].request({ method: 'eth_sendRawTransaction', params: [raw] }); return { hash, nonce: prepared.nonce, ...(attempt ? { resent: true } : {}) }; }
      catch (e) {
        const m = [e, e?.cause, e?.details].map(errText).join(' ');
        if (SAME_BYTES.test(m)) return { hash, nonce: prepared.nonce, resent: true };
        if (attempt === 0) { log('warn', 'send failed; sending the same signed transaction once more', { feed: f.label, tx: hash, nonce: prepared.nonce, error: errText(e) }); if (rawSenders.length === 1) await sleep(1500); continue; }
        throw e;
      }
    }
    return null;
  };

  const accepted = {}; // feed label -> { price, at } of the last reading that passed the abnormal check
  const held = {}; // feed label -> { until, why, watch }: see askFor
  const source = { failures: 0, quietUntilMs: 0 }; // Pyth Pro refusals in a row, and until when (wall clock) it is left alone
  const hold = (f, why, watch, nowSec) => { held[f.label] = { until: nowSec + HOLD_SEC, why, watch }; };

  /**
   * With pyth-pro: watch the free price, and ask Pyth Pro only when a feed is due. Returns { live, watch, asked } when it
   * answered, else null (logged: nothing due, paused, left alone after a refusal, or refused now).
   */
  const readPyth = async (now, rounds) => {
    const watch = await livePrices().catch((e) => { log('warn', 'watched price failed; only the age of the feeds counts', { error: errText(e) }); return {}; });
    const asked = {};
    for (const [f, rd] of rounds) asked[f.label] = askFor({ current: rd.current, watch: watch[f.label] ?? null, ageSec: rd.ageSec, nowSec: now, held: held[f.label] });
    const wanted = rounds.some(([f]) => asked[f.label]);
    const waiting = Date.now() < source.quietUntilMs;
    const report = (action) => log('info', 'price check', { blockTime: now, feeds: rounds.map(([f, rd]) => ({ feed: f.label, feedPrice: rd.current, watch: watch[f.label] ?? null, ageSec: rd.ageSec, action: asked[f.label] ? action : 'skip' })) });
    if (!wanted) { report('skip'); return null; }
    if (paused()) {
      for (const [f, rd] of rounds) if (asked[f.label]) log('info', 'due but paused; nothing sent', { feed: f.label, current: rd.current, live: watch[f.label] ?? null, ageSec: rd.ageSec, why: asked[f.label] });
      report('paused'); return null;
    }
    if (waiting) { report('waiting'); return null; }
    try {
      const live = await livePythPro({ token: PYTH_TOKEN });
      source.failures = 0;
      resolveAlert('price-source', PRICE_SOURCE, {});
      resolveAlert('pyth-rate-limit', PRICE_SOURCE, {});
      return { live, watch, asked };
    } catch (e) {
      const text = errText(e);
      let waitSec = retryWaitSec(++source.failures, { retryAfterSec: e?.retryAfterSec ?? 0 });
      if (/HTTP 429/.test(text)) {
        // a rate limit is its own alert, separate from the general price-source alert, and waits at least 5 minutes
        waitSec = Math.max(waitSec, PYTH_RATE_LIMIT_BACKOFF_SEC);
        source.quietUntilMs = Date.now() + waitSec * 1000;
        raiseAlert('pyth-rate-limit', PRICE_SOURCE, { nextTryInSec: waitSec, failuresInARow: source.failures, error: text });
        log('warn', 'Pyth Pro rate limit (429); backing off, nothing sent', { nextTryInSec: waitSec, failuresInARow: source.failures });
        return null;
      }
      source.quietUntilMs = Date.now() + waitSec * 1000;
      if (source.failures >= SOURCE_FAILS_ALERT) raiseAlert('price-source', PRICE_SOURCE, { failuresInARow: source.failures, nextTryInSec: waitSec, error: text });
      log('warn', 'price source failed; nothing sent', { error: text, failuresInARow: source.failures, nextTryInSec: waitSec });
      return null;
    }
  };

  const pass = async () => {
    const now = Number((await pub.getBlock({ cacheTime: 0 })).timestamp);
    const rounds = [];
    for (const f of FEEDS) {
      try {
        const rd = await pub.readContract({ address: f.address, abi: feedAbi, functionName: 'latestRoundData' });
        rounds.push([f, { current: rd[1], ageSec: now - Number(rd[3]) }]);
      } catch (e) { log('warn', 'feed update failed', { feed: f.label, error: errText(e) }); }
    }
    // a feed that stays old is reported once, and once more when it is fresh again; nothing is reported while paused on purpose
    if (!paused()) {
      for (const [f, rd] of rounds) {
        if (rd.ageSec > FEED_STALE_ALERT_SEC) raiseAlert('feed-stale', f.label, { ageSec: rd.ageSec, maxAgeSec: FEED_STALE_ALERT_SEC, feedPrice: rd.current });
        else resolveAlert('feed-stale', f.label, { ageSec: rd.ageSec });
      }
    }
    let live, watch = {}, asked = {};
    if (PYTH) {
      const got = await readPyth(now, rounds);
      if (!got) return;
      ({ live, watch, asked } = got);
    } else {
      try { live = await livePrices(); source.failures = 0; resolveAlert('price-source', PRICE_SOURCE, {}); } catch (e) {
        source.failures += 1;
        if (source.failures >= SOURCE_FAILS_ALERT) raiseAlert('price-source', PRICE_SOURCE, { failuresInARow: source.failures, error: errText(e) });
        log('warn', 'price source failed; nothing sent', { error: errText(e), failuresInARow: source.failures });
        return;
      }
    }
    const seen = []; // one "price check" line per pass: what was read and decided for each feed
    for (const [f, { current, ageSec }] of rounds) {
      const seenPrice = watch[f.label] ?? null;
      // until the update lands, this request did not serve the feed: do not ask again for the same reason at once
      const wait = (price = seenPrice) => { if (asked[f.label]) hold(f, asked[f.label], price, now); };
      try {
        const next = live[f.label];
        const quoteTooOld = PYTH && f.hasQuote && (live.quoteUpdatedSec == null || now - live.quoteUpdatedSec > f.maxQuoteAge);
        const prev = seenPrice != null ? { price: seenPrice, at: now } : accepted[f.label];
        const d = decide({ current, next, ageSec, nowSec: now, prev, isPaused: paused(), quoteTooOld, maxAgeSec: PYTH ? MAX_AGE_SEC - ALIGN_SEC : MAX_AGE_SEC });
        if (d.accept) accepted[f.label] = { price: next, at: now };
        seen.push({ feed: f.label, feedPrice: current, live: next, ageSec, action: d.action });
        if (d.action === 'skip') { wait(); continue; }
        if (d.action === 'no-quote') { wait(null); log('info', 'EUR/USD quote missing or too old (FX market closed); nothing sent', { feed: f.label, quoteAgeSec: live.quoteUpdatedSec == null ? null : now - live.quoteUpdatedSec, maxQuoteAge: f.maxQuoteAge }); continue; }
        if (d.action === 'abnormal') { wait(null); log('warn', 'price reading looks abnormal; nothing sent', { feed: f.label, reading: next, lastAccepted: prev.price, lastAcceptedAgeSec: now - prev.at }); continue; }
        if (d.action === 'paused') { log('info', 'due but paused; nothing sent', { feed: f.label, current, live: next, ageSec, why: d.why }); continue; }
        if (d.action === 'jump') { wait(null); log('warn', 'update would move the feed more than 50 %; nothing sent', { feed: f.label, current, live: next }); continue; }
        const sent = await send(f, next, live);
        if (!sent) { wait(null); continue; }
        const r = await pub.waitForTransactionReceipt({ hash: sent.hash, timeout: 60_000 });
        const landed = r.status === 'success' && (!PYTH || r.logs.some((l) => l.address.toLowerCase() === f.address.toLowerCase()));
        if (r.status === 'success' && !landed) { log('info', 'relay skipped: the update was not newer than the last one', { feed: f.label, tx: sent.hash, block: r.blockNumber }); continue; }
        if (landed) { delete held[f.label]; f.sendFailures = 0; } else wait(null);
        log(r.status === 'success' ? 'info' : 'error', 'feed updated', { feed: f.label, from: current, to: next, why: d.why, ageSec, source: f.source, tx: sent.hash, nonce: sent.nonce, block: r.blockNumber, status: r.status });
      } catch (e) {
        // Arc's public RPC refuses a send now and then: the next pass tries again, but not for ever at 30 s
        f.sendFailures = (f.sendFailures ?? 0) + 1;
        if (f.sendFailures >= 3) wait(null);
        log('warn', 'feed update failed', { feed: f.label, error: errText(e) });
      }
    }
    log('info', 'price check', { blockTime: now, feeds: seen });
  };

  if (cmd === 'once') { await pass(); return; }
  for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { log('info', 'feed refresher stopping', { signal: s }); process.exit(0); });
  for (;;) {
    await pass().catch((e) => log('warn', 'pass failed', { error: errText(e) }));
    await sleep(INTERVAL_MS);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
