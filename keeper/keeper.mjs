#!/usr/bin/env node
/**
 * Hedgora keeper: finds policies whose quote() says "executable" and calls executeProtection(id).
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
  createPublicClient, createWalletClient, decodeErrorResult, defineChain, encodeFunctionData, formatUnits, http,
  keccak256, parseAbi, parseEventLogs,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { fetchStorkUpdate, STORK_REST } from './stork.mjs';

const args = new Set(process.argv.slice(2));
const ONCE = args.has('--once');
const DRY = args.has('--dry-run');

const env = (k, d) => (process.env[k] ?? '').trim() || d;
const RPC = env('ARC_RPC_URL', 'https://rpc.testnet.arc.io');
const MANAGER = env('PROTECTION_MANAGER', '0x856577feD956Add245664498053CAE2E607CAB7D');
const INTERVAL_MS = Number(env('INTERVAL_MS', '15000'));
const MAX_TX_PER_ROUND = Number(env('MAX_TX_PER_ROUND', '5'));
const MIN_GAS_USDC = Number(env('MIN_GAS_USDC', '0.5'));
const RECEIPT_TIMEOUT_MS = Number(env('RECEIPT_TIMEOUT_MS', '60000'));
// Optional: serve GET /health with the last successful round (503 once it is older than 4 intervals).
const HEALTH_PORT = Number(env('HEALTH_PORT', '0'));
// Testnet only: mock feeds whose owner is this keeper get their current price re-posted before it goes stale.
// This never changes a price. Real oracles are never written to; this path is off unless the list is set.
const MOCK_FEEDS = env('REFRESH_MOCK_FEEDS', '').split(',').map((s) => s.trim()).filter(Boolean);
const TESTNET_ID = 5042002;
// Optional: Stork signed prices. Lending adapters whose market reads a StorkPriceAdapter, as adapter:ASSET pairs.
// For those, a stale stored price is refreshed inside the execution (executeProtectionWithPrice). Key stays here.
const STORK_API_KEY = env('STORK_API_KEY', '');
const STORK_REST_URL = env('STORK_REST_URL', STORK_REST);
const STORK_FEE_WEI = BigInt(env('STORK_FEE_WEI', '1')); // Stork singleUpdateFeeInWei on Arc Testnet (read on chain)
const STORK_ADAPTERS = new Map(env('STORK_ADAPTERS', '').split(',').map((s) => s.trim()).filter(Boolean)
  .map((s) => { const [a, asset] = s.split(':'); return [a.toLowerCase(), asset]; }));

const SKIP = ['None', 'NotActive', 'Expired', 'Cooldown', 'AdapterDisabled', 'OwnerChanged', 'WrongToken', 'NoDebt', 'StalePrice', 'AboveTrigger', 'NothingToRepay'];
const pmAbi = parseAbi([
  'function nextPolicyId() view returns (uint256)',
  'function isKeeper(address) view returns (bool)',
  'function paused() view returns (bool)',
  'function maxOracleAge() view returns (uint256)',
  'function quote(uint256 id) view returns ((uint8 skip, uint256 hf, uint256 debt, uint256 desired, uint256 amount, uint256 tip))',
  'function policy(uint256 id) view returns ((address owner, address token, uint8 status, uint32 version, uint64 lastExecutedAt, uint64 spentDay, uint256 spentToday, (address adapter, bytes32 positionId, uint256 trigger, uint256 target, uint256 maxPerExecution, uint256 dailyLimit, uint32 cooldown, uint64 expiry, uint16 tipBps, uint256 tipMax, bool keeperOnly) params))',
  'function executeProtection(uint256 id) returns (uint256 amount)',
  'function executeProtectionWithPrice(uint256 id, bytes priceUpdate) payable returns (uint256 amount)',
  'event ProtectionExecuted(uint256 indexed id, address indexed keeper, address indexed token, uint256 amount, uint256 hfBefore, uint256 hfAfter, uint256 debtBefore, uint256 debtAfter, uint256 tip)',
  'error NotKeeper()',
  'error NotExecutable(uint8 reason)',
  'error HfNotImproved(uint256 before, uint256 afterHf)',
  'error ExecutorNotBound()',
  'error EnforcedPause()',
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
  return null;
}

const pub = createPublicClient({ transport: http(RPC, { timeout: 15_000, retryCount: 3 }) });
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
const chain = defineChain({ id: chainId, name: `Arc ${chainId}`, nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });

if (chainId !== TESTNET_ID && env('ALLOW_NON_TESTNET', '') !== 'yes') {
  log('error', 'Refusing to run: Hedgora is only deployed (unaudited) on Arc Testnet. Set ALLOW_NON_TESTNET=yes only for an audited deployment.', { chainId });
  process.exit(2);
}

let account = null;
let wallet = null;
let keeperAddress = null;
let allowlisted = false;
if (!DRY) {
  const key = env('KEEPER_PRIVATE_KEY', '');
  if (!/^(0x)?[0-9a-fA-F]{64}$/.test(key)) { log('error', 'KEEPER_PRIVATE_KEY is missing or malformed. Use --dry-run to only read.'); process.exit(2); }
  account = privateKeyToAccount(key.startsWith('0x') ? key : `0x${key}`);
  keeperAddress = account.address;
  // retryCount 0 on writes. A transaction is signed once and the same signed bytes are re-sent on a
  // transient RPC error, so a retry can never become a second transaction.
  wallet = createWalletClient({ account, chain, transport: http(RPC, { timeout: 20_000, retryCount: 0 }) });
  allowlisted = await pub.readContract({ address: MANAGER, abi: pmAbi, functionName: 'isKeeper', args: [account.address] });
  if (!allowlisted) log('warn', 'This address is not an allowlisted keeper: it executes open policies only and skips keeperOnly ones.', { keeper: account.address });
} else if (/^0x[0-9a-fA-F]{40}$/.test(env('KEEPER_ADDRESS', ''))) {
  keeperAddress = env('KEEPER_ADDRESS', ''); // dry-run: report gas and feed ownership for this address
  allowlisted = await pub.readContract({ address: MANAGER, abi: pmAbi, functionName: 'isKeeper', args: [keeperAddress] });
}
log('info', 'keeper started', {
  chainId, rpc: RPC, manager: MANAGER, keeper: keeperAddress, allowlisted, mode: DRY ? 'dry-run' : ONCE ? 'once' : 'loop',
  interval: INTERVAL_MS, maxTxPerRound: MAX_TX_PER_ROUND, minGasUsdc: MIN_GAS_USDC,
  priceSource: MOCK_FEEDS.length ? 'mock feeds refreshed by this keeper (testnet)' : 'external (read only)', mockFeeds: MOCK_FEEDS,
  stork: STORK_ADAPTERS.size ? { adapters: [...STORK_ADAPTERS].map(([a, s]) => `${a}:${s}`), apiKey: STORK_API_KEY ? 'set' : 'missing' } : 'off',
});

/**
 * Simulate, sign once, send the same raw bytes until the node accepts them.
 * Returns { hash } or { changed: reason } when the simulation says the policy is no longer executable.
 */
