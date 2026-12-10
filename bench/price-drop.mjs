#!/usr/bin/env node
/**
 * Arc Testnet price-drop benchmark driver. It consumes already-created mock-market policies; it does not
 * manufacture balances, positions, policy state, timestamps, or execution evidence.
 *
 * Case JSON shape: [{"policyId":"7","feed":"0x...","basePrice":"8000000000000",
 *   "dropPrice":"7000000000000","expectedSymbol":"USDC","capBinding":true}]
 * Instead of a fixed dropPrice a case may give "dropToHf": "1.25": after the base price is posted the driver reads the
 * position's health factor from the policy's adapter and posts the price that brings it to that HF
 * (HF is linear in the collateral price). This keeps a reused policy executable after earlier runs repaid part of it.
 *
 * Runs: BENCH_RUNS cases (default 12 in the keeper phase, 5 in the permissionless phase), from the top of the file.
 * Keeper phase against the hosted keeper: BENCH_START_KEEPER=no (no keeper key needed). Every successful run also
 * records the execution receipt's gasUsed and gas cost (native USDC, 18 dp) and the tip / gas ratio.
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
const manager = env('PROTECTION_MANAGER', '0x477f454357B245A74FBae66b62D9d4CC671F65b2');
const scheduleMs = Number(env('BENCH_SCHEDULE_MS', '3000'));
const timeoutMs = Number(env('BENCH_EXECUTION_TIMEOUT_MS', '60000'));
// Stop the whole benchmark at the first run nobody executes in time, instead of moving the price again (default yes).
const stopOnTimeout = env('BENCH_STOP_ON_TIMEOUT', 'yes') === 'yes';
// Permissionless phase: the Hedgora keeper must be stopped. Its nonce is read before and after every run; any keeper
// transaction marks the run failed and stops the benchmark (on 2026-12-10 a keeper instance came back mid-phase).
const keeperAddress = env('BENCH_KEEPER_ADDRESS', '0xeB547BF08F04bcF8911dCCD0989175513a9E0089');
// BENCH_REQUIRE_KEEPER_EMPTY=yes: the keeper's gas was taken away (bench/keeper-gas.mjs drain), so its balance must stay 0.
const BENCH_REQUIRE_KEEPER_EMPTY = env('BENCH_REQUIRE_KEEPER_EMPTY', 'no') === 'yes';
const keeperGuard = [];
const casesFile = resolve(env('BENCH_CASES_FILE', resolve(here, 'cases.json')));
const phase = mode === 'auto' ? 'automatic' : mode === 'permissionless' ? 'permissionless' : '';
if (!phase) throw new Error('BENCH_MODE must be auto or permissionless.');
if (phase === 'permissionless' && env('BENCH_KEEPER_STOPPED_CONFIRMED') !== 'yes') throw new Error('Stop every keeper instance first and set BENCH_KEEPER_STOPPED_CONFIRMED=yes.');
// v3: the feeds belong to a separate feed-owner wallet (keeper/.env FEED_OWNER_PRIVATE_KEY), not the keeper.
const feedKey = env('BENCH_FEED_OWNER_PRIVATE_KEY', env('FEED_OWNER_PRIVATE_KEY'));
const execKey = env('BENCH_EXECUTOR_PRIVATE_KEY');
const startKeeper = env('BENCH_START_KEEPER', 'yes') === 'yes';
if (!/^0x[0-9a-fA-F]{64}$/.test(feedKey)) throw new Error('Set BENCH_FEED_OWNER_PRIVATE_KEY or FEED_OWNER_PRIVATE_KEY; the key is never printed.');
if (phase === 'automatic' && startKeeper && !/^0x[0-9a-fA-F]{64}$/.test(env('KEEPER_PRIVATE_KEY'))) {
  // the keeper key is not stored on this machine (it lives in the Railway keeper service)
  console.error('A local keeper needs KEEPER_PRIVATE_KEY, which is not stored on this machine. Measure the hosted keeper with BENCH_START_KEEPER=no, or give the key for this one run in the shell. Nothing was sent.');
  process.exit(2);
}
if (phase === 'permissionless' && !/^0x[0-9a-fA-F]{64}$/.test(execKey)) throw new Error('Permissionless phase requires BENCH_EXECUTOR_PRIVATE_KEY.');
const execAddress = phase === 'permissionless' ? privateKeyToAccount(execKey).address : null;
const cases = JSON.parse(await readFile(casesFile, 'utf8'));
const required = Number(env('BENCH_RUNS', phase === 'automatic' ? '12' : '5'));
if (!Number.isInteger(required) || required < 1) throw new Error('BENCH_RUNS must be a positive integer.');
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
const adapterAbi = parseAbi(['function positionState(bytes32 positionId) view returns ((address owner, address debtToken, uint256 debt, uint256 collateralValue, uint256 lt, uint256 priceUpdatedAt))']);
const MIN_TIP = await pub.readContract({ address: manager, abi: parseAbi(['function MIN_TIP() view returns (uint256)']), functionName: 'MIN_TIP' }).catch(() => 0n);
const WAD = 10n ** 18n;
const hfOf = (s) => (s.debt === 0n ? null : (s.collateralValue * s.lt) / s.debt);
const parseWad = (v) => {
  const m = /^(\d+)(?:\.(\d{1,18}))?$/.exec(String(v));
  if (!m) throw new Error(`Invalid dropToHf ${v}`);
  return BigInt(m[1]) * WAD + BigInt((m[2] ?? '').padEnd(18, '0') || '0');
};
const SKIPS = ['None', 'NotActive', 'Expired', 'Cooldown', 'AdapterDisabled', 'OwnerChanged', 'WrongToken', 'NoDebt', 'StalePrice', 'AboveTrigger', 'NothingToRepay', 'RepayTooSmall'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nowDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
// BENCH_OUT_DIR is for rehearsals on a local fork, so they never write into bench/results.
const outputDir = process.env.BENCH_OUT_DIR ? resolve(process.env.BENCH_OUT_DIR) : resolve(here, 'results', nowDate);
await mkdir(outputDir, { recursive: true });
const csvPath = resolve(outputDir, 'runs.csv');
const columns = ['runId','mode','policyId','token','triggerBlock','triggerTime','feedTxHash','executionBlock','executionTime','executor','amount','hfBefore','hfAfter','tip','latencyMs','blockDistance','capBindingObserved','status','failureReason','txHash','dropPrice','gasUsed','gasCostUsdc','tipOverGas'];
const csv = (v) => `"${String(v ?? '').replaceAll('"', '""')}"`;
const outputRows = [];
try {
  const previous = (await readFile(csvPath, 'utf8')).trim().split(/\r?\n/);
  // The header is written unquoted and the rows quoted, so parse both forms (a quoted-only parser read the header
  // as 0 columns and dropped every earlier row of the day on 2026-12-10).
  const parse = (line) => {
    const out = []; let cur = '', q = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (q && ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = !q; else if (ch === ',' && !q) { out.push(cur); cur = ''; } else cur += ch;
    }
    out.push(cur);
    return out;
  };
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
if (phase === 'automatic' && startKeeper) {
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
    const keeperBefore = phase === 'permissionless' ? await keeperState() : null;
    let symbol = c.expectedSymbol, decimals = 6, trigger = null, feedTxHash = '', capBindingObserved = false, recorded = false;
    try {
    if (!/^0x[0-9a-fA-F]{40}$/.test(feed) || !/^\d+$/.test(String(c.basePrice)) || (c.dropToHf === undefined && !/^\d+$/.test(String(c.dropPrice)))) throw new Error(`Invalid case configuration at index ${i}.`);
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
    const baselineHash = await setPrice(feed, BigInt(c.basePrice));
    feedTxHash = baselineHash;
    const baselineReceipt = await pub.waitForTransactionReceipt({ hash: baselineHash, timeout: 60000 });
    if (baselineReceipt.status !== 'success') throw new Error(`Baseline price update reverted: ${baselineHash}`);
    await sleep(500);
    let dropPrice = c.dropToHf === undefined ? BigInt(c.dropPrice) : null;
    if (dropPrice === null) {
      // HF scales with the collateral price: price_drop = base × targetHf / hf(base).
      const state = await pub.readContract({ address: policy.params.adapter, abi: adapterAbi, functionName: 'positionState', args: [policy.params.positionId] });
      const hf0 = hfOf(state);
      if (!hf0) throw new Error(`Policy ${policyId} has no debt to protect.`);
      dropPrice = (BigInt(c.basePrice) * parseWad(c.dropToHf)) / hf0;
    }
    const priceHash = await setPrice(feed, dropPrice);
    feedTxHash = priceHash;
    const priceReceipt = await pub.waitForTransactionReceipt({ hash: priceHash, timeout: 60000 });
    if (priceReceipt.status !== 'success') throw new Error(`Price update reverted: ${priceHash}`);
    trigger = await blockInfo(priceReceipt.blockNumber);
    // Read at the trigger block: on Arc (about 0.5 s blocks) the executor may already have acted by the latest block.
    const triggerQuote = await pub.readContract({ address: manager, abi: pmAbi, functionName: 'quote', args: [policyId], blockNumber: priceReceipt.blockNumber });
    capBindingObserved = triggerQuote.desired > triggerQuote.amount;
    if (triggerQuote.skip !== 0) throw new Error(`Price drop did not make policy ${policyId} executable: ${SKIPS[triggerQuote.skip] ?? triggerQuote.skip}`);
    const start = Date.now();
    const success = await waitExecution(policyId, priceReceipt.blockNumber, start);
    if (success) {
      const event = success.event.args;
      const latencyMs = Math.max(0, (success.block.time - trigger.time) * 1000);
      const receipt = await pub.getTransactionReceipt({ hash: success.event.transactionHash });
      const gasCostWei = receipt.gasUsed * receipt.effectiveGasPrice;
      // Gas is native USDC (18 dp); the tip is in the debt token (6 dp). For EURC the ratio is approximate.
      const tipWei = event.tip * 10n ** BigInt(18 - decimals);
      const tipOverGas = gasCostWei === 0n ? '' : (Number((tipWei * 10_000n) / gasCostWei) / 10_000).toFixed(4);
      const wrongExecutor = phase === 'permissionless' && event.keeper.toLowerCase() !== execAddress.toLowerCase();
      const tipBelowFloor = phase === 'permissionless' && event.tip < MIN_TIP;
      const capMissing = c.capBinding && !capBindingObserved;
      const reason = wrongExecutor ? `executor-not-the-no-role-wallet (${event.keeper})` : tipBelowFloor ? 'tip-below-MIN_TIP' : capMissing ? 'expected-cap-binding-not-observed' : '';
      outputRows.push({
        runId, mode: phase, policyId: policyId.toString(), token: symbol,
        triggerBlock: trigger.number.toString(), triggerTime: new Date(trigger.time * 1000).toISOString(), feedTxHash: priceHash,
        executionBlock: success.block.number.toString(), executionTime: new Date(success.block.time * 1000).toISOString(),
        executor: event.keeper, amount: formatUnits(event.amount, decimals), hfBefore: formatUnits(event.hfBefore, 18), hfAfter: formatUnits(event.hfAfter, 18),
        tip: formatUnits(event.tip, decimals), latencyMs, blockDistance: (success.block.number - trigger.number).toString(),
        capBindingObserved, status: reason ? 'failure' : 'success',
        failureReason: reason, txHash: success.event.transactionHash, dropPrice: dropPrice.toString(),
        gasUsed: receipt.gasUsed.toString(), gasCostUsdc: formatUnits(gasCostWei, 18), tipOverGas,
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
    if (activeExecutor && activeExecutor.exitCode === null) await stopChild(activeExecutor);
    activeExecutor = null;
    }
    let keeperRan = false;
    if (phase === 'permissionless') {
      await sleep(3000); // a competing keeper transaction lands a block or two after the execution
      const keeperAfter = await keeperState();
      keeperGuard.push({ runId, before: keeperBefore, after: keeperAfter });
      await writeFile(resolve(outputDir, 'keeper-guard.json'), JSON.stringify({ keeper: keeperAddress, note: 'keeper wallet balance (USDC gas, wei) and nonce read before and 3 s after each permissionless run', runs: keeperGuard }, null, 2) + '\n');
      const moved = keeperAfter.nonce !== keeperBefore.nonce;
      const funded = BENCH_REQUIRE_KEEPER_EMPTY && (keeperBefore.balanceWei !== '0' || keeperAfter.balanceWei !== '0');
      if (moved || funded) {
        keeperRan = true;
        const row = outputRows.at(-1);
        row.status = 'failure';
        row.failureReason = `${moved ? `keeper-was-running (keeper nonce ${keeperBefore.nonce} -> ${keeperAfter.nonce})` : `keeper-had-gas (${keeperBefore.balanceWei} / ${keeperAfter.balanceWei} wei)`}${row.failureReason ? `; ${row.failureReason}` : ''}`;
      }
    }
    await writeCsv();
    console.log(JSON.stringify({ run: i + 1, mode: phase, policyId: policyId.toString(), status: outputRows.at(-1).status, txHash: outputRows.at(-1).txHash, csvPath }));
    if (keeperRan) {
      console.log(JSON.stringify({ stopped: true, run: i + 1, reason: 'the Hedgora keeper sent a transaction or held gas during a permissionless run; stop every keeper instance (or drain its gas) and run again' }));
      break;
    }
    if (stopOnTimeout && String(outputRows.at(-1).failureReason ?? '').startsWith('execution-timeout')) {
      console.log(JSON.stringify({ stopped: true, run: i + 1, reason: `no execution within ${timeoutMs / 1000} s; stopping instead of trying again` }));
      break;
    }
  }
} finally {
  if (activeExecutor && activeExecutor.exitCode === null) await stopChild(activeExecutor);
  if (keeper && keeper.exitCode === null) await stopChild(keeper);
  // Leave each feed at its base price, not at the last drop: the feed refresher refuses a jump of more than 50 % and
  // would otherwise stay stuck on a proof price.
  for (const [feed, base] of new Map(cases.slice(0, required).map((c) => [c.feed, BigInt(c.basePrice)]))) {
    try {
      const hash = await setPrice(feed, base);
      const r = await pub.waitForTransactionReceipt({ hash, timeout: 60000 });
      console.log(JSON.stringify({ restoredBasePrice: feed, price: base.toString(), tx: hash, status: r.status }));
    } catch (e) { console.log(JSON.stringify({ restoreBasePriceFailed: feed, error: e.shortMessage ?? e.message })); }
  }
  await writeCsv();
  const summary = spawnSyncSummary(csvPath, resolve(outputDir, 'summary.md'));
  if (summary) console.log(summary);
}

/**
 * setPrice with a gas limit of estimate + 20 % (a bare estimate ran out at 38,018 of 38,018 on Arc), retrying up to
 * 3 times when the public RPC answers eth_sendRawTransaction with "does not exist": nothing was sent then, so the
 * same nonce and request are safe to resend.
 */
