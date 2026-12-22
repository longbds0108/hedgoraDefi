#!/usr/bin/env node
/**
 * Hedgora keeper: finds policies whose quote() says "executable" and calls executeProtection(id, version), with the
 * version read in the same block as the quote (v3). Against a v2 manager it calls executeProtection(id).
 *
 * The keeper is deliberately dumb. The contract decides whether a policy may run and how much is repaid;
 * the keeper only picks the moment. It cannot choose an amount or a recipient. Execution is permissionless
 * (ProtectionManager v2): any address may run this keeper. Policies that opted into keeperOnly are skipped
 * unless this address is allowlisted. A policy may pay the caller a small capped tip from its own allocation,
 * after the repayment is verified. It keeps no state between rounds: every round, and every restart,
 * starts again from what the chain says.
 *
 *   node keeper.mjs             loop forever (INTERVAL_MS between rounds)
 *   node keeper.mjs --once      one round, then exit (exit code 1 if the round or an execution failed)
 *   node keeper.mjs --dry-run   read and report only, never send (no key needed)
 *
 * Configuration comes from the environment (see .env.example). The key is never logged.
 * Every log line is one JSON object; `msg` is stable so a log drain can alert on it.
 */
import { createServer } from 'node:http';
import {
  createPublicClient, createWalletClient, decodeErrorResult, defineChain, encodeFunctionData, fallback, formatUnits, http, webSocket,
  keccak256, parseAbi, parseEventLogs, toFunctionSelector,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { fetchStorkUpdate, STORK_REST } from './stork.mjs';
import { assertNoJump, fetchPrice, parsePairs } from './price-source.mjs';
import { parseRpcUrls, rpcHosts } from './rpc-urls.mjs';
import { loadDeployment, REFUSED_MANAGERS } from './deployment.mjs';
import { sendAlert, createStreak } from './alerts.mjs';
import { parseOraclePairs, evaluateOracle, readOracle, DEFAULT_ORACLE_ALERT_AGE_SEC } from './oracle-watch.mjs';
import { createPolicyIndex, parseShard, ownsPolicy } from './policy-index.mjs';

const args = new Set(process.argv.slice(2));
const ONCE = args.has('--once');
const DRY = args.has('--dry-run');

const env = (k, d) => (process.env[k] ?? '').trim() || d;
const RPC = env('ARC_RPC_URL', 'https://rpc.testnet.arc.io');
// Optional: several HTTP RPC URLs, comma-separated, tried in order. Reads go through viem's fallback transport; a
// signed transaction that fails on a network error is re-sent, same bytes, through the next URL. Unset: ARC_RPC_URL
// alone, exactly as before.
const { urls: URLS, fallback: RPC_FALLBACK } = parseRpcUrls(env('KEEPER_RPC_URLS', ''), RPC);
/** Read transport: one URL as before, or a fallback over KEEPER_RPC_URLS (next URL on any error, no ranking). */
const readTransport = (opts) => (RPC_FALLBACK ? fallback(URLS.map((u) => http(u, { ...opts, retryCount: 1 })), { rank: false }) : http(URLS[0], opts));
// The manager comes from the v5 deployment manifest (DEPLOYMENT_MANIFEST, default deployments/arc-testnet-v5.json).
// PROTECTION_MANAGER is optional; if set, it must equal the manifest's manager.
const DEPLOYMENT_PATH = env('DEPLOYMENT_MANIFEST', new URL('./deployments/arc-testnet-v5.json', import.meta.url).pathname);
const ENV_MANAGER = env('PROTECTION_MANAGER', '');
const INTERVAL_MS = Number(env('INTERVAL_MS', '1000')); // fallback polling only; normal mode follows new blocks
// Minimum time between two rounds. Arc's public RPC refuses bursts of reads; 2 s keeps a round at about 10 reads.
const ROUND_MIN_INTERVAL_MS = Number(env('ROUND_MIN_INTERVAL_MS', '2000'));
const MAX_TX_PER_ROUND = Number(env('MAX_TX_PER_ROUND', '5'));
const MIN_GAS_USDC = Number(env('MIN_GAS_USDC', '0.5'));
const RECEIPT_TIMEOUT_MS = Number(env('RECEIPT_TIMEOUT_MS', '60000'));
// Optional: serve GET /health with the last successful round (503 once it is older than 4 intervals).
const HEALTH_PORT = Number(env('HEALTH_PORT', '0'));
const HEALTH_STALE_MS = Number(env('HEALTH_STALE_MS', '5000'));
// Alerts: ALERT_FORMAT generic | slack | discord (ALERT_WEBHOOK_URL), or telegram (bot token + chat id). Secrets are never logged.
const ALERT_FORMAT = env('ALERT_FORMAT', 'generic');
const ALERT_WEBHOOK_URL = env('ALERT_WEBHOOK_URL', '');
const ALERT_TELEGRAM_BOT_TOKEN = env('ALERT_TELEGRAM_BOT_TOKEN', '');
const ALERT_TELEGRAM_CHAT_ID = env('ALERT_TELEGRAM_CHAT_ID', '');
const ALERT_TELEGRAM_API_BASE = env('ALERT_TELEGRAM_API_BASE', 'https://api.telegram.org');
const ALERT_MIN_INTERVAL_MS = Number(env('ALERT_MIN_INTERVAL_MS', '60000'));
// Alert after this many failed rounds in a row (RPC or round errors), and after this many failed executions in a row.
const RPC_ERROR_ALERT_AFTER = Number(env('RPC_ERROR_ALERT_AFTER', '5'));
const REVERT_ALERT_AFTER = Number(env('REVERT_ALERT_AFTER', '3'));
const WS_RPC = env('ARC_WS_URL', RPC.replace(/^https:/, 'wss:').replace(/^http:/, 'ws:'));
// Testnet only: mock feeds whose owner is this keeper are re-posted before they go stale. Real oracles are never written to.
// By default the price is re-posted unchanged. With MOCK_PRICE_SOURCE=coinbase and MOCK_PRICE_PAIRS (feed=BTC-USD, ...),
// a due refresh publishes the public spot price instead (no API key). A failed read publishes nothing.
const MOCK_FEEDS = env('REFRESH_MOCK_FEEDS', '').split(',').map((s) => s.trim()).filter(Boolean);
const PRICE_SOURCE_ON = env('MOCK_PRICE_SOURCE', '') === 'coinbase';
const COINBASE_URL = env('PRICE_SOURCE_BASE_URL', 'https://api.coinbase.com');
const HYPERLIQUID_URL = env('HYPERLIQUID_API_URL', 'https://api.hyperliquid.xyz');
const PRICE_PAIRS = PRICE_SOURCE_ON ? parsePairs(env('MOCK_PRICE_PAIRS', '')) : new Map();
const TESTNET_ID = 5042002;
// Optional: Stork signed prices. Lending adapters whose market reads a StorkPriceAdapter, as adapter:ASSET pairs.
// For those, a stale stored price is refreshed inside the execution (executeProtectionWithPrice). Key stays here.
const STORK_API_KEY = env('STORK_API_KEY', '');
const STORK_REST_URL = env('STORK_REST_URL', STORK_REST);
const STORK_FEE_WEI = BigInt(env('STORK_FEE_WEI', '1')); // Stork singleUpdateFeeInWei on Arc Testnet (read on chain)
const STORK_ADAPTERS = new Map(env('STORK_ADAPTERS', '').split(',').map((s) => s.trim()).filter(Boolean)
  .map((s) => { const [a, asset] = s.split(':'); return [a.toLowerCase(), asset]; }));
// Optional: Chronicle (primary) and Pyth relay (reference) per market, as primary:reference pairs. The primary is the
// ChroniclePriceAdapter address, not the raw Chronicle feed: the raw feed refuses non-whitelisted callers (NotTolled). Read and alert only:
// execution does not depend on these readings. Alert when a feed is older than ORACLE_ALERT_AGE_SEC (30 min) or the two
// prices are further apart than the manager's maxDeviationBps.
const ORACLE_PAIRS = parseOraclePairs(env('ORACLE_PAIRS', ''));
const ORACLE_ALERT_AGE_SEC = Number(env('ORACLE_ALERT_AGE_SEC', String(DEFAULT_ORACLE_ALERT_AGE_SEC)));
// Alert only: two sources of the same price further apart than this (bps). Does not change what executes.
const ORACLE_ALERT_DEVIATION_BPS = Number(env('ORACLE_ALERT_DEVIATION_BPS', '200'));
// Several instances may run: instance KEEPER_SHARD_INDEX of KEEPER_SHARD_COUNT sends only for its own policy ids.
const SHARD = parseShard(env('KEEPER_SHARD_INDEX', ''), env('KEEPER_SHARD_COUNT', ''));
// Policy ids come from PolicyCreated events, scanned from this block (no scan of 1..nextPolicyId).
const INDEX_FROM_BLOCK = BigInt(env('INDEX_FROM_BLOCK', '0'));

const SKIP = ['None', 'NotActive', 'Expired', 'Cooldown', 'AdapterDisabled', 'OwnerChanged', 'WrongToken', 'NoDebt', 'StalePrice', 'AboveTrigger', 'NothingToRepay', 'RepayTooSmall'];
const pmAbi = parseAbi([
  'function nextPolicyId() view returns (uint256)',
  'function isKeeper(address) view returns (bool)',
  'function paused() view returns (bool)',
  'function maxOracleAge() view returns (uint256)',
  'function maxDeviationBps() view returns (uint256)',
  'function quote(uint256 id) view returns ((uint8 skip, uint256 hf, uint256 debt, uint256 desired, uint256 amount, uint256 tip))',
  'function policy(uint256 id) view returns ((address owner, address token, uint8 status, uint32 version, uint64 lastExecutedAt, uint64 spendHead, uint256 spentWindow, (address adapter, bytes32 positionId, uint256 trigger, uint256 target, uint256 maxPerExecution, uint256 dailyLimit, uint32 cooldown, uint64 expiry, uint16 tipBps, uint256 tipMax, bool keeperOnly) params))',
  'function ADMIN_DELAY() view returns (uint256)',
  // v3: the caller passes the policy version it read with its quote; v2 (live until v3 replaces it) has no version.
  'function executeProtection(uint256 id, uint32 expectedVersion) returns (uint256 amount)',
  'function executeProtectionWithPrice(uint256 id, uint32 expectedVersion, bytes priceUpdate) payable returns (uint256 amount)',
  'function executeProtection(uint256 id) returns (uint256 amount)',
  'function executeProtectionWithPrice(uint256 id, bytes priceUpdate) payable returns (uint256 amount)',
  'event ProtectionExecuted(uint256 indexed id, address indexed keeper, address indexed token, uint256 amount, uint256 hfBefore, uint256 hfAfter, uint256 debtBefore, uint256 debtAfter, uint256 tip)',
  'error NotKeeper()',
  'error NotExecutable(uint8 reason)',
  'error HfNotImproved(uint256 before, uint256 afterHf)',
  'error ExecutorNotBound()',
  'error EnforcedPause()',
  'error VersionChanged(uint32 expected, uint32 actual)',
]);
const adapterAbi = parseAbi([
  'function positionState(bytes32) view returns ((address owner, address debtToken, uint256 debt, uint256 collateralValue, uint256 lt, uint256 priceUpdatedAt))',
]);
const erc20Abi = parseAbi(['function decimals() view returns (uint8)', 'function symbol() view returns (string)']);
const feedAbi = parseAbi([
  'function owner() view returns (address)',
  'function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)',
  'function setPrice(int256 price)',
]);

const log = (level, msg, extra = {}) => console.log(JSON.stringify({ t: new Date().toISOString(), level, msg, ...extra }, (_, v) => (typeof v === 'bigint' ? v.toString() : v)));

// v1 (exposed admin key) and v4 (read-only) are refused by name, before the manifest is read. Only v5 runs.
if (ENV_MANAGER && REFUSED_MANAGERS.has(ENV_MANAGER.toLowerCase())) {
  log('error', `Refusing to run: PROTECTION_MANAGER is the deprecated ${REFUSED_MANAGERS.get(ENV_MANAGER.toLowerCase())}.`, { manager: ENV_MANAGER });
  process.exit(2);
}
let DEPLOY;
try { DEPLOY = loadDeployment(DEPLOYMENT_PATH); }
catch (e) { log('error', `Refusing to run: ${e.message}`, { manifest: DEPLOYMENT_PATH }); process.exit(2); }
if (ENV_MANAGER && ENV_MANAGER.toLowerCase() !== DEPLOY.manager.toLowerCase()) {
  log('error', 'Refusing to run: PROTECTION_MANAGER differs from the v5 manifest. Remove PROTECTION_MANAGER or fix the manifest.', { env: ENV_MANAGER, manifest: DEPLOY.manager });
  process.exit(2);
}
const MANAGER = DEPLOY.manager;
const hf = (x) => (x === undefined || x === null ? null : x > 10n ** 30n ? 'inf' : Number(formatUnits(x, 18)).toFixed(4));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errText = (e) => (e?.shortMessage || e?.message || String(e)).split('\n')[0];

/** Contract revert name and Skip reason, when the error carries revert data. */
function revertOf(e) {
  let cur = e;
  while (cur) {
    if (cur.data?.errorName) {
      const name = cur.data.errorName;
      const reason = name === 'NotExecutable' ? SKIP[Number(cur.data.args?.[0])] : undefined;
      return { name, reason };
    }
    if (typeof cur.data === 'string' && cur.data.startsWith('0x') && cur.data.length >= 10) {
      try {
        const d = decodeErrorResult({ abi: pmAbi, data: cur.data });
        return { name: d.errorName, reason: d.errorName === 'NotExecutable' ? SKIP[Number(d.args[0])] : undefined };
      } catch { /* not ours */ }
    }
    cur = cur.cause;
  }
  // Gas estimation errors often carry only the text "custom error 0x<selector>": match our selectors there.
  const text = []; for (let c = e; c; c = c.cause) text.push(c.shortMessage ?? '', c.message ?? '', c.details ?? '');
  const sel = text.join(' ').match(/0x[0-9a-f]{8}/gi)?.map((x) => x.toLowerCase()).find((x) => PM_ERROR_SELECTORS[x]);
  return sel ? { name: PM_ERROR_SELECTORS[sel], reason: undefined } : null;
}
const PM_ERROR_SELECTORS = Object.fromEntries(pmAbi.filter((x) => x.type === 'error')
  .map((x) => [toFunctionSelector(`${x.name}(${x.inputs.map((i) => i.type).join(',')})`), x.name]));

let pub = createPublicClient({ transport: readTransport({ timeout: 15_000, retryCount: 3 }) });
let chainId;
for (let i = 0; ; i++) {
  try { chainId = await pub.getChainId(); break; }
  catch (e) {
    // The RPC may be briefly down when the container starts; do not crash-loop on it.
    if (ONCE || DRY || i >= 20) { log('error', 'cannot reach RPC', { rpc: RPC, error: errText(e) }); process.exit(3); }
    log('warn', 'RPC unreachable at start, retrying', { attempt: i + 1, error: errText(e) });
    await sleep(Math.min(30_000, 2_000 * (i + 1)));
  }
}
const chain = defineChain({
  id: chainId, name: `Arc ${chainId}`, nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 },
  rpcUrls: { default: { http: URLS, webSocket: [WS_RPC] } },
  contracts: { multicall3: { address: '0xcA11bde05977b3631167028862bE2a173976CA11' } },
});
pub = createPublicClient({ chain, transport: readTransport({ timeout: 15_000, retryCount: 3 }) });