async function send(req) {
  try {
    await pub.simulateContract({ account, ...req });
  } catch (e) {
    const r = revertOf(e);
    if (r?.name === 'NotExecutable') return { changed: r.reason };
    throw e;
  }
  const prepared = await wallet.prepareTransactionRequest({
    account, chain, to: req.address, data: encodeFunctionData({ abi: req.abi, functionName: req.functionName, args: req.args }),
    ...(req.value ? { value: req.value } : {}),
  });
  const raw = await wallet.signTransaction(prepared);
  const hash = keccak256(raw);
  for (let i = 0; ; i++) {
    // The wallet transport has retryCount 0: every re-send is decided (and logged) here.
    try { await wallet.request({ method: 'eth_sendRawTransaction', params: [raw] }); return { hash, nonce: prepared.nonce }; }
    catch (e) {
      const parts = [];
      for (let c = e; c; c = c.cause) parts.push(errText(c), c.details ?? '', c.status ?? '');
      const m = parts.join(' ');
      // The node already has these exact bytes: the first attempt got through.
      if (/already known|known transaction|already imported|nonce too low/i.test(m)) return { hash, nonce: prepared.nonce, resent: true };
      // The public Arc RPC sometimes answers "method not supported"; timeouts and 5xx are transient too.
      if (i < 5 && /not supported|timeout|timed out|fetch failed|ECONNRESET|ECONNREFUSED|socket|50[234]|rate limit|429/i.test(m)) {
        log('warn', 'send retry with the same signed transaction', { hash, attempt: i + 1, error: errText(e) });
        await sleep(1500 * (i + 1));
        continue;
      }
      throw e;
    }
  }
}

