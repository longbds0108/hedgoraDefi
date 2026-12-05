#!/usr/bin/env node
/**
 * Hedgora keeper: finds policies whose quote() says "executable" and calls executeProtection(id).
 *
 * The keeper is deliberately dumb. The contract decides whether a policy may run and how much is repaid;
 * the keeper only picks the moment. It cannot choose an amount or a recipient, and an unregistered
 * keeper is refused on-chain.
 *
 *   node keeper.mjs             loop forever (INTERVAL_MS between rounds)
 *   node keeper.mjs --once      one round, then exit (exit code 1 if any execution failed)
 *   node keeper.mjs --dry-run   read and report only, never send (no key needed)
 *
 * Configuration comes from the environment (see .env.example). The key is never logged.
 */
import { createPublicClient, createWalletClient, defineChain, formatUnits, http, parseAbi, parseEventLogs } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

const args = new Set(process.argv.slice(2));
const ONCE = args.has('--once');
const DRY = args.has('--dry-run');

const env = (k, d) => (process.env[k] ?? '').trim() || d;
const RPC = env('ARC_RPC_URL', 'https://rpc.testnet.arc.io');
const MANAGER = env('PROTECTION_MANAGER', '0x9E9E5594e93EB5DF6B1055aD0dca43180Bd1dCe8');
const INTERVAL_MS = Number(env('INTERVAL_MS', '15000'));
const MAX_TX_PER_ROUND = Number(env('MAX_TX_PER_ROUND', '5'));
const MIN_GAS_USDC = Number(env('MIN_GAS_USDC', '0.5'));
// Testnet only: mock feeds whose owner is this keeper get their current price re-posted before it goes stale.
const MOCK_FEEDS = env('REFRESH_MOCK_FEEDS', '').split(',').map((s) => s.trim()).filter(Boolean);
const TESTNET_ID = 5042002;

const SKIP = ['None', 'NotActive', 'Expired', 'Cooldown', 'AdapterDisabled', 'OwnerChanged', 'WrongToken', 'NoDebt', 'StalePrice', 'AboveTrigger', 'NothingToRepay'];
const pmAbi = parseAbi([
  'function nextPolicyId() view returns (uint256)',
  'function isKeeper(address) view returns (bool)',
  'function paused() view returns (bool)',
  'function maxOracleAge() view returns (uint256)',
  'function quote(uint256 id) view returns ((uint8 skip, uint256 hf, uint256 debt, uint256 desired, uint256 amount))',
  'function executeProtection(uint256 id) returns (uint256 amount)',
  'event ProtectionExecuted(uint256 indexed id, address indexed keeper, address indexed token, uint256 amount, uint256 hfBefore, uint256 hfAfter, uint256 debtBefore, uint256 debtAfter)',
  'error NotKeeper()',
  'error NotExecutable(uint8 reason)',
  'error HfNotImproved(uint256 before, uint256 afterHf)',
  'error EnforcedPause()',
]);
const feedAbi = parseAbi([
  'function owner() view returns (address)',
  'function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)',
  'function setPrice(int256 price)',
]);

const log = (level, msg, extra = {}) => console.log(JSON.stringify({ t: new Date().toISOString(), level, msg, ...extra }, (_, v) => (typeof v === 'bigint' ? v.toString() : v)));
const hf = (x) => (x > 10n ** 30n ? 'inf' : Number(formatUnits(x, 18)).toFixed(3));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const pub = createPublicClient({ transport: http(RPC, { timeout: 15_000, retryCount: 3 }) });
const chainId = await pub.getChainId();
const chain = defineChain({ id: chainId, name: `Arc ${chainId}`, nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });

if (chainId !== TESTNET_ID && env('ALLOW_NON_TESTNET', '') !== 'yes') {
  log('error', 'Refusing to run: Hedgora is only deployed (unaudited) on Arc Testnet. Set ALLOW_NON_TESTNET=yes only for an audited deployment.', { chainId });
  process.exit(2);
}

let account = null;
let wallet = null;
if (!DRY) {
  const key = env('KEEPER_PRIVATE_KEY', '');
  if (!/^(0x)?[0-9a-fA-F]{64}$/.test(key)) { log('error', 'KEEPER_PRIVATE_KEY is missing or malformed. Use --dry-run to only read.'); process.exit(2); }
  account = privateKeyToAccount(key.startsWith('0x') ? key : `0x${key}`);
  // retryCount 0 on writes: a retried send could double-submit. Sends are retried below only for known transient RPC errors.
  wallet = createWalletClient({ account, chain, transport: http(RPC, { timeout: 20_000, retryCount: 0 }) });
  const allowed = await pub.readContract({ address: MANAGER, abi: pmAbi, functionName: 'isKeeper', args: [account.address] });
  if (!allowed) { log('error', 'This address is not a registered keeper; executeProtection would revert.', { keeper: account.address }); process.exit(2); }
}
log('info', 'keeper started', { chainId, manager: MANAGER, keeper: account?.address ?? null, mode: DRY ? 'dry-run' : ONCE ? 'once' : 'loop', interval: INTERVAL_MS, mockFeeds: MOCK_FEEDS.length });