if (chainId !== TESTNET_ID && env('ALLOW_NON_TESTNET', '') !== 'yes') {
  log('error', 'Refusing to run: Hedgora is only deployed (unaudited) on Arc Testnet. Set ALLOW_NON_TESTNET=yes only for an audited deployment.', { chainId });
  process.exit(2);
}

let account = null;
let wallet = null;
let rawSenders = [];
let keeperAddress = null;
let allowlisted = false;
if (!DRY) {
  const key = env('KEEPER_PRIVATE_KEY', '');
  if (!/^(0x)?[0-9a-fA-F]{64}$/.test(key)) { log('error', 'KEEPER_PRIVATE_KEY is missing or malformed. Use --dry-run to only read.'); process.exit(2); }
  account = privateKeyToAccount(key.startsWith('0x') ? key : `0x${key}`);
  keeperAddress = account.address;
  // retryCount 0 on writes. A transaction is signed once and the same signed bytes are re-sent on a
  // transient RPC error, so a retry can never become a second transaction.
  wallet = createWalletClient({ account, chain, transport: readTransport({ timeout: 20_000, retryCount: 0 }) });
  // one raw sender per URL: eth_sendRawTransaction is never retried by a transport, only here, with the same bytes
  rawSenders = URLS.map((u) => createWalletClient({ account, chain, transport: http(u, { timeout: 20_000, retryCount: 0 }) }));
  allowlisted = await pub.readContract({ address: MANAGER, abi: pmAbi, functionName: 'isKeeper', args: [account.address] });
  if (!allowlisted) log('warn', 'This address is not an allowlisted keeper: it executes open policies only and skips keeperOnly ones.', { keeper: account.address });
} else if (/^0x[0-9a-fA-F]{40}$/.test(env('KEEPER_ADDRESS', ''))) {
  keeperAddress = env('KEEPER_ADDRESS', ''); // dry-run: report gas and feed ownership for this address
  allowlisted = await pub.readContract({ address: MANAGER, abi: pmAbi, functionName: 'isKeeper', args: [keeperAddress] });
}
// v3 managers (timelock + expectedVersion, shipped together) expose ADMIN_DELAY(); v2 does not.
const policyIndex = createPolicyIndex({ fromBlock: INDEX_FROM_BLOCK, address: MANAGER, getLogs: (a) => pub.getLogs(a) });
const VERSIONED = await pub.readContract({ address: MANAGER, abi: pmAbi, functionName: 'ADMIN_DELAY' }).then(() => true, () => false);
/** Arguments for executeProtection / executeProtectionWithPrice on this manager. */
const execArgs = (id, version, priceUpdate) => (VERSIONED
  ? (priceUpdate ? [id, version, priceUpdate] : [id, version])
  : (priceUpdate ? [id, priceUpdate] : [id]));