async function refreshFeeds(maxAge, now) {
  const out = [];
  for (const feed of MOCK_FEEDS) {
    try {
      const [owner, rd] = await Promise.all([
        pub.readContract({ address: feed, abi: feedAbi, functionName: 'owner' }),
        pub.readContract({ address: feed, abi: feedAbi, functionName: 'latestRoundData' }),
      ]);
      const age = now - Number(rd[3]);
      const row = { feed, price: rd[1], ageSec: age, stale: age > Number(maxAge) };
      out.push(row);
      if (DRY || !account) continue;
      if (owner.toLowerCase() !== account.address.toLowerCase()) { log('warn', 'mock feed not owned by keeper, not refreshed', { feed, owner }); continue; }
      if (age < Number(maxAge) / 2) continue;
      const r = await send({ address: feed, abi: feedAbi, functionName: 'setPrice', args: [rd[1]] });
      if (!r.hash) continue;
      await pub.waitForTransactionReceipt({ hash: r.hash, timeout: RECEIPT_TIMEOUT_MS });
      row.refreshedTx = r.hash;
      row.ageSec = 0;
      row.stale = false;
      log('info', 'mock feed refreshed', { source: 'mock-feed-refresh', feed, price: rd[1], ageBefore: age, tx: r.hash });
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

const state = { lastSuccessAt: null, lastRoundAt: null, consecutiveFailures: 0, rounds: 0, executions: 0, lastError: null, lastGasUsdc: null, tipsEarned: {} };
const tipsRaw = {}; // per symbol, base units, since this process started

async function round() {
  const t0 = Date.now();
  const blk = await pub.getBlock();
  const now = Number(blk.timestamp);
  const [next, paused, maxAge] = await Promise.all([
    pub.readContract({ address: MANAGER, abi: pmAbi, functionName: 'nextPolicyId', blockNumber: blk.number }),
    pub.readContract({ address: MANAGER, abi: pmAbi, functionName: 'paused', blockNumber: blk.number }),
    pub.readContract({ address: MANAGER, abi: pmAbi, functionName: 'maxOracleAge', blockNumber: blk.number }),
  ]);
  const feeds = MOCK_FEEDS.length ? await refreshFeeds(maxAge, now) : [];

  const ids = []; for (let i = 1n; i < next; i++) ids.push(i);
  const head = await pub.getBlock();
  const quotes = await Promise.all(ids.map(async (id) => {
    try {
      const q = await pub.readContract({ address: MANAGER, abi: pmAbi, functionName: 'quote', args: [id], blockNumber: head.number });
      return { id, q, skip: SKIP[q.skip] ?? `Unknown${q.skip}` };
    } catch (e) { return { id, error: errText(e) }; }
  }));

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
    if (r.skip === 'None') ready.push(r);
    else if (r.skip === 'StalePrice' && STORK_API_KEY) {
      // Stork-priced market: a fresh signed price may make it executable; try it in a simulation first.
      const pos = await policyPosition(r.id).catch(() => null);
      const asset = pos && STORK_ADAPTERS.get(pos.adapter.toLowerCase());
      if (asset) {
        try {
          const u = await fetchStorkUpdate(asset, { apiKey: STORK_API_KEY, baseUrl: STORK_REST_URL });
          await pub.simulateContract({ account: keeperAddress ?? undefined, address: MANAGER, abi: pmAbi, functionName: 'executeProtectionWithPrice', args: [r.id, u.data], value: STORK_FEE_WEI });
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
    block: head.number, blockTime: Number(head.timestamp), paused, maxOracleAge: Number(maxAge), policies: ids.length,
    skips, live: watch, executable: ready.map((r) => r.id), feeds, gasUsdc,
    lastSuccessAt: state.lastSuccessAt, ms: Date.now() - t0,
  });
  if (paused) log('warn', 'manager is paused by admin; nothing can execute');
  if (gasUsdc !== null && gasUsdc < MIN_GAS_USDC) log('warn', 'keeper gas balance is low', { keeper: keeperAddress, usdc: gasUsdc.toFixed(4), min: MIN_GAS_USDC });
  for (const f of feeds) if (f.stale) log('warn', 'price feed is stale; policies on it cannot execute', { feed: f.feed, ageSec: f.ageSec, maxOracleAge: Number(maxAge) });

  let executed = 0, failed = 0, changed = 0;
  for (const { id, q, priceUpdate } of ready.slice(0, MAX_TX_PER_ROUND)) {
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
        ? { address: MANAGER, abi: pmAbi, functionName: 'executeProtectionWithPrice', args: [id, priceUpdate], value: STORK_FEE_WEI }
        : { address: MANAGER, abi: pmAbi, functionName: 'executeProtection', args: [id] });
      if (r.changed) {
        // Another keeper, the owner or a price move got there first. Nothing was sent.
        log('info', 'policy no longer executable at send time; nothing sent', { id, reason: r.changed, quotedAmount: amt(q.amount, m) });
        changed++;
        continue;
      }
      log('info', 'execution sent', { id, tx: r.hash, nonce: r.nonce, quotedAmount: amt(q.amount, m), quotedTip: amt(q.tip, m) });
      const rcpt = await pub.waitForTransactionReceipt({ hash: r.hash, timeout: RECEIPT_TIMEOUT_MS });
      if (rcpt.status !== 'success') throw Object.assign(new Error(`reverted on-chain (${r.hash})`), { tx: r.hash });
      const ev = parseEventLogs({ abi: pmAbi, logs: rcpt.logs, eventName: 'ProtectionExecuted' })[0]?.args;
      log('info', 'executed', {
        id, tx: r.hash, block: rcpt.blockNumber, sender: keeperAddress, gasUsed: rcpt.gasUsed,
        repaid: ev ? amt(ev.amount, m) : null, debtBefore: ev ? amt(ev.debtBefore, m) : null, debtAfter: ev ? amt(ev.debtAfter, m) : null,
        hfBefore: hf(ev?.hfBefore ?? q.hf), hfAfter: hf(ev?.hfAfter), tipEarned: ev ? amt(ev.tip, m) : null,
      });
      executed++;
      if (ev?.tip) { tipsRaw[m.symbol] = (tipsRaw[m.symbol] ?? 0n) + ev.tip; state.tipsEarned[m.symbol] = formatUnits(tipsRaw[m.symbol], m.decimals); }
    } catch (e) {
      const rv = revertOf(e);
      log('warn', 'execution failed', { id, tx: e.tx ?? null, error: errText(e), revert: rv?.name ?? null, reason: rv?.reason ?? null });
      failed++;
    }
  }
  if (ready.length > MAX_TX_PER_ROUND) log('info', 'more executable policies left for the next round', { left: ready.length - MAX_TX_PER_ROUND });
  state.executions += executed;
  return { executed, failed, changed };
}

async function guardedRound() {
  state.lastRoundAt = new Date().toISOString();
  state.rounds++;
  try {
    const r = await round();
    state.lastSuccessAt = new Date().toISOString();
    if (state.consecutiveFailures) log('info', 'recovered', { afterFailedRounds: state.consecutiveFailures });
    state.consecutiveFailures = 0;
    state.lastError = null;
    return r;
  } catch (e) {
    state.consecutiveFailures++;
    state.lastError = errText(e);
    log(state.consecutiveFailures >= 4 ? 'error' : 'warn', 'round failed', { error: state.lastError, consecutiveFailures: state.consecutiveFailures, lastSuccessAt: state.lastSuccessAt });
    return null;
  }
}

if (ONCE || DRY) {
  const r = await guardedRound();
  process.exit(!r || r.failed ? 1 : 0);
}

if (HEALTH_PORT) {
  createServer((req, res) => {
    const age = state.lastSuccessAt ? Date.now() - Date.parse(state.lastSuccessAt) : Infinity;
    const ok = age < INTERVAL_MS * 4 + 30_000;
    res.writeHead(ok ? 200 : 503, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok, keeper: keeperAddress, ...state }));
  }).listen(HEALTH_PORT, () => log('info', 'health endpoint listening', { port: HEALTH_PORT }));
}

let stop = false;
process.on('SIGINT', () => { stop = true; log('info', 'stopping after this round'); });
process.on('SIGTERM', () => { stop = true; });
while (!stop) {
  await guardedRound();
  for (let waited = 0; waited < INTERVAL_MS && !stop; waited += 250) await sleep(250);
}
log('info', 'keeper stopped');
process.exit(0);