async function setPrice(feed, price) {
  const call = { account: feedAccount, address: feed, abi: feedAbi, functionName: 'setPrice', args: [price] };
  const gas = (await pub.estimateContractGas(call)) * 12n / 10n;
  for (let attempt = 0; ; attempt++) {
    try { return await feedWallet.writeContract({ address: feed, abi: feedAbi, functionName: 'setPrice', args: [price], gas }); } catch (e) {
      if (attempt >= 3 || !/eth_sendRawTransaction" does not exist/.test(e.shortMessage ?? e.message ?? '')) throw e;
      await sleep(3000 * (attempt + 1));
    }
  }
}

/** Keeper wallet balance and nonce read at one block. */
async function keeperState() {
  const block = await pub.getBlockNumber({ cacheTime: 0 });
  const [balance, nonce] = await Promise.all([pub.getBalance({ address: keeperAddress, blockNumber: block }), pub.getTransactionCount({ address: keeperAddress, blockNumber: block })]);
  return { block: block.toString(), balanceWei: balance.toString(), nonce };
}

/** SIGTERM, then SIGKILL after 5 s, so a child that ignores the signal cannot hold the benchmark. */
async function stopChild(child) {
  const exited = new Promise((r) => child.once('exit', r));
  child.kill('SIGTERM');
  const timer = setTimeout(() => { if (child.exitCode === null) child.kill('SIGKILL'); }, 5000);
  await exited;
  clearTimeout(timer);
}

function spawnSyncSummary(csvFile, summaryFile) {
  // Run the exact repository summarizer so summary values can never be hand-edited.
  const r = spawnSync(process.execPath, [resolve(here, 'summary.mjs'), csvFile, summaryFile], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`Summary generation failed: ${r.stderr}`);
  return r.stdout.trim();
}