log('info', 'keeper started', {
  chainId, rpc: env('KEEPER_RPC_URLS', '') ? undefined : RPC, rpcUrls: env('KEEPER_RPC_URLS', '') ? rpcHosts(URLS) : undefined, manager: MANAGER, deployment: DEPLOYMENT_PATH, executeInterface: VERSIONED ? 'v3+: executeProtection(id, expectedVersion)' : 'v2: executeProtection(id)', keeper: keeperAddress, allowlisted, mode: DRY ? 'dry-run' : ONCE ? 'once' : 'loop',
  interval: INTERVAL_MS, roundMinInterval: ROUND_MIN_INTERVAL_MS, maxTxPerRound: MAX_TX_PER_ROUND, minGasUsdc: MIN_GAS_USDC,
  priceSource: MOCK_FEEDS.length ? 'mock feeds refreshed by this keeper (testnet)' : 'external (read only)', mockFeeds: MOCK_FEEDS,
  stork: STORK_ADAPTERS.size ? { adapters: [...STORK_ADAPTERS].map(([a, s]) => `${a}:${s}`), apiKey: STORK_API_KEY ? 'set' : 'missing' } : 'off',
});

// The node already holds these exact signed bytes: the first attempt got through.
const SAME_BYTES = /already known|known transaction|already imported/i;
// Another sender used this nonce: another keeper instance with the same key, or any other transaction from it.
const NONCE_TAKEN = /nonce too low|replacement transaction underpriced|transaction underpriced|nonce has already been used|nonce .* already/i;
const NONCE_WAIT_MS = Number(env('NONCE_WAIT_MS', '15000'));

