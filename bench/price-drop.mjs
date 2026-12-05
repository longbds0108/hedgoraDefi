#!/usr/bin/env node
/**
 * Arc Testnet price-drop benchmark driver. It consumes already-created mock-market policies; it does not
 * manufacture balances, positions, policy state, timestamps, or execution evidence.
 *
 * Case JSON shape: [{"policyId":"7","feed":"0x...","basePrice":"8000000000000",
 *   "dropPrice":"7000000000000","expectedSymbol":"USDC","capBinding":true}]
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicClient, createWalletClient, defineChain, formatUnits, http, parseAbi, parseEventLogs } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

const here = dirname(fileURLToPath(import.meta.url));
const env = (key, fallback = '') => (process.env[key] ?? fallback).trim();
const mode = env('BENCH_MODE', process.argv[2] ?? 'auto');
const rpc = env('ARC_RPC_URL', 'https://rpc.testnet.arc.io');
const ws = env('ARC_WS_URL', rpc.replace(/^https:/, 'wss:').replace(/^http:/, 'ws:'));
const manager = env('PROTECTION_MANAGER', '0x856577feD956Add245664498053CAE2E607CAB7D');
const scheduleMs = Number(env('BENCH_SCHEDULE_MS', '3000'));
const timeoutMs = Number(env('BENCH_EXECUTION_TIMEOUT_MS', '45000'));
const casesFile = resolve(env('BENCH_CASES_FILE', resolve(here, 'cases.json')));
const phase = mode === 'auto' ? 'automatic' : mode === 'permissionless' ? 'permissionless' : '';
if (!phase) throw new Error('BENCH_MODE must be auto or permissionless.');
if (phase === 'permissionless' && env('BENCH_KEEPER_STOPPED_CONFIRMED') !== 'yes') throw new Error('Stop every keeper instance first and set BENCH_KEEPER_STOPPED_CONFIRMED=yes.');
const feedKey = env('BENCH_FEED_OWNER_PRIVATE_KEY', env('KEEPER_PRIVATE_KEY'));
const execKey = env('BENCH_EXECUTOR_PRIVATE_KEY');
if (!/^0x[0-9a-fA-F]{64}$/.test(feedKey)) throw new Error('Set BENCH_FEED_OWNER_PRIVATE_KEY (or KEEPER_PRIVATE_KEY); key is never printed.');
if (phase === 'automatic' && !/^0x[0-9a-fA-F]{64}$/.test(env('KEEPER_PRIVATE_KEY'))) throw new Error('Automatic phase requires KEEPER_PRIVATE_KEY.');
if (phase === 'permissionless' && !/^0x[0-9a-fA-F]{64}$/.test(execKey)) throw new Error('Permissionless phase requires BENCH_EXECUTOR_PRIVATE_KEY.');
const cases = JSON.parse(await readFile(casesFile, 'utf8'));
const required = phase === 'automatic' ? 30 : 10;
if (!Array.isArray(cases) || cases.length < required) throw new Error(`${phase} phase requires at least ${required} prepared cases; received ${cases?.length ?? 0}.`);
const symbols = new Set(cases.slice(0, required).map((c) => c.expectedSymbol));
if (!symbols.has('USDC') || !symbols.has('EURC')) throw new Error('Cases must include both USDC and EURC debt policies.');
if (phase === 'automatic' && !cases.slice(0, required).some((c) => c.expectedSymbol === 'USDC' && c.capBinding) || phase === 'automatic' && !cases.slice(0, required).some((c) => c.expectedSymbol === 'EURC' && c.capBinding)) {
  throw new Error('Automatic cases must include cap-binding scenarios for both USDC and EURC.');
}

const chain = defineChain({ id: 5042002, name: 'Arc Testnet', nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 }, rpcUrls: { default: { http: [rpc], webSocket: [ws] } } });
const pub = createPublicClient({ chain, transport: http(rpc, { timeout: 20_000, retryCount: 2 }) });
const feedAccount = privateKeyToAccount(feedKey);
const feedWallet = createWalletClient({ account: feedAccount, chain, transport: http(rpc, { retryCount: 0 }) });
const pmAbi = parseAbi([
  'function policy(uint256 id) view returns ((address owner, address token, uint8 status, uint32 version, uint64 lastExecutedAt, uint64 spentDay, uint256 spentToday, (address adapter, bytes32 positionId, uint256 trigger, uint256 target, uint256 maxPerExecution, uint256 dailyLimit, uint32 cooldown, uint64 expiry, uint16 tipBps, uint256 tipMax, bool keeperOnly) params))',
  'function quote(uint256 id) view returns ((uint8 skip, uint256 hf, uint256 debt, uint256 desired, uint256 amount, uint256 tip))',
  'event ProtectionExecuted(uint256 indexed id, address indexed keeper, address indexed token, uint256 amount, uint256 hfBefore, uint256 hfAfter, uint256 debtBefore, uint256 debtAfter, uint256 tip)',
]);
const feedAbi = parseAbi(['function owner() view returns (address)', 'function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)', 'function setPrice(int256 price)']);
const tokenAbi = parseAbi(['function symbol() view returns (string)', 'function decimals() view returns (uint8)']);
const SKIPS = ['None', 'NotActive', 'Expired', 'Cooldown', 'AdapterDisabled', 'OwnerChanged', 'WrongToken', 'NoDebt', 'StalePrice', 'AboveTrigger', 'NothingToRepay'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nowDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const outputDir = resolve(here, 'results', nowDate);
await mkdir(outputDir, { recursive: true });
const csvPath = resolve(outputDir, 'runs.csv');
const columns = ['runId','mode','policyId','token','triggerBlock','triggerTime','feedTxHash','executionBlock','executionTime','executor','amount','hfBefore','hfAfter','tip','latencyMs','blockDistance','capBindingObserved','status','failureReason','txHash'];
const csv = (v) => `"${String(v ?? '').replaceAll('"', '""')}"`;
const outputRows = [];
try {
  const previous = (await readFile(csvPath, 'utf8')).trim().split(/\r?\n/);
  const parse = (line) => [...line.matchAll(/"((?:[^"]|"")*)"/g)].map((m) => m[1].replaceAll('""', '"'));
  if (previous.length > 1) {
    const keys = parse(previous[0]);
    for (const line of previous.slice(1)) { const values = parse(line); if (values.length === keys.length) outputRows.push(Object.fromEntries(keys.map((k, i) => [k, values[i]]))); }
  }
} catch { /* first benchmark run for this date */ }
const writeCsv = async () => writeFile(csvPath, [columns.join(','), ...outputRows.map((r) => columns.map((k) => csv(r[k])).join(','))].join('\n') + '\n');
const delayUntil = async (t) => { const ms = t - Date.now(); if (ms > 0) await sleep(ms); };
const blockInfo = async (n) => {
  const b = await pub.getBlock({ blockNumber: n });
  return { number: b.number, time: Number(b.timestamp) };
};
const allEvents = async (id, from, to) => pub.getContractEvents({ address: manager, abi: pmAbi, eventName: 'ProtectionExecuted', args: { id: BigInt(id) }, fromBlock: from, toBlock: to }).catch(() => []);
const waitExecution = async (id, fromBlock, startedAt) => {
  while (Date.now() - startedAt < timeoutMs) {
    const latest = await pub.getBlockNumber();
    if (latest >= fromBlock) {
      const events = await allEvents(id, fromBlock, latest);
      if (events.length) {
        const e = events[0];
        const b = await blockInfo(e.blockNumber);
        return { event: e, block: b };
      }
    }
    await sleep(250);
  }
  return null;
};
let keeper;
let activeExecutor;
const keeperTx = new Map();
const childLogs = (child, onLine) => {
  let buffer = '';
  child.stdout?.on('data', (chunk) => {
    buffer += chunk;
    let i;
    while ((i = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, i); buffer = buffer.slice(i + 1);
      try { onLine(JSON.parse(line)); } catch { /* preserve non-JSON output as diagnostics only */ }
    }
  });
};
if (phase === 'automatic' && env('BENCH_START_KEEPER', 'yes') === 'yes') {
  keeper = spawn(process.execPath, [resolve(here, '..', 'keeper.mjs')], {
    env: { ...process.env, ARC_RPC_URL: rpc, ARC_WS_URL: ws, PROTECTION_MANAGER: manager, REFRESH_MOCK_FEEDS: '', HEALTH_PORT: '0' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  childLogs(keeper, (row) => { if (row.id && row.tx && row.msg === 'execution sent') keeperTx.set(String(row.id), row.tx); });
  await sleep(Number(env('BENCH_KEEPER_WARMUP_MS', '3000')));
}

try {
  if (await pub.getChainId() !== 5042002) throw new Error('Refusing to benchmark a non-Arc-Testnet chain.');
  for (let i = 0; i < required; i++) {
    const c = cases[i], policyId = BigInt(c.policyId), feed = c.feed;
    const runId = `${nowDate}-${phase}-${String(i + 1).padStart(2, '0')}`;
    let symbol = c.expectedSymbol, decimals = 6, trigger = null, feedTxHash = '', capBindingObserved = false, recorded = false;
    try {
    if (!/^0x[0-9a-fA-F]{40}$/.test(feed) || !/^\d+$/.test(String(c.basePrice)) || !/^\d+$/.test(String(c.dropPrice))) throw new Error(`Invalid case configuration at index ${i}.`);
    const policy = await pub.readContract({ address: manager, abi: pmAbi, functionName: 'policy', args: [policyId] });
    [symbol, decimals] = await Promise.all([
      pub.readContract({ address: policy.token, abi: tokenAbi, functionName: 'symbol' }),
      pub.readContract({ address: policy.token, abi: tokenAbi, functionName: 'decimals' }),
    ]);
    const owner = await pub.readContract({ address: feed, abi: feedAbi, functionName: 'owner' });
    if (owner.toLowerCase() !== feedAccount.address.toLowerCase()) throw new Error(`Configured feed signer does not own feed ${feed}.`);
    if (symbol !== c.expectedSymbol) throw new Error(`Policy ${policyId} is ${symbol}, configured as ${c.expectedSymbol}.`);
    const scheduledAt = Date.now() + i * scheduleMs;
    await delayUntil(scheduledAt);
    if (phase === 'permissionless') {
      activeExecutor = spawn(process.execPath, [resolve(here, 'independent-executor.mjs')], {
        env: { ...process.env, ARC_RPC_URL: rpc, ARC_WS_URL: ws, PROTECTION_MANAGER: manager, BENCH_POLICY_IDS: policyId.toString() },
        stdio: ['ignore', 'pipe', 'inherit'],
      });
      childLogs(activeExecutor, (row) => { if (row.msg === 'execution sent') keeperTx.set(policyId.toString(), row.txHash); });
      await sleep(1500);
    }
    const baselineHash = await feedWallet.writeContract({ address: feed, abi: feedAbi, functionName: 'setPrice', args: [BigInt(c.basePrice)] });
    feedTxHash = baselineHash;
    const baselineReceipt = await pub.waitForTransactionReceipt({ hash: baselineHash, timeout: 60000 });
    if (baselineReceipt.status !== 'success') throw new Error(`Baseline price update reverted: ${baselineHash}`);
    await sleep(500);
    const priceHash = await feedWallet.writeContract({ address: feed, abi: feedAbi, functionName: 'setPrice', args: [BigInt(c.dropPrice)] });
    feedTxHash = priceHash;
    const priceReceipt = await pub.waitForTransactionReceipt({ hash: priceHash, timeout: 60000 });
    if (priceReceipt.status !== 'success') throw new Error(`Price update reverted: ${priceHash}`);
    trigger = await blockInfo(priceReceipt.blockNumber);
    const triggerQuote = await pub.readContract({ address: manager, abi: pmAbi, functionName: 'quote', args: [policyId] });
    capBindingObserved = triggerQuote.desired > triggerQuote.amount;
    if (triggerQuote.skip !== 0) throw new Error(`Price drop did not make policy ${policyId} executable: ${SKIPS[triggerQuote.skip] ?? triggerQuote.skip}`);
    const start = Date.now();
    const success = await waitExecution(policyId, priceReceipt.blockNumber, start);
    if (success) {
      const event = success.event.args;
      const latencyMs = Math.max(0, (success.block.time - trigger.time) * 1000);
      outputRows.push({
        runId, mode: phase, policyId: policyId.toString(), token: symbol,
        triggerBlock: trigger.number.toString(), triggerTime: new Date(trigger.time * 1000).toISOString(), feedTxHash: priceHash,
        executionBlock: success.block.number.toString(), executionTime: new Date(success.block.time * 1000).toISOString(),
        executor: event.keeper, amount: formatUnits(event.amount, decimals), hfBefore: formatUnits(event.hfBefore, 18), hfAfter: formatUnits(event.hfAfter, 18),
        tip: formatUnits(event.tip, decimals), latencyMs, blockDistance: (success.block.number - trigger.number).toString(),
        capBindingObserved, status: c.capBinding && !capBindingObserved ? 'failure' : 'success',
        failureReason: c.capBinding && !capBindingObserved ? 'expected-cap-binding-not-observed' : '', txHash: success.event.transactionHash,
      });
      recorded = true;
    } else {
      const lastQuote = await pub.readContract({ address: manager, abi: pmAbi, functionName: 'quote', args: [policyId] }).catch(() => null);
      outputRows.push({ runId, mode: phase, policyId: policyId.toString(), token: symbol,
        triggerBlock: trigger.number.toString(), triggerTime: new Date(trigger.time * 1000).toISOString(), feedTxHash: priceHash,
        capBindingObserved, status: 'failure', failureReason: `execution-timeout${lastQuote ? `; quote=${SKIPS[lastQuote.skip] ?? lastQuote.skip}` : ''}`, txHash: keeperTx.get(policyId.toString()) ?? '' });
      recorded = true;
    }
    } catch (e) {
      if (!recorded) outputRows.push({ runId, mode: phase, policyId: policyId.toString(), token: symbol, triggerBlock: trigger?.number?.toString() ?? '', triggerTime: trigger ? new Date(trigger.time * 1000).toISOString() : '', feedTxHash,
        capBindingObserved, status: 'failure', failureReason: e.shortMessage ?? e.message ?? String(e), txHash: keeperTx.get(policyId.toString()) ?? '' });
    } finally {
    if (activeExecutor && activeExecutor.exitCode === null) { activeExecutor.kill('SIGTERM'); await new Promise((r) => activeExecutor.once('exit', r)); }
    activeExecutor = null;
    }
    await writeCsv();
    console.log(JSON.stringify({ run: i + 1, mode: phase, policyId: policyId.toString(), status: outputRows.at(-1).status, txHash: outputRows.at(-1).txHash, csvPath }));
  }
} finally {
  if (activeExecutor && activeExecutor.exitCode === null) { activeExecutor.kill('SIGTERM'); await new Promise((r) => activeExecutor.once('exit', r)); }
  if (keeper && keeper.exitCode === null) { keeper.kill('SIGTERM'); await new Promise((r) => keeper.once('exit', r)); }
  await writeCsv();
  const summary = spawnSyncSummary(csvPath, resolve(outputDir, 'summary.md'));
  if (summary) console.log(summary);
}

function spawnSyncSummary(csvFile, summaryFile) {
  // Run the exact repository summarizer so summary values can never be hand-edited.
  const r = spawnSync(process.execPath, [resolve(here, 'summary.mjs'), csvFile, summaryFile], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`Summary generation failed: ${r.stderr}`);
  return r.stdout.trim();
}