async function send(req) {
  const { request } = await pub.simulateContract({ account, ...req });
  for (let i = 0; ; i++) {
    try { return await wallet.writeContract(request); }
    catch (e) {
      const m = e.shortMessage || e.message || '';
      // The public Arc RPC sometimes answers "method not supported" for eth_sendRawTransaction; nothing was sent.
      if (i < 4 && /not supported|timeout|fetch failed/i.test(m)) { await sleep(1500 * (i + 1)); continue; }
      throw e;
    }
  }
}

async function refreshFeeds(maxAge) {
  if (DRY || chainId !== TESTNET_ID) return;
  const now = Math.floor(Date.now() / 1000);
  for (const feed of MOCK_FEEDS) {
    try {
      const [owner, round] = await Promise.all([
        pub.readContract({ address: feed, abi: feedAbi, functionName: 'owner' }),
        pub.readContract({ address: feed, abi: feedAbi, functionName: 'latestRoundData' }),
      ]);
      if (owner.toLowerCase() !== account.address.toLowerCase()) { log('warn', 'mock feed not owned by keeper, skipped', { feed }); continue; }
      const age = now - Number(round[3]);
      if (age < Number(maxAge) / 2) continue;
      const hash = await send({ address: feed, abi: feedAbi, functionName: 'setPrice', args: [round[1]] });
      await pub.waitForTransactionReceipt({ hash });
      log('info', 'mock feed refreshed with its unchanged price (testnet only)', { feed, price: round[1], ageBefore: age, tx: hash });
    } catch (e) { log('warn', 'mock feed refresh failed', { feed, error: e.shortMessage || e.message }); }
  }
}

async function round() {
  const [next, paused, maxAge] = await Promise.all([
    pub.readContract({ address: MANAGER, abi: pmAbi, functionName: 'nextPolicyId' }),
    pub.readContract({ address: MANAGER, abi: pmAbi, functionName: 'paused' }),
    pub.readContract({ address: MANAGER, abi: pmAbi, functionName: 'maxOracleAge' }),
  ]);
  if (paused) { log('warn', 'manager is paused by admin; nothing can execute'); return { executed: 0, failed: 0 }; }
  if (MOCK_FEEDS.length) await refreshFeeds(maxAge);

  const ids = []; for (let i = 1n; i < next; i++) ids.push(i);
  const quotes = await Promise.all(ids.map((id) => pub.readContract({ address: MANAGER, abi: pmAbi, functionName: 'quote', args: [id] })
    .then((q) => ({ id, q })).catch((e) => ({ id, error: e.shortMessage || e.message }))));
  const counts = {};
  const ready = [];
  for (const r of quotes) {
    if (r.error) { counts.QuoteError = (counts.QuoteError ?? 0) + 1; continue; }
    const s = SKIP[r.q.skip] ?? `Unknown${r.q.skip}`;
    counts[s] = (counts[s] ?? 0) + 1;
    if (s === 'None') ready.push(r);
  }
  log('info', 'round', { block: await pub.getBlockNumber(), policies: ids.length, skips: counts, executable: ready.map((r) => ({ id: r.id, hf: hf(r.q.hf), amount: r.q.amount })) });

  let executed = 0, failed = 0;
  for (const { id, q } of ready.slice(0, MAX_TX_PER_ROUND)) {
    if (DRY) { log('info', 'dry-run: would execute', { id, amount: q.amount, hf: hf(q.hf) }); continue; }
    try {
      const hash = await send({ address: MANAGER, abi: pmAbi, functionName: 'executeProtection', args: [id] });
      const rcpt = await pub.waitForTransactionReceipt({ hash, timeout: 60_000 });
      if (rcpt.status !== 'success') throw new Error(`reverted on-chain (${hash})`);
      const ev = parseEventLogs({ abi: pmAbi, logs: rcpt.logs, eventName: 'ProtectionExecuted' })[0]?.args;
      log('info', 'executed', { id, tx: hash, gasUsed: rcpt.gasUsed, repaid: ev?.amount ?? null, hfBefore: ev ? hf(ev.hfBefore) : hf(q.hf), hfAfter: ev ? hf(ev.hfAfter) : null, debtAfter: ev?.debtAfter ?? null });
      executed++;
    } catch (e) {
      // Another keeper, a price move or a cooldown can make a quote stale between read and send; the contract re-checks everything.
      log('warn', 'execution failed', { id, error: e.shortMessage || e.message });
      failed++;
    }
  }
  if (ready.length > MAX_TX_PER_ROUND) log('info', 'more executable policies left for the next round', { left: ready.length - MAX_TX_PER_ROUND });
  if (account) {
    const bal = Number(formatUnits(await pub.getBalance({ address: account.address }), 18));
    if (bal < MIN_GAS_USDC) log('warn', 'keeper gas balance is low', { usdc: bal.toFixed(4) });
  }
  return { executed, failed };
}

let stop = false;
process.on('SIGINT', () => { stop = true; log('info', 'stopping after this round'); });
process.on('SIGTERM', () => { stop = true; });

if (ONCE || DRY) {
  const r = await round();
  process.exit(r.failed ? 1 : 0);
}
while (!stop) {
  try { await round(); } catch (e) { log('error', 'round failed', { error: e.shortMessage || e.message }); }
  for (let waited = 0; waited < INTERVAL_MS && !stop; waited += 500) await sleep(500);
}
log('info', 'keeper stopped');