/** ProtectionExecuted for this policy since fromBlock, from any sender: the first one, or null. */
async function executedSince(id, fromBlock) {
  const logs = await pub.getContractEvents({ address: MANAGER, abi: pmAbi, eventName: 'ProtectionExecuted', args: { id }, fromBlock, toBlock: 'latest' }).catch(() => []);
  return logs[0] ?? null;
}

/**
 * After a nonce conflict: wait (bounded) until the conflicting transaction is mined, then decide from chain state.
 * Returns { changed } when this keeper must not send again, or null when the policy is still executable and nobody
 * executed it meanwhile.
 */
async function afterNonceConflict(id, nonce, fromBlock) {
  const until = Date.now() + NONCE_WAIT_MS;
  while (Date.now() < until && (await pub.getTransactionCount({ address: account.address, blockTag: 'latest' })) <= nonce) await sleep(500);
  const other = await executedSince(id, fromBlock);
  if (other) return { changed: 'ExecutedByAnother', by: other.args.keeper, otherTx: other.transactionHash };
  const q = await pub.readContract({ address: MANAGER, abi: pmAbi, functionName: 'quote', args: [id] });
  if (q.skip !== 0) return { changed: SKIP[q.skip] ?? `skip ${q.skip}` };
  return null;
}

/**
 * Simulate, sign once, send the same raw bytes until the node accepts them.
 * Returns { hash } or { changed: reason } when the policy is no longer executable (nothing sent, or nothing more).
 *
 * Several keeper instances may share a key. When the node says the nonce is taken, this keeper does not loop: it waits
 * until that nonce is mined, then reads chain state. If any sender executed the policy since this round's block, or
 * quote() no longer allows it, nothing more is sent. Otherwise it simulates again, takes a fresh pending nonce and
 * sends once more; a second conflict ends the attempt for this round (the next round starts from chain state).
 */
async function send(req, id, fromBlock) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await pub.simulateContract({ account, ...req });
    } catch (e) {
      const r = revertOf(e);
      if (r?.name === 'NotExecutable') return { changed: r.reason };
      // The owner edited the policy after this round's snapshot: re-quote next round, never execute on unseen terms.
      if (r?.name === 'VersionChanged') return { changed: 'VersionChanged' };
      throw e;
    }
    let prepared;
    try {
      // gas estimation runs against the pending state, which may already hold the owner's edit or another execution;
      // the nonce is the pending count, so it already skips this key's transactions waiting in the pool
      prepared = await wallet.prepareTransactionRequest({
        account, chain, to: req.address, data: encodeFunctionData({ abi: req.abi, functionName: req.functionName, args: req.args }),
        ...(req.value ? { value: req.value } : {}),
      });
    } catch (e) {
      const r = revertOf(e);
      if (r?.name === 'VersionChanged' || r?.name === 'NotExecutable') return { changed: r.reason ?? r.name };
      throw e;
    }
    // Estimates can fall a few hundred gas short of what the call needs (seen on Arc and on anvil: a reverted execution
    // used exactly its 306,006 limit). Send with estimate + 20 %; only the limit changes, the fee is for gas used.
    prepared.gas = (prepared.gas * 12n) / 10n;
    const raw = await wallet.signTransaction(prepared);
    const hash = keccak256(raw);
    let conflict = false;
    let urlIdx = 0;
    for (let i = 0; ; i++) {
      // The raw senders have retryCount 0: every re-send is decided (and logged) here.
      try { await rawSenders[urlIdx].request({ method: 'eth_sendRawTransaction', params: [raw] }); return { hash, nonce: prepared.nonce, ...(urlIdx ? { rpcIndex: urlIdx } : {}) }; }
      catch (e) {
        const parts = [];
        for (let c = e; c; c = c.cause) parts.push(errText(c), c.details ?? '', c.status ?? '');
        const m = parts.join(' ');
        if (SAME_BYTES.test(m)) return { hash, nonce: prepared.nonce, resent: true };
        if (NONCE_TAKEN.test(m)) {
          // A lost response may mean our own bytes were mined already: then the nonce is ours.
          if (await pub.getTransaction({ hash }).then(() => true, () => false)) return { hash, nonce: prepared.nonce, resent: true };
          conflict = true;
          log('warn', 'nonce conflict: another sender with this key used the nonce', { id, nonce: prepared.nonce, tx: hash, attempt: attempt + 1, error: errText(e) });
          break;
        }
        // The public Arc RPC sometimes answers "method not supported"; timeouts and 5xx are transient too.
        if (i < 5 + URLS.length && /not supported|does not exist|timeout|timed out|fetch failed|ECONNRESET|ECONNREFUSED|socket|50[234]|rate limit|429/i.test(m)) {
          if (urlIdx + 1 < URLS.length) {
            // KEEPER_RPC_URLS: the same signed bytes through the next URL, at once (a node that already has them answers
            // "already known", which counts as sent)
            urlIdx++;
            log('warn', 'send retry through the next RPC URL with the same signed transaction', { hash, attempt: i + 1, rpcIndex: urlIdx, error: errText(e) });
            continue;
          }
          urlIdx = 0;
          log('warn', 'send retry with the same signed transaction', { hash, attempt: i + 1, error: errText(e) });
          await sleep(1500 * (i + 1));
          continue;
        }
        throw e;
      }
    }
    if (!conflict) break;
    const decision = await afterNonceConflict(id, prepared.nonce, fromBlock);
    if (decision) return decision;
    if (attempt === 1) return { changed: 'NonceConflict' };
    log('warn', 'policy still executable after a nonce conflict; simulating again with a fresh nonce', { id });
  }
  return { changed: 'NonceConflict' };
}

// A feed's owner changes only on an ownership transfer, so it is read at most every 10 minutes (saves RPC reads).
const feedOwnerCache = new Map();
async function feedOwnerOf(feed) {
  const hit = feedOwnerCache.get(feed);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.owner;
  const owner = await pub.readContract({ address: feed, abi: feedAbi, functionName: 'owner' });
  feedOwnerCache.set(feed, { owner, at: Date.now() });
  return owner;
}

async function refreshFeeds(maxAge, now) {
  const out = [];
  for (const feed of MOCK_FEEDS) {
    try {
      const [owner, rd] = await Promise.all([
        feedOwnerOf(feed),
        pub.readContract({ address: feed, abi: feedAbi, functionName: 'latestRoundData' }),
      ]);
      const age = now - Number(rd[3]);
      const row = { feed, price: rd[1], ageSec: age, stale: age > Number(maxAge) };
      out.push(row);
      if (age < Number(maxAge) / 2) continue; // not due yet: no price read, no source call
      // Default: the current price, re-posted. With a price source: the public spot price, or nothing if that read fails.
      let target = rd[1];
      const want = PRICE_PAIRS.get(feed.toLowerCase());
      if (PRICE_SOURCE_ON && want) {
        try {
          target = await fetchPrice(want, { coinbaseUrl: COINBASE_URL, hyperliquidUrl: HYPERLIQUID_URL });
          assertNoJump(rd[1], target);
          row.sourcePrice = target;
        } catch (e) {
          row.sourceError = errText(e);
          log('warn', 'price source failed; mock feed not refreshed', { source: 'mock-feed-refresh', feed, pair: want.source + ':' + want.pair, error: errText(e) });
          continue;
        }
      }
      row.targetPrice = target;
      if (DRY || !account) continue;
      if (owner.toLowerCase() !== account.address.toLowerCase()) { log('warn', 'mock feed not owned by keeper, not refreshed', { feed, owner }); continue; }
      const r = await send({ address: feed, abi: feedAbi, functionName: 'setPrice', args: [target] });
      if (!r.hash) continue;
      await pub.waitForTransactionReceipt({ hash: r.hash, timeout: RECEIPT_TIMEOUT_MS });
      row.refreshedTx = r.hash;
      row.ageSec = 0;
      row.stale = false;
      log('info', 'mock feed refreshed', { source: 'mock-feed-refresh', feed, price: target, priceFrom: want ? want.source + ':' + want.pair : null, ageBefore: age, tx: r.hash });
    } catch (e) { log('warn', 'mock feed refresh failed', { source: 'mock-feed-refresh', feed, error: errText(e) }); }
  }
  return out;
}

// Adapter and position never change for a policy id, so this cache stays valid; it is rebuilt on restart.
const posOf = new Map();
const tokenMeta = new Map();
async function policyPosition(id) {
  if (!posOf.has(id)) {
    const p = await pub.readContract({ address: MANAGER, abi: pmAbi, functionName: 'policy', args: [id] });
    posOf.set(id, { adapter: p.params.adapter, positionId: p.params.positionId, token: p.token });
  }
  return posOf.get(id);
}
async function meta(token) {
  if (!tokenMeta.has(token)) {
    const [decimals, symbol] = await Promise.all([
      pub.readContract({ address: token, abi: erc20Abi, functionName: 'decimals' }),
      pub.readContract({ address: token, abi: erc20Abi, functionName: 'symbol' }).catch(() => '?'),
    ]);
    tokenMeta.set(token, { decimals, symbol });
  }
  return tokenMeta.get(token);
}
const amt = (x, m) => `${formatUnits(x, m.decimals)} ${m.symbol}`;

const state = {
  lastSuccessAt: null, lastRoundAt: null, lastBlock: null, blockSource: null, consecutiveFailures: 0, consecutiveReverts: 0,
  rounds: 0, executions: 0, policiesTracked: 0, lastExecution: null, lastError: null, lastGasUsdc: null, tipsEarned: {},
};
const revertStreak = createStreak(REVERT_ALERT_AFTER);
const tipsRaw = {}; // per symbol, base units, since this process started
const activeAlerts = new Map();
const alertLastSent = new Map();
const alertConfigured = () => Boolean(ALERT_WEBHOOK_URL || ALERT_TELEGRAM_BOT_TOKEN);
async function alert(type, key, details = {}) {
  if (!alertConfigured()) return;
  const id = `${type}:${key}`;
  const now = Date.now();
  if ((alertLastSent.get(id) ?? 0) + ALERT_MIN_INTERVAL_MS > now) return;
  alertLastSent.set(id, now);
  const { summary = '', ...rest } = details;
  const res = await sendAlert({
    format: ALERT_FORMAT, webhookUrl: ALERT_WEBHOOK_URL, telegramToken: ALERT_TELEGRAM_BOT_TOKEN, telegramChatId: ALERT_TELEGRAM_CHAT_ID, telegramApiBase: ALERT_TELEGRAM_API_BASE,
  }, { type, key, summary, at: new Date(now).toISOString(), chainId, manager: MANAGER, keeper: keeperAddress, details: rest });
  if (!res.ok) log('warn', 'alert delivery failed', { type, status: res.status ?? null, error: res.error ?? null });
}
function clearAlert(type, key) { activeAlerts.delete(`${type}:${key}`); }
function triggerAlert(type, key, details) { activeAlerts.set(`${type}:${key}`, true); void alert(type, key, details); }

const oracleDecimals = new Map();
/** Reads the configured price pairs at the head block and alerts on staleness or disagreement. Never throws into a round. */
async function watchOracles(head) {
  if (!ORACLE_PAIRS.length) return;
  for (const pair of ORACLE_PAIRS) {
    const key = `${pair.primary}:${pair.reference}`;
    const readings = {
      primary: await readOracle(pub, pair.primary, head.number, oracleDecimals),
      reference: await readOracle(pub, pair.reference, head.number, oracleDecimals),
    };
    const r = evaluateOracle({ readings, now: Number(head.timestamp), maxAgeSec: ORACLE_ALERT_AGE_SEC, maxDeviationBps: ORACLE_ALERT_DEVIATION_BPS });
    log('info', 'oracle', { pair: key, primaryPrice: readings.primary?.price?.toString() ?? null, primaryAgeSec: r.primaryAgeSec ?? null, referenceAgeSec: r.referenceAgeSec ?? null, deviationBps: r.deviationBps });
    const produced = new Map(r.alerts.map((a) => [`${a.type}|${a.name ?? ''}`, a]));
    for (const [type, name] of [['oracle-stale', 'primary'], ['oracle-stale', 'reference'], ['oracle-deviation', '']]) {
      const k = name ? `${key}:${name}` : key;
      const a = produced.get(`${type}|${name}`);
      if (a) { log('warn', a.summary, { pair: key, type }); triggerAlert(type, k, { summary: a.summary, pair: key }); }
      else clearAlert(type, k);
    }
  }
}

async function round(blockNumber) {
  const t0 = Date.now();
  const blk = blockNumber === undefined ? await pub.getBlock() : await pub.getBlock({ blockNumber });
  const now = Number(blk.timestamp);
  const [next, paused, maxAge] = await Promise.all([
    pub.readContract({ address: MANAGER, abi: pmAbi, functionName: 'nextPolicyId', blockNumber: blk.number }),
    pub.readContract({ address: MANAGER, abi: pmAbi, functionName: 'paused', blockNumber: blk.number }),
    pub.readContract({ address: MANAGER, abi: pmAbi, functionName: 'maxOracleAge', blockNumber: blk.number }),
  ]);
  const feeds = MOCK_FEEDS.length ? await refreshFeeds(maxAge, now) : [];

  // Index from PolicyCreated events up to this block. An RPC error here fails the round like any other read.
  const indexed = await policyIndex.sync(blk.number);
  if (indexed < Number(next) - 1) log('warn', 'policy index is behind nextPolicyId; it catches up on the next round', { indexed, nextPolicyId: next.toString() });
  const ids = policyIndex.ids().filter((id) => ownsPolicy(id, SHARD));
  state.policiesTracked = indexed;
  const head = blockNumber === undefined ? await pub.getBlock() : blk;
  // Read policy status together, then quote every active policy in a single Multicall3 snapshot.
  let policyRows = [];
  if (ids.length) {
    try {
      policyRows = await pub.multicall({ contracts: ids.map((id) => ({ address: MANAGER, abi: pmAbi, functionName: 'policy', args: [id] })), allowFailure: true, blockNumber: head.number });
      if (policyRows.some((row) => row.status === 'failure' && /aggregate3.*no data|contract function.*no data/i.test(errText(row.error)))) throw new Error('Multicall3 has no code at the configured address');
    } catch (e) {
      log('warn', 'Multicall3 unavailable; using per-policy reads for this round', { error: errText(e) });
      policyRows = await Promise.all(ids.map(async (id) => {
        try { return { status: 'success', result: await pub.readContract({ address: MANAGER, abi: pmAbi, functionName: 'policy', args: [id], blockNumber: head.number }) }; }
        catch (error) { return { status: 'failure', error }; }
      }));
    }
  }
  const active = ids.filter((_, i) => policyRows[i]?.status === 'success' && policyRows[i].result.status === 1);
  let quoteRows = [];
  if (active.length) {
    try {
      quoteRows = await pub.multicall({ contracts: active.map((id) => ({ address: MANAGER, abi: pmAbi, functionName: 'quote', args: [id] })), allowFailure: true, blockNumber: head.number });
      if (quoteRows.some((row) => row.status === 'failure' && /aggregate3.*no data|contract function.*no data/i.test(errText(row.error)))) throw new Error('Multicall3 has no code at the configured address');
    } catch (e) {
      log('warn', 'Multicall3 unavailable for quotes; using per-policy reads for this round', { error: errText(e) });
      quoteRows = await Promise.all(active.map(async (id) => {
        try { return { status: 'success', result: await pub.readContract({ address: MANAGER, abi: pmAbi, functionName: 'quote', args: [id], blockNumber: head.number }) }; }
        catch (error) { return { status: 'failure', error }; }
      }));
    }
  }
  const quotes = ids.map((id, i) => {
    const pr = policyRows[i];
    if (pr?.status === 'failure') return { id, error: errText(pr.error) };
    if (pr?.result?.status !== 1) return { id, q: { skip: 1, hf: 0n, debt: 0n, desired: 0n, amount: 0n, tip: 0n }, skip: 'NotActive' };
    const j = active.indexOf(id), qr = quoteRows[j];
    if (qr?.status !== 'success') return { id, error: qr?.status === 'failure' ? errText(qr.error) : 'multicall quote missing' };
    // version comes from the same block as the quote, so the execution runs only on the terms that were quoted
    return { id, q: qr.result, version: pr.result.version, skip: SKIP[qr.result.skip] ?? `Unknown${qr.result.skip}` };
  });

  const skips = {};
  const watch = []; // live policies: id, reason, hf, price age
  const ready = [];
  for (const r of quotes) {
    const k = r.error ? 'QuoteError' : r.skip;
    skips[k] = (skips[k] ?? 0) + 1;
    if (r.error) { watch.push({ id: r.id, skip: 'QuoteError', error: r.error }); continue; }
    if (r.skip === 'NotActive') continue; // paused or revoked: counted, not listed
    let priceAgeSec = null;
    try {
      const pos = await policyPosition(r.id);
      const s = await pub.readContract({ address: pos.adapter, abi: adapterAbi, functionName: 'positionState', args: [pos.positionId], blockNumber: head.number });
      priceAgeSec = Number(head.timestamp) - Number(s.priceUpdatedAt);
    } catch { /* reported as null */ }
    // quote() fills hf only once it gets past the early checks (cooldown, expiry, stale price...).
    watch.push({ id: r.id, skip: r.skip, hf: r.q.hf === 0n ? null : hf(r.q.hf), debt: r.q.debt, priceAgeSec });
    if (r.skip === 'StalePrice') triggerAlert('stale-price', `policy-${r.id}`, { summary: `policy ${r.id} priced ${priceAgeSec ?? '?'}s ago, max ${Number(maxAge)}s`, policyId: r.id.toString(), priceAgeSec, maxOracleAge: Number(maxAge) });
    else clearAlert('stale-price', `policy-${r.id}`);
    if (r.skip === 'None') ready.push(r);
    else if (r.skip === 'StalePrice' && STORK_API_KEY) {
      // Stork-priced market: a fresh signed price may make it executable; try it in a simulation first.
      const pos = await policyPosition(r.id).catch(() => null);
      const asset = pos && STORK_ADAPTERS.get(pos.adapter.toLowerCase());
      if (asset) {
        try {
          const u = await fetchStorkUpdate(asset, { apiKey: STORK_API_KEY, baseUrl: STORK_REST_URL });
          await pub.simulateContract({ account: keeperAddress ?? undefined, address: MANAGER, abi: pmAbi, functionName: 'executeProtectionWithPrice', args: execArgs(r.id, r.version, u.data), value: STORK_FEE_WEI });
          ready.push({ ...r, priceUpdate: u.data, priceTs: Number(u.timestampNs / 1_000_000_000n) });
          log('info', 'stork update makes the policy executable', { id: r.id, asset, priceTs: Number(u.timestampNs / 1_000_000_000n) });
        } catch (e) {
          const rv = revertOf(e);
          log('info', 'stork update tried; still not executable', { id: r.id, asset, reason: rv?.reason ?? rv?.name ?? errText(e) });
        }
      }
    }
  }

  let gasUsdc = null;
  if (keeperAddress) {
    gasUsdc = Number(formatUnits(await pub.getBalance({ address: keeperAddress }), 18));
    state.lastGasUsdc = gasUsdc;
  }
  log('info', 'round', {
    block: head.number, blockTime: Number(head.timestamp), paused, maxOracleAge: Number(maxAge), policies: indexed, shard: `${SHARD.index}/${SHARD.count}`, owned: ids.length,
    skips, live: watch, executable: ready.map((r) => r.id), feeds, gasUsdc,
    lastSuccessAt: state.lastSuccessAt, ms: Date.now() - t0,
  });
  if (paused) log('warn', 'manager is paused by admin: new policies, resumes and top-ups wait; protection still executes');
  if (gasUsdc !== null && gasUsdc < MIN_GAS_USDC) log('warn', 'keeper gas balance is low', { keeper: keeperAddress, usdc: gasUsdc.toFixed(4), min: MIN_GAS_USDC });
  for (const f of feeds) {
    const key = f.feed.toLowerCase();
    if (f.stale) {
      log('warn', 'price feed is stale; policies on it cannot execute', { feed: f.feed, ageSec: f.ageSec, maxOracleAge: Number(maxAge) });
      triggerAlert('stale-price', key, { summary: `feed ${f.feed} is ${f.ageSec}s old, max ${Number(maxAge)}s`, feed: f.feed, ageSec: f.ageSec, maxOracleAge: Number(maxAge) });
    } else clearAlert('stale-price', key);
  }
  try { await watchOracles(head); } catch (e) { log('warn', 'oracle watch failed; execution is not affected', { error: e?.shortMessage ?? e?.message }); }
  if (gasUsdc !== null && gasUsdc < MIN_GAS_USDC) triggerAlert('low-gas', keeperAddress, { summary: `keeper gas ${gasUsdc.toFixed(4)} USDC, minimum ${MIN_GAS_USDC}`, gasUsdc, minGasUsdc: MIN_GAS_USDC });
  else if (keeperAddress) clearAlert('low-gas', keeperAddress);
  state.lastBlock = head.number.toString();

  let executed = 0, failed = 0, changed = 0;
  for (const { id, q, version, priceUpdate } of ready.slice(0, MAX_TX_PER_ROUND)) {
    const pos = await policyPosition(id);
    const m = await meta(pos.token);
    if (!allowlisted) {
      // keeperOnly can be switched by the owner at any time, so it is read fresh, never cached.
      const p = await pub.readContract({ address: MANAGER, abi: pmAbi, functionName: 'policy', args: [id] });
      if (p.params.keeperOnly) { log('info', 'skipped: policy is keeperOnly and this address is not allowlisted', { id }); continue; }
    }
    if (DRY) { log('info', 'dry-run: would execute', { id, amount: amt(q.amount, m), tip: amt(q.tip, m), hf: hf(q.hf), debt: amt(q.debt, m) }); continue; }
    try {
      const r = await send(priceUpdate
        ? { address: MANAGER, abi: pmAbi, functionName: 'executeProtectionWithPrice', args: execArgs(id, version, priceUpdate), value: STORK_FEE_WEI }
        : { address: MANAGER, abi: pmAbi, functionName: 'executeProtection', args: execArgs(id, version) }, id, head.number + 1n);
      if (r.changed) {
        // Another keeper, the owner or a price move got there first. Nothing (more) was sent.
        log(r.changed === 'ExecutedByAnother' || r.changed === 'NonceConflict' ? 'warn' : 'info', 'policy no longer executable at send time; nothing sent',
          { id, reason: r.changed, quotedAmount: amt(q.amount, m), ...(r.by ? { executedBy: r.by, otherTx: r.otherTx } : {}) });
        changed++;
        continue;
      }
      log('info', 'execution sent', { id, tx: r.hash, nonce: r.nonce, quotedAmount: amt(q.amount, m), quotedTip: amt(q.tip, m) });
      const rcpt = await pub.waitForTransactionReceipt({ hash: r.hash, timeout: RECEIPT_TIMEOUT_MS });
      if (rcpt.status !== 'success') {
        // Lost a race: another executor's transaction landed first in the same or an earlier block.
        const other = await executedSince(id, head.number + 1n);
        if (other && other.transactionHash !== r.hash) {
          log('warn', 'another executor executed this policy first; this transaction reverted', { id, tx: r.hash, otherTx: other.transactionHash, executedBy: other.args.keeper, gasUsed: rcpt.gasUsed });
          changed++;
          continue;
        }
        throw Object.assign(new Error(`reverted on-chain (${r.hash})`), { tx: r.hash });
      }
      const ev = parseEventLogs({ abi: pmAbi, logs: rcpt.logs, eventName: 'ProtectionExecuted' })[0]?.args;
      log('info', 'executed', {
        id, tx: r.hash, block: rcpt.blockNumber, sender: keeperAddress, gasUsed: rcpt.gasUsed,
        repaid: ev ? amt(ev.amount, m) : null, debtBefore: ev ? amt(ev.debtBefore, m) : null, debtAfter: ev ? amt(ev.debtAfter, m) : null,
        hfBefore: hf(ev?.hfBefore ?? q.hf), hfAfter: hf(ev?.hfAfter), tipEarned: ev ? amt(ev.tip, m) : null,
      });
      executed++;
      revertStreak.reset();
      state.consecutiveReverts = 0;
      clearAlert('revert-streak', 'keeper');
      state.lastExecution = { policyId: id.toString(), tx: r.hash, block: rcpt.blockNumber.toString(), at: new Date().toISOString() };
      if (ev?.tip) { tipsRaw[m.symbol] = (tipsRaw[m.symbol] ?? 0n) + ev.tip; state.tipsEarned[m.symbol] = formatUnits(tipsRaw[m.symbol], m.decimals); }
    } catch (e) {
      const rv = revertOf(e);
      log('warn', 'execution failed', { id, tx: e.tx ?? null, error: errText(e), revert: rv?.name ?? null, reason: rv?.reason ?? null });
      failed++;
      // A failed execution (on-chain revert, or an error that is not a skip) counts toward the revert streak.
      const streakHit = revertStreak.hit();
      state.consecutiveReverts = revertStreak.count();
      if (streakHit) {
        triggerAlert('revert-streak', 'keeper', {
          summary: `${state.consecutiveReverts} executions failed in a row; last policy ${id}: ${errText(e)}`,
          consecutiveReverts: state.consecutiveReverts, policyId: id.toString(), tx: e.tx ?? null, revert: rv?.name ?? null, reason: rv?.reason ?? null, lastError: errText(e),
        });
      }
    }
  }
  if (ready.length > MAX_TX_PER_ROUND) log('info', 'more executable policies left for the next round', { left: ready.length - MAX_TX_PER_ROUND });
  state.executions += executed;
  return { executed, failed, changed };
}

function recordRoundFailure(e, block) {
  state.consecutiveFailures++;
  state.lastError = errText(e);
  log(state.consecutiveFailures >= 4 ? 'error' : 'warn', 'round failed', { ...(block ? { block: block.toString() } : {}), error: state.lastError, consecutiveFailures: state.consecutiveFailures, lastSuccessAt: state.lastSuccessAt });
  // One failed round is noise on a public RPC; alert once RPC_ERROR_ALERT_AFTER rounds fail in a row.
  if (state.consecutiveFailures >= RPC_ERROR_ALERT_AFTER) {
    triggerAlert('rpc-errors', 'keeper', { summary: `${state.consecutiveFailures} failed rounds in a row: ${state.lastError}`, ...(block ? { block: block.toString() } : {}), error: state.lastError, consecutiveFailures: state.consecutiveFailures, lastSuccessAt: state.lastSuccessAt });
  }
}
function recordRoundSuccess() {
  if (state.consecutiveFailures) log('info', 'recovered', { afterFailedRounds: state.consecutiveFailures });
  clearAlert('rpc-errors', 'keeper');
  state.consecutiveFailures = 0;
  state.lastError = null;
  state.lastSuccessAt = new Date().toISOString();
}

async function guardedRound() {
  state.lastRoundAt = new Date().toISOString();
  state.rounds++;
  try {
    const r = await round();
    recordRoundSuccess();
    return r;
  } catch (e) {
    recordRoundFailure(e);
    return null;
  }
}

if (ONCE || DRY) {
  const r = await guardedRound();
  process.exit(!r || r.failed ? 1 : 0);
}

if (HEALTH_PORT) {
  // GET /health only. 200 while the last round succeeded within HEALTH_STALE_MS; 503 otherwise. JSON, no secrets.
  createServer((req, res) => {
    if (req.method !== 'GET' || req.url?.split('?')[0] !== '/health') { res.writeHead(404); res.end(); return; }
    const age = state.lastSuccessAt ? Date.now() - Date.parse(state.lastSuccessAt) : Infinity;
    const ok = age < HEALTH_STALE_MS && state.consecutiveFailures === 0;
    res.writeHead(ok ? 200 : 503, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      ok, chainId, manager: MANAGER, keeper: keeperAddress, deployment: 'v5',
      lastBlock: state.lastBlock, blockSource: state.blockSource, policiesTracked: state.policiesTracked,
      lastSuccessAt: state.lastSuccessAt, lastRoundAt: state.lastRoundAt, lastExecution: state.lastExecution,
      executions: state.executions, consecutiveFailures: state.consecutiveFailures, consecutiveReverts: state.consecutiveReverts,
      lastGasUsdc: state.lastGasUsdc, lastError: state.lastError,
    }));
  }).listen(HEALTH_PORT, () => log('info', 'health endpoint listening', { port: HEALTH_PORT, path: '/health' }));
}

let stop = false;
process.on('SIGINT', () => { stop = true; log('info', 'stopping after current block round'); });
process.on('SIGTERM', () => { stop = true; });
let lastSeenBlock = null;
let unwatch = null;
let watcherMode = 'websocket';
// Rounds are throttled to at most one per ROUND_MIN_INTERVAL_MS. The Arc RPC refuses bursts of reads (about 10-20
// eth_call a second on Arc Testnet, "Request exceeds defined limit"), and a round per 0.5 s block exceeds that.
// Blocks that arrive while a round waits are skipped: the next round reads the newest block, and rounds never queue.
let roundBusy = false;
let roundTimer = null;
let pendingBlock = null;
let lastRoundStartedAt = 0;
const scheduleRound = () => {
  if (stop || roundBusy || roundTimer || !pendingBlock) return;
  const wait = Math.max(0, lastRoundStartedAt + ROUND_MIN_INTERVAL_MS - Date.now());
  roundTimer = setTimeout(async () => {
    roundTimer = null;
    const block = pendingBlock;
    pendingBlock = null;
    if (stop || !block) return;
    roundBusy = true;
    lastRoundStartedAt = Date.now();
    state.blockSource = watcherMode;
    state.lastRoundAt = new Date().toISOString();
    state.rounds++;
    try {
      await round(block.number);
      recordRoundSuccess();
    } catch (e) {
      recordRoundFailure(e, block.number);
    } finally {
      roundBusy = false;
      scheduleRound();
    }
  }, wait);
};
const enqueue = (block) => {
  if (stop || (lastSeenBlock !== null && block.number <= lastSeenBlock)) return;
  lastSeenBlock = block.number;
  pendingBlock = block;
  scheduleRound();
};
const pollBlocks = async () => {
  watcherMode = 'polling';
  log('warn', 'WebSocket block subscription unavailable; falling back to 1-second polling', { wsRpc: WS_RPC });
  while (!stop) {
    const started = Date.now();
    try {
      const n = await pub.getBlockNumber();
      if (lastSeenBlock === null || n > lastSeenBlock) {
        const b = await pub.getBlock({ blockNumber: n });
        enqueue(b);
      }
    } catch (e) { recordRoundFailure(e); }
    await sleep(Math.max(0, INTERVAL_MS - (Date.now() - started)));
  }
};
try {
  const wsPub = createPublicClient({ chain, transport: webSocket(WS_RPC, { retryCount: 0, keepAlive: true }) });
  await wsPub.getBlockNumber();
  unwatch = wsPub.watchBlocks({ emitOnBegin: true, onBlock: (b) => enqueue(b), onError: (e) => {
    log('warn', 'WebSocket block subscription failed; switching to polling', { error: errText(e) });
    unwatch?.(); unwatch = null;
    watcherMode = 'polling';
  } });
  log('info', 'watching Arc new blocks over WebSocket', { wsRpc: WS_RPC });
  while (!stop && unwatch) await sleep(250);
} catch (e) { log('warn', 'WebSocket connection failed; switching to polling', { error: errText(e) }); }
unwatch?.();
if (!stop) await pollBlocks();
while (roundBusy || roundTimer) await sleep(50);
log('info', 'keeper stopped');
process.exit(0);
