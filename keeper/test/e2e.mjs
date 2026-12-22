#!/usr/bin/env node
/**
 * Keeper integration test on a local anvil chain (no testnet funds, no secrets).
 *
 * Deploys the real contracts from ../contracts/out (run `forge build` first), opens a mock position and a
 * policy, then runs keeper.mjs as a child process and checks what it does:
 *   1. dry-run above trigger: reports, sends nothing
 *   2. dry-run below trigger: reports the quoted amount
 *   3. --once: executes, amount capped by maxPerExecution, ProtectionExecuted logged with tx hash
 *   4. --once again: Cooldown, nothing sent
 *   5. two keepers in the same block: the debt is repaid once, the loser sends nothing or reverts on-chain
 *   6. daily limit: partial amount, then NothingToRepay
 *   7. loop through an RPC outage: rounds fail, keeper recovers and executes without a duplicate
 *   8. restart: the new process reads the on-chain state (Cooldown) and sends nothing
 *   ... 9-17: allowlist, lost send response, tip, Stork, alerts, WebSocket fallback, v1 refusal, round throttle, policy version
 *  18. several instances with one key: nonce conflicts are warnings, no re-send after another execution, one fresh-nonce
 *      re-send when the nonce went to something else, and two real processes repay once
 *
 * Usage: node test/e2e.mjs   (needs anvil on PATH or in ~/.foundry/bin)
 */
import { spawn } from 'node:child_process';
import { readFileSync, existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir, tmpdir } from 'node:os';
import { createPublicClient, createWalletClient, defineChain, encodePacked, http, keccak256, parseUnits, toHex } from 'viem';
import { mnemonicToAccount, privateKeyToAccount } from 'viem/accounts';
import { libraryNames, linkBytecode } from './link-library.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const OUT = join(here, '..', '..', 'contracts', 'out');
const KEEPER = join(here, '..', 'keeper.mjs');
const PORT = 18645, PROXY_PORT = 18646;
const RPC = `http://127.0.0.1:${PORT}`;
// anvil's default dev mnemonic: 0 admin/deployer, 1 keeper, 2 second keeper, 3 alice, 4 bob, 5 carol
const KEYS = [0, 1, 2, 3, 4, 5].map((i) => `0x${Buffer.from(mnemonicToAccount('test test test test test test test test test test test junk', { addressIndex: i }).getHdKey().privateKey).toString('hex')}`);
const [admin, k1, k2, alice, bob, carol] = KEYS.map((k) => privateKeyToAccount(k));
const storkSigner = privateKeyToAccount(`0x${'5707c'.padStart(64, '0')}`);
const USD = 1_000_000n;

let failures = 0;
const ok = (cond, name, extra) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra !== undefined ? `  ${JSON.stringify(extra, (_, v) => (typeof v === 'bigint' ? v.toString() : v))}` : ''}`);
  if (!cond) failures++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const art = (name) => JSON.parse(readFileSync(join(OUT, `${name}.sol`, `${name}.json`), 'utf8'));

// ------------------------------------------------------------------ chain
const anvilBin = existsSync(join(homedir(), '.foundry/bin/anvil')) ? join(homedir(), '.foundry/bin/anvil') : 'anvil';
const anvil = spawn(anvilBin, ['--chain-id', '5042002', '--port', String(PORT), '--silent'], { stdio: 'ignore' });
process.on('exit', () => anvil.kill());
const chain = defineChain({ id: 5042002, name: 'anvil-arc', nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const pub = createPublicClient({ chain, transport: http(RPC) });
for (let i = 0; i < 50; i++) { try { await pub.getChainId(); break; } catch { await sleep(200); } }
const w = (acct) => createWalletClient({ account: acct, chain, transport: http(RPC) });
const rpc = (method, params = []) => pub.request({ method, params });

async function deploy(name, args = []) {
  const a = art(name);
  const libs = {};
  for (const lib of libraryNames(a)) libs[lib] = (await deploy(lib)).address;
  const hash = await w(admin).deployContract({ abi: a.abi, bytecode: linkBytecode(a, libs), args });
  const r = await pub.waitForTransactionReceipt({ hash });
  return { address: r.contractAddress, abi: a.abi };
}
// setKeeper is timelocked (24 h): queue, wait the delay on anvil, execute.
async function setKeeperTimelocked(acct, c, keeper, allowed) {
  await tx(acct, c, 'queueSetKeeper', [keeper, allowed]);
  await rpc('evm_increaseTime', [86_400]);
  await rpc('evm_mine');
  await tx(acct, c, 'executeSetKeeper', [keeper, allowed]);
}
async function tx(acct, c, fn, args = []) {
  const { request } = await pub.simulateContract({ account: acct, address: c.address, abi: c.abi, functionName: fn, args });
  const hash = await w(acct).writeContract(request);
  const r = await pub.waitForTransactionReceipt({ hash });
  if (r.status !== 'success') throw new Error(`${fn} reverted`);
  return r;
}
const read = (c, fn, args = []) => pub.readContract({ address: c.address, abi: c.abi, functionName: fn, args });

const usdc = await deploy('MockERC20', ['USD Coin (test)', 'USDC', 6]);
const mbtc = await deploy('MockERC20', ['Mock cirBTC', 'mcirBTC', 8]);
const feed = await deploy('MockPriceFeed', [8, 80_000n * 10n ** 8n]);
const market = await deploy('MockLendingMarket', [mbtc.address, usdc.address, feed.address, parseUnits('0.8', 18)]);
const adapter = await deploy('MockLendingAdapter', [market.address]);
// Stork-priced market for scenario 12, deployed up front: adapters are enabled at construction, and any later
// adapter change goes through the manager's 24-hour timelock.
const stork = await deploy('StorkHarness', [storkSigner.address]);
const feedS = await deploy('StorkPriceAdapter', [stork.address, 'BTCUSD']);
const marketS = await deploy('MockLendingMarket', [mbtc.address, usdc.address, feedS.address, parseUnits('0.8', 18)]);
const adapterS = await deploy('MockLendingAdapter', [marketS.address]);
const vault = await deploy('ReserveVault', [[usdc.address]]);
const manager = await deploy('ProtectionManager', [vault.address, admin.address, 3600n, [adapter.address, adapterS.address]]);
const executor = await deploy('RepayExecutor', [manager.address]);
// The keeper takes its manager from a v5 manifest (DEPLOYMENT_MANIFEST). This test writes one for its own chain.
const DEPLOYMENT_MANIFEST = join(mkdtempSync(join(tmpdir(), 'hedgora-e2e-')), 'arc-testnet-v5.json');
writeFileSync(DEPLOYMENT_MANIFEST, JSON.stringify({ version: 5, chainId: 5042002, core: { ProtectionManager: manager.address, ReserveVault: vault.address, RepayExecutor: executor.address }, keeper: { address: k1.address } }));
await tx(admin, manager, 'bindExecutor', [executor.address]);
await setKeeperTimelocked(admin, manager, k1.address, true);
await setKeeperTimelocked(admin, manager, k2.address, true);
await tx(admin, feed, 'setPrice', [80_000n * 10n ** 8n]); // the 24 h keeper wait made the deploy price old: set it again, as at deploy
await tx(admin, vault, 'bind', [manager.address, executor.address]);
await tx(admin, usdc, 'mint', [admin.address, 1_000_000n * USD]);
await tx(admin, usdc, 'approve', [market.address, 1_000_000n * USD]);
await tx(admin, market, 'supply', [1_000_000n * USD]);

// alice: 0.1 cirBTC at 80,000, LT 0.8, debt 4,000 -> HF 1.6
await tx(admin, mbtc, 'mint', [alice.address, 10_000_000n]);
await tx(alice, mbtc, 'approve', [market.address, 10_000_000n]);
await tx(alice, market, 'depositCollateral', [10_000_000n]);
await tx(alice, market, 'borrow', [4_000n * USD]);
await tx(admin, usdc, 'mint', [alice.address, 3_000n * USD]);
await tx(alice, usdc, 'approve', [vault.address, 3_000n * USD]);
await tx(alice, vault, 'deposit', [usdc.address, 3_000n * USD]);
const block = await pub.getBlock();
const params = {
  adapter: adapter.address, positionId: `0x${alice.address.slice(2).toLowerCase().padStart(64, '0')}`,
  trigger: parseUnits('1.3', 18), target: parseUnits('1.6', 18), maxPerExecution: 200n * USD, dailyLimit: 500n * USD,
  cooldown: 60, expiry: block.timestamp + 86_400n * 30n, tipBps: 0, tipMax: 0n, keeperOnly: false,
};
await tx(alice, manager, 'createPolicy', [params, 1_000n * USD]);
const debt = () => read(market, 'debtOf', [alice.address]);
const warpFresh = async (secs, price) => {
  await rpc('evm_increaseTime', [secs]);
  await rpc('evm_mine');
  const [, p] = await read(feed, 'latestRoundData');
  await tx(admin, feed, 'setPrice', [price ?? p]);
};

// ------------------------------------------------------------------ keeper runner
function runKeeper(argv, { key, rpc = RPC, envExtra = {}, timeoutMs = 60_000 } = {}) {
  const child = spawn(process.execPath, [KEEPER, ...argv], {
    env: { PATH: process.env.PATH, ARC_RPC_URL: rpc, DEPLOYMENT_MANIFEST, PROTECTION_MANAGER: manager.address, KEEPER_PRIVATE_KEY: key ?? '', INTERVAL_MS: '1000', RECEIPT_TIMEOUT_MS: '20000', ...envExtra },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const lines = [];
  let buf = '';
  child.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const l = buf.slice(0, i); buf = buf.slice(i + 1);
      try { lines.push(JSON.parse(l)); } catch { lines.push({ raw: l }); }
    }
  });
  child.stderr.on('data', (d) => lines.push({ stderr: String(d) }));
  const done = new Promise((res) => {
    const t = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.on('exit', (code) => { clearTimeout(t); res(code); });
  });
  return { child, lines, done, find: (msg) => lines.filter((l) => l.msg === msg) };
}

// 1. dry-run above trigger
{
  const k = runKeeper(['--dry-run']);
  const code = await k.done;
  const r = k.find('round')[0];
  ok(code === 0 && r?.skips?.AboveTrigger === 1 && r.executable.length === 0, '1 dry-run above trigger reports AboveTrigger, sends nothing', r?.skips);
}

// 2. price drop -> HF 1.2, dry-run reports the quoted amount
await tx(admin, feed, 'setPrice', [60_000n * 10n ** 8n]);
{
  const k = runKeeper(['--dry-run']);
  await k.done;
  const would = k.find('dry-run: would execute')[0];
  ok(would?.amount === '200 USDC' && (await debt()) === 4_000n * USD, '2 dry-run below trigger quotes 200 USDC (maxPerExecution) and sends nothing', would);
}

// 3. --once executes, capped by maxPerExecution
{
  const k = runKeeper(['--once'], { key: KEYS[1] });
  const code = await k.done;
  const ex = k.find('executed')[0];
  ok(code === 0 && ex?.repaid === '200 USDC' && /^0x[0-9a-f]{64}$/.test(ex?.tx ?? '') && (await debt()) === 3_800n * USD,
    '3 --once executes 200 USDC with tx hash, debt 4,000 -> 3,800', { tx: ex?.tx, hfBefore: ex?.hfBefore, hfAfter: ex?.hfAfter });
  ok(ex?.hfAfter && Number(ex.hfAfter) < 1.6, '3b HF after stays below target because the cap binds', ex?.hfAfter);
}

// 4. --once again inside cooldown: nothing sent
{
  const nonce = await pub.getTransactionCount({ address: k1.address });
  const k = runKeeper(['--once'], { key: KEYS[1] });
  const code = await k.done;
  ok(code === 0 && k.find('round')[0]?.skips?.Cooldown === 1 && (await pub.getTransactionCount({ address: k1.address })) === nonce,
    '4 inside cooldown: skip Cooldown, no transaction', k.find('round')[0]?.skips);
}

// 5. two keepers race in the same block
{
  await warpFresh(61);
  await rpc('evm_setAutomine', [false]);
  await rpc('evm_setIntervalMining', [3]);
  const a = runKeeper(['--once'], { key: KEYS[1] });
  const b = runKeeper(['--once'], { key: KEYS[2] });
  await Promise.all([a.done, b.done]);
  await rpc('evm_setIntervalMining', [0]);
  await rpc('evm_setAutomine', [true]);
  const exec = [...a.find('executed'), ...b.find('executed')];
  const lostMsgs = ['execution failed', 'policy no longer executable at send time; nothing sent', 'another executor executed this policy first; this transaction reverted'];
  const lost = lostMsgs.flatMap((msg) => [...a.find(msg), ...b.find(msg)]);
  ok(exec.length === 1 && lost.length === 1 && (await debt()) === 3_600n * USD,
    '5 two keepers, one block: debt repaid once (3,800 -> 3,600), loser is refused by the contract', { winner: exec[0]?.tx, loser: lost[0]?.msg, reason: lost[0]?.reason ?? lost[0]?.revert ?? lost[0]?.error });
}

// 6. daily limit 500: 400 spent, so 100 is paid, then NothingToRepay. Price 55,000: HF 4,400 / 3,600 = 1.22
{
  await warpFresh(61, 55_000n * 10n ** 8n);
  const k = runKeeper(['--once'], { key: KEYS[1] });
  await k.done;
  ok(k.find('executed')[0]?.repaid === '100 USDC' && (await debt()) === 3_500n * USD, '6 daily limit: only the 100 USDC left today is paid', k.find('executed')[0]?.repaid);
  await warpFresh(61);
  const k2 = runKeeper(['--once'], { key: KEYS[1] });
  await k2.done;
  ok(k2.find('round')[0]?.skips?.NothingToRepay === 1 && (await debt()) === 3_500n * USD, '6b daily limit reached: NothingToRepay, nothing sent', k2.find('round')[0]?.skips);
}

// 7. loop through an RPC outage
{
  let failing = false;
  const proxy = createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    if (failing) { res.writeHead(503); res.end('down'); return; }
    try {
      const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
      res.writeHead(r.status, { 'content-type': 'application/json' });
      res.end(await r.text());
    } catch { res.writeHead(502); res.end(); }
  });
  await new Promise((r) => proxy.listen(PROXY_PORT, r));
  const k = runKeeper([], { key: KEYS[1], rpc: `http://127.0.0.1:${PROXY_PORT}`, timeoutMs: 120_000 });
  for (let i = 0; i < 100 && !k.find('round').length; i++) await sleep(200);
  failing = true;
  // Make the policy executable again while the keeper cannot see the chain: raise the daily limit
  // (alice's update) and move to a fresh day window is not needed: limit 2,000 leaves room today.
  await tx(alice, manager, 'updatePolicy', [1n, { ...params, dailyLimit: 2_000n * USD }]);
  await warpFresh(61);
  for (let i = 0; i < 150 && k.find('round failed').length < 2; i++) await sleep(200);
  const debtDuring = await debt();
  failing = false;
  for (let i = 0; i < 150 && !k.find('executed').length; i++) await sleep(200);
  await sleep(2500); // a few more rounds: must not execute again (cooldown)
  k.child.kill('SIGTERM');
  await k.done;
  proxy.close();
  ok(k.find('round failed').length >= 2 && debtDuring === 3_500n * USD, '7 RPC down: rounds fail and are logged, nothing is sent', { failed: k.find('round failed').length });
  ok(k.find('recovered').length >= 1 && k.find('executed').length === 1 && (await debt()) === 3_300n * USD,
    '7b RPC back: keeper recovers and executes exactly once (3,500 -> 3,300)', { executed: k.find('executed').map((e) => e.tx) });
  const lastRound = k.find('round').at(-1);
  ok(!!lastRound?.lastSuccessAt && lastRound.gasUsdc > 0 && lastRound.live?.[0]?.priceAgeSec !== undefined,
    '7c round log carries lastSuccessAt, gas balance, skip reasons and price age', { lastSuccessAt: lastRound?.lastSuccessAt, live: lastRound?.live });
}

// 8. restart: state comes from chain
{
  const nonce = await pub.getTransactionCount({ address: k1.address });
  const k = runKeeper(['--once'], { key: KEYS[1] });
  await k.done;
  ok(k.find('round')[0]?.skips?.Cooldown === 1 && (await pub.getTransactionCount({ address: k1.address })) === nonce,
    '8 restart inside cooldown: reads on-chain state, sends nothing', k.find('round')[0]?.skips);
}

// 9. a non-allowlisted address runs, but skips a policy that opted into keeperOnly
{
  await setKeeperTimelocked(admin, manager, k2.address, false);
  await tx(alice, manager, 'updatePolicy', [1n, { ...params, dailyLimit: 2_000n * USD, keeperOnly: true }]);
  await warpFresh(61, 50_000n * 10n ** 8n); // HF 4,000 / 3,300 = 1.21
  const nonce = await pub.getTransactionCount({ address: k2.address });
  const k = runKeeper(['--once'], { key: KEYS[2] });
  const code = await k.done;
  ok(code === 0 && k.lines.some((l) => /not an allowlisted keeper/.test(l.msg ?? '')) && k.find('skipped: policy is keeperOnly and this address is not allowlisted').length === 1
    && (await pub.getTransactionCount({ address: k2.address })) === nonce && (await debt()) === 3_300n * USD,
    '9 non-allowlisted keeper starts, skips the keeperOnly policy, sends nothing', code);
  await tx(alice, manager, 'updatePolicy', [1n, { ...params, dailyLimit: 2_000n * USD }]);
}

// 10. the node accepts a transaction but the answer is lost (504): the same signed bytes are re-sent,
//     never a second transaction
{
  let dropped = 0;
  const proxy = createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    const text = await r.text();
    if (!dropped && body.includes('eth_sendRawTransaction')) { dropped++; res.writeHead(504); res.end('gateway timeout'); return; }
    res.writeHead(r.status, { 'content-type': 'application/json' });
    res.end(text);
  });
  await new Promise((r) => proxy.listen(PROXY_PORT + 1, r));
  await warpFresh(61, 50_000n * 10n ** 8n); // HF 4,000 / 3,300 = 1.21
  const nonce = await pub.getTransactionCount({ address: k1.address });
  const k = runKeeper(['--once'], { key: KEYS[1], rpc: `http://127.0.0.1:${PROXY_PORT + 1}` });
  const code = await k.done;
  proxy.close();
  const retry = k.find('send retry with the same signed transaction')[0];
  const ex = k.find('executed')[0];
  ok(code === 0 && dropped === 1 && retry?.hash === ex?.tx && (await pub.getTransactionCount({ address: k1.address })) === nonce + 1,
    '10 lost send response: same hash re-sent, exactly one transaction (nonce +1)', { retried: retry?.hash, executed: ex?.tx });
}

// 11. permissionless with a tip: a non-allowlisted address executes an open policy and earns the capped tip.
//     Allocation left 100: budget 100, amount + 0.5% tip > 100 -> amount 99.5, tip 0.4975 (same split as the contract).
{
  await tx(alice, manager, 'updatePolicy', [1n, { ...params, dailyLimit: 2_000n * USD, tipBps: 50, tipMax: 1n * USD }]);
  await warpFresh(61, 50_000n * 10n ** 8n); // HF 4,000 / 3,100 = 1.29
  const before = await read(usdc, 'balanceOf', [k2.address]);
  const k = runKeeper(['--once'], { key: KEYS[2] });
  const code = await k.done;
  const ex = k.find('executed')[0];
  const earned = (await read(usdc, 'balanceOf', [k2.address])) - before;
  ok(code === 0 && ex?.repaid === '99.5 USDC' && ex?.tipEarned === '0.4975 USDC' && earned === 497_500n && (await debt()) === 3_000_500_000n,
    '11 non-allowlisted executor repays 99.5 USDC and earns a 0.4975 USDC tip from the allocation', { repaid: ex?.repaid, tip: ex?.tipEarned, earned });
}

// 12. Stork-priced market: the stored price is stale, the keeper fetches a signed update from the (local stand-in for
//     the) Stork REST API with its key, and executes with executeProtectionWithPrice in one transaction.
{
  await tx(admin, usdc, 'mint', [admin.address, 100_000n * USD]);
  await tx(admin, usdc, 'approve', [marketS.address, 100_000n * USD]);
  await tx(admin, marketS, 'supply', [100_000n * USD]);
  const ASSET_ID = keccak256(toHex('BTCUSD'));
  const signed = async (price, tsSec) => {
    const ts = BigInt(tsSec) * 1_000_000_000n;
    const root = keccak256(toHex('publishers')), alg = keccak256(toHex('median'));
    const h = keccak256(encodePacked(['address', 'bytes32', 'uint256', 'int256', 'bytes32', 'bytes32'], [storkSigner.address, ASSET_ID, ts, price, root, alg]));
    const sig = await storkSigner.signMessage({ message: { raw: h } });
    // shaped like Stork's REST AggregatedSignedPrice (stork_signed_price)
    return { timestamp: Number(ts), asset_id: 'BTCUSD', stork_signed_price: {
      public_key: storkSigner.address, encoded_asset_id: ASSET_ID, price: price.toString(),
      timestamped_signature: { signature: { r: sig.slice(0, 66), s: `0x${sig.slice(66, 130)}`, v: `0x${sig.slice(130, 132)}` }, timestamp: Number(ts), msg_hash: h },
      publisher_merkle_root: root, calculation_alg: { type: 'median', version: 'v1', checksum: alg } } };
  };
  const { encodeUpdate, toInput } = await import('../stork.mjs');
  const now0 = Number((await pub.getBlock()).timestamp);
  const first = encodeUpdate(toInput('BTCUSD', await signed(80_000n * 10n ** 18n, now0)));
  const h0 = await w(admin).writeContract({ address: feedS.address, abi: feedS.abi, functionName: 'updatePrice', args: [first], value: 1n });
  await pub.waitForTransactionReceipt({ hash: h0 });
  // bob: 0.1 BTC at 80,000, debt 4,000 -> HF 1.6, policy with a 1,000 cap
  await tx(admin, mbtc, 'mint', [bob.address, 10_000_000n]);
  await tx(bob, mbtc, 'approve', [marketS.address, 10_000_000n]);
  await tx(bob, marketS, 'depositCollateral', [10_000_000n]);
  await tx(bob, marketS, 'borrow', [4_000n * USD]);
  await tx(admin, usdc, 'mint', [bob.address, 2_000n * USD]);
  await tx(bob, usdc, 'approve', [vault.address, 2_000n * USD]);
  await tx(bob, vault, 'deposit', [usdc.address, 2_000n * USD]);
  const blk = await pub.getBlock();
  await tx(bob, manager, 'createPolicy', [{ ...params, adapter: adapterS.address, positionId: `0x${bob.address.slice(2).toLowerCase().padStart(64, '0')}`,
    maxPerExecution: 1_000n * USD, dailyLimit: 1_000n * USD, expiry: blk.timestamp + 86_400n * 30n }, 2_000n * USD]);
  const bobId = (await read(manager, 'nextPolicyId')) - 1n;
  await rpc('evm_increaseTime', [7200]); await rpc('evm_mine'); // stored Stork price now 2 h old
  const stale = await read(manager, 'quote', [bobId]);
  let auth = null;
  const now1 = Number((await pub.getBlock()).timestamp);
  const fresh = await signed(60_000n * 10n ** 18n, now1);
  const api = createServer((req, res) => {
    auth = req.headers.authorization ?? null;
    if (auth !== 'Basic test-key' || !req.url.startsWith('/v1/prices/latest?assets=BTCUSD')) { res.writeHead(401); res.end(); return; }
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ data: { BTCUSD: fresh } }));
  });
  await new Promise((r) => api.listen(PROXY_PORT + 2, r));
  const k = runKeeper(['--once'], { key: KEYS[1], envExtra: { STORK_API_KEY: 'test-key', STORK_REST_URL: `http://127.0.0.1:${PROXY_PORT + 2}`, STORK_ADAPTERS: `${adapterS.address}:BTCUSD` } });
  const code = await k.done;
  api.close();
  const ex = k.find('executed').find((e) => e.id === bobId.toString());
  const [, answer] = await read(feedS, 'latestRoundData');
  ok(stale.skip === 8 && auth === 'Basic test-key' && k.find('stork update makes the policy executable').length === 1 && ex?.repaid === '1000 USDC' && answer === 60_000n * 10n ** 18n && code === 0,
    '12 stale Stork price: keeper fetches a signed update (key in header), executes with executeProtectionWithPrice', { skipBefore: stale.skip, repaid: ex?.repaid, tx: ex?.tx });
  ok(!k.lines.some((l) => JSON.stringify(l).includes('test-key')), '12b the Stork key never appears in the keeper log');
}

// 13. alert hook: a webhook receives low-gas and rpc-errors alerts; the URL never appears in the log
{
  const hooks = [];
  const hookSrv = createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    try { hooks.push(JSON.parse(body)); } catch { /* ignore */ }
    res.writeHead(204); res.end();
  });
  await new Promise((r) => hookSrv.listen(PROXY_PORT + 3, r));
  const hookUrl = `http://127.0.0.1:${PROXY_PORT + 3}/hook?token=secret-hook-token`;
  let failing = false;
  const proxy = createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    if (failing) { res.writeHead(503); res.end('down'); return; }
    try {
      const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
      res.writeHead(r.status, { 'content-type': 'application/json' });
      res.end(await r.text());
    } catch { res.writeHead(502); res.end(); }
  });
  await new Promise((r) => proxy.listen(PROXY_PORT + 4, r));
  const k = runKeeper([], {
    key: KEYS[1], rpc: `http://127.0.0.1:${PROXY_PORT + 4}`, timeoutMs: 60_000,
    envExtra: { ALERT_WEBHOOK_URL: hookUrl, ALERT_MIN_INTERVAL_MS: '0', MIN_GAS_USDC: '1000000000', RPC_ERROR_ALERT_AFTER: '1' },
  });
  for (let i = 0; i < 100 && !k.find('round').length; i++) await sleep(200);
  for (let i = 0; i < 50 && !hooks.some((h) => h.type === 'low-gas'); i++) await sleep(200);
  failing = true;
  for (let i = 0; i < 100 && !hooks.some((h) => h.type === 'rpc-errors'); i++) await sleep(200);
  k.child.kill('SIGTERM');
  await k.done;
  proxy.close(); hookSrv.close();
  const low = hooks.find((h) => h.type === 'low-gas');
  const fail = hooks.find((h) => h.type === 'rpc-errors');
  ok(!!low && low.source === 'hedgora-keeper' && typeof low.gasUsdc === 'number' && low.minGasUsdc === 1000000000 && typeof low.text === 'string' && low.text.length > 0,
    '13 alert hook: low gas balance posts a low-gas alert (with Slack text field) to the webhook', { type: low?.type, gasUsdc: low?.gasUsdc, text: low?.text });
  ok(!!fail && fail.source === 'hedgora-keeper' && fail.consecutiveFailures >= 1,
    '13b alert hook: failing RPC posts an rpc-errors alert after RPC_ERROR_ALERT_AFTER failed rounds', { type: fail?.type, consecutiveFailures: fail?.consecutiveFailures });
  ok(!k.lines.some((l) => JSON.stringify(l).includes('secret-hook-token')), '13c the webhook URL and its token never appear in the keeper log');
}

// 14. WebSocket block subscription: refused socket falls back to polling and rounds continue
{
  const k = runKeeper([], { key: KEYS[1], envExtra: { ARC_WS_URL: 'ws://127.0.0.1:1' } });
  // anvil mines only when asked: mine a block every half second so polling sees new heights.
  for (let i = 0; i < 100 && k.find('round').length < 2; i++) {
    await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'anvil_mine', params: ['0x1'] }) });
    await sleep(500);
  }
  k.child.kill('SIGTERM');
  await k.done;
  ok(k.find('WebSocket connection failed; switching to polling').length === 1 && k.find('round').length >= 2 && k.find('WebSocket block subscription unavailable; falling back to 1-second polling').length === 1,
    '14 WebSocket refused: keeper switches to polling and keeps running rounds', { rounds: k.find('round').length });
}

// 15. the deprecated v1 ProtectionManager is refused at startup, before any RPC call or key use
{
  const k = runKeeper(['--dry-run'], { envExtra: { PROTECTION_MANAGER: '0x9E9E5594e93EB5DF6B1055aD0dca43180Bd1dCe8' } });
  const code = await k.done;
  ok(code === 2 && k.lines.some((l) => l.level === 'error' && String(l.msg).startsWith('Refusing to run: PROTECTION_MANAGER is the deprecated v1')) && k.find('keeper started').length === 0,
    '15 keeper refuses the deprecated v1 manager at startup', { code });
}

// 16. rounds are throttled: a burst of blocks gives a few rounds, each on the newest block, never a queue
{
  const k = runKeeper([], { key: KEYS[1], envExtra: { ARC_WS_URL: 'ws://127.0.0.1:1', ROUND_MIN_INTERVAL_MS: '1500' } });
  const mined = [];
  const start = Date.now();
  // 40 blocks in about 4 seconds: far more than one round every 1.5 s
  while (Date.now() - start < 4000) {
    await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'anvil_mine', params: ['0x1'] }) });
    mined.push(Date.now());
    await sleep(100);
  }
  await sleep(2500); // let the last scheduled round run
  k.child.kill('SIGTERM');
  await k.done;
  const rounds = k.find('round');
  const blocks = rounds.map((r) => Number(r.block));
  const increasing = blocks.every((b, i) => i === 0 || b > blocks[i - 1]);
  // the last round must read a block that the keeper has seen: never a block older than the newest completed one
  ok(rounds.length >= 2 && rounds.length <= 5 && increasing,
    '16 round throttle: a burst of blocks gives a few rounds, block numbers increase, nothing queues', { rounds: rounds.length, blocksMined: mined.length, blocks });
}

// 17. FIX 6: the owner edits the policy while the keeper is executing. The keeper quoted version 1 at the latest block;
//     the owner's update is already pending, so the keeper's pre-send check (gas estimation on the pending state)
//     reverts VersionChanged: the keeper sends nothing and never repays on terms it did not quote. The next round
//     reads version 2 and executes under the new limit. (The on-chain revert itself is tested in
//     contracts/test/ExpectedVersion.t.sol.)
{
  await tx(admin, feed, 'setPrice', [80_000n * 10n ** 8n]);
  await tx(admin, mbtc, 'mint', [carol.address, 10_000_000n]);
  await tx(carol, mbtc, 'approve', [market.address, 10_000_000n]);
  await tx(carol, market, 'depositCollateral', [10_000_000n]);
  await tx(carol, market, 'borrow', [4_000n * USD]);
  await tx(admin, usdc, 'mint', [carol.address, 1_000n * USD]);
  await tx(carol, usdc, 'approve', [vault.address, 1_000n * USD]);
  await tx(carol, vault, 'deposit', [usdc.address, 1_000n * USD]);
  const now = (await pub.getBlock()).timestamp;
  const cp = { ...params, positionId: `0x${carol.address.slice(2).toLowerCase().padStart(64, '0')}`, cooldown: 60, expiry: now + 86_400n * 30n };
  await tx(carol, manager, 'createPolicy', [cp, 1_000n * USD]);
  const pid = (await read(manager, 'nextPolicyId')) - 1n;
  await tx(admin, feed, 'setPrice', [60_000n * 10n ** 8n]); // HF 1.2: executable
  const debtOf = () => read(market, 'debtOf', [carol.address]);
  const before = await debtOf();
  const keeperNonce = await pub.getTransactionCount({ address: k1.address });

  await rpc('evm_setAutomine', [false]);
  const { request } = await pub.simulateContract({ account: carol, address: manager.address, abi: manager.abi, functionName: 'updatePolicy', args: [pid, { ...cp, maxPerExecution: 150n * USD }] });
  const upd = await w(carol).writeContract(request); // pending, not mined yet
  const k = runKeeper(['--once'], { key: KEYS[1] });
  await k.done;
  await rpc('anvil_mine', ['0x1']);
  await rpc('evm_setAutomine', [true]);
  const updRcpt = await pub.getTransactionReceipt({ hash: upd });
  const quoted = k.find('round')[0]?.executable?.includes(pid.toString());
  const refused = k.find('policy no longer executable at send time; nothing sent').find((l) => l.id === pid.toString());
  const started = k.find('keeper started')[0];
  ok(started?.executeInterface?.startsWith('v3') && quoted && refused?.reason === 'VersionChanged' && updRcpt.status === 'success'
    && (await pub.getTransactionCount({ address: k1.address })) === keeperNonce && (await read(manager, 'policy', [pid])).version === 2 && (await debtOf()) === before,
  '17 owner edit pending while the keeper executes: VersionChanged, nothing sent, nothing repaid', { interface: started?.executeInterface, quotedV1: quoted, reason: refused?.reason });

  const k2 = runKeeper(['--once'], { key: KEYS[1] });
  await k2.done;
  const ex = k2.find('executed').find((l) => l.id === pid.toString());
  ok(ex?.repaid === '150 USDC' && (await debtOf()) === before - 150n * USD, '17b next round reads version 2 and repays under the new 150 USDC limit', { repaid: ex?.repaid });
}

// 18. Several keeper instances share one key. A proxy plays the other instance: just before this keeper's first
//     eth_sendRawTransaction reaches the node, it sends a transaction from the same key with the same nonce.
{
  await warpFresh(61, 60_000n * 10n ** 8n); // carol's cooldown (60 s, the minimum) has passed; price as in 17
  const pid = (await read(manager, 'nextPolicyId')) - 1n; // carol's policy from 17: cooldown 60, 150 per repayment
  const events = async (from) => (await pub.getContractEvents({ address: manager.address, abi: manager.abi, eventName: 'ProtectionExecuted', args: { id: pid }, fromBlock: from + 1n })).length;
  const withOtherInstance = async (port, other, run) => {
    let sends = 0;
    const proxy = createServer(async (req, res) => {
      let body = '';
      for await (const c of req) body += c;
      if (body.includes('eth_sendRawTransaction') && ++sends === 1) await other();
      const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
      res.writeHead(r.status, { 'content-type': 'application/json' });
      res.end(await r.text());
    });
    await new Promise((r) => proxy.listen(port, r));
    try { return { ...(await run(`http://127.0.0.1:${port}`)), sends: () => sends }; } finally { proxy.close(); }
  };
  const nonceNow = () => pub.getTransactionCount({ address: k1.address, blockTag: 'pending' });

  // 18a: the other instance executes the same policy first. This keeper gets "nonce too low", sees the other
  //      execution and sends nothing more, although quote() still allows a repayment.
  {
    const from = await pub.getBlockNumber({ cacheTime: 0 });
    const n0 = await pub.getTransactionCount({ address: k1.address });
    let otherTx = null;
    const r = await withOtherInstance(PROXY_PORT + 5, async () => {
      const p = await read(manager, 'policy', [pid]);
      otherTx = await w(k1).writeContract({ address: manager.address, abi: manager.abi, functionName: 'executeProtection', args: [pid, p.version], nonce: await nonceNow(), gas: 1_000_000n });
      await pub.waitForTransactionReceipt({ hash: otherTx });
    }, async (url) => { const k = runKeeper(['--once'], { key: KEYS[1], rpc: url }); return { k, code: await k.done }; });
    const skipped = r.k.find('policy no longer executable at send time; nothing sent').find((l) => l.id === pid.toString());
    ok(r.code === 0 && r.k.find('nonce conflict: another sender with this key used the nonce').length === 1 && skipped?.reason === 'ExecutedByAnother' && skipped?.otherTx === otherTx
      && skipped?.level === 'warn' && r.sends() === 1 && (await events(from)) === 1 && (await pub.getTransactionCount({ address: k1.address })) === n0 + 1
      && !r.k.find('execution failed').length,
    '18a same key, other instance executed first: nonce conflict logged as warn, no re-send, one repayment', { code: r.code, reason: skipped?.reason, level: skipped?.level, sameTx: skipped?.otherTx === otherTx, sends: r.sends(), conflicts: r.k.find('nonce conflict: another sender with this key used the nonce').length, events: await events(from), nonce: (await pub.getTransactionCount({ address: k1.address })) - n0, failed: r.k.find('execution failed').length, warnErr: r.k.lines.filter((l) => l.level !== 'info').map((l) => l.msg) });
  }

  await warpFresh(61, 60_000n * 10n ** 8n); // the 60 s cooldown from the previous step has passed
  // 18b: the other instance used the nonce for something else. The policy is still executable and nobody executed
  //      it, so this keeper simulates again, takes a fresh nonce and executes exactly once.
  {
    const from = await pub.getBlockNumber({ cacheTime: 0 });
    const n0 = await pub.getTransactionCount({ address: k1.address });
    const r = await withOtherInstance(PROXY_PORT + 6, async () => {
      const h = await w(k1).sendTransaction({ to: k1.address, value: 0n, nonce: await nonceNow() });
      await pub.waitForTransactionReceipt({ hash: h });
    }, async (url) => { const k = runKeeper(['--once'], { key: KEYS[1], rpc: url }); return { k, code: await k.done }; });
    ok(r.code === 0 && r.k.find('nonce conflict: another sender with this key used the nonce').length === 1
      && r.k.find('policy still executable after a nonce conflict; simulating again with a fresh nonce').length === 1
      && r.k.find('executed').filter((l) => l.id === pid.toString()).length === 1 && r.sends() === 2 && (await events(from)) === 1
      && (await pub.getTransactionCount({ address: k1.address })) === n0 + 2,
    '18b same key, nonce taken by an unrelated transaction: one re-send with a fresh nonce, one repayment', { code: r.code, sends: r.sends(), events: await events(from), nonce: (await pub.getTransactionCount({ address: k1.address })) - n0, msgs: r.k.lines.filter((l) => l.level !== 'info' || /executed|sent/.test(l.msg ?? '')).map((l) => `${l.level}:${l.msg}${l.error ? ` ${l.error}` : ''}`) });
  }

  await warpFresh(61, 60_000n * 10n ** 8n); // the 60 s cooldown from the previous step has passed
  // 18c: two real keeper processes with the same key and the same policy, one block every 3 s.
  {
    await tx(admin, feed, 'setPrice', [55_000n * 10n ** 8n]); // carol HF about 1.24; 50 left of today's 500 limit
    const from = await pub.getBlockNumber({ cacheTime: 0 });
    await rpc('evm_setAutomine', [false]);
    await rpc('evm_setIntervalMining', [3]);
    const a = runKeeper(['--once'], { key: KEYS[1] });
    const b = runKeeper(['--once'], { key: KEYS[1] });
    const codes = await Promise.all([a.done, b.done]);
    await rpc('evm_setIntervalMining', [0]);
    await rpc('evm_setAutomine', [true]);
    const sent = [...a.find('execution sent'), ...b.find('execution sent')];
    const lines = [...a.lines, ...b.lines];
    ok(codes.every((c) => c === 0) && (await events(from)) === 1 && a.find('execution sent').length <= 1 && b.find('execution sent').length <= 1
      && !lines.some((l) => l.msg === 'execution failed' || l.level === 'error'),
    '18c two keeper processes, same key, same policy: one repayment, at most one send each, no error, both exit 0',
    { codes, sent: sent.map((l) => l.tx), receipt: sent[0] ? await pub.getTransactionReceipt({ hash: sent[0].tx }).then((r) => ({ status: r.status, gasUsed: r.gasUsed, block: r.blockNumber })) : null,
      gasLimit: sent[0] ? (await pub.getTransaction({ hash: sent[0].tx })).gas : null,
      outcomes: lines.filter((l) => l.level !== 'info' || /executed|nothing sent|nonce conflict|another executor/.test(l.msg ?? '')).map((l) => `${l.level}:${l.msg}${l.reason ? ` (${l.reason})` : ''}${l.error ? ` ${l.error}` : ''}`) });
  }
}

// 19. KEEPER_RPC_URLS with one dead URL first and one live URL: reads fall back to the live URL, and each signed
//     transaction that fails on the dead URL is re-sent, same bytes, through the live one. ARC_RPC_URL is dead too, so
//     everything goes through the list.
{
  await warpFresh(86_400, 55_000n * 10n ** 8n); // a new UTC day: carol's daily limit is back; HF about 1.24
  const pid = (await read(manager, 'nextPolicyId')) - 1n;
  const from = await pub.getBlockNumber({ cacheTime: 0 });
  const n0 = await pub.getTransactionCount({ address: k1.address });
  const dead = 'http://127.0.0.1:1';
  const k = runKeeper(['--once'], { key: KEYS[1], rpc: dead, envExtra: { KEEPER_RPC_URLS: `${dead},${RPC}`, ARC_WS_URL: 'ws://127.0.0.1:1' } });
  const code = await k.done;
  const executed = k.find('executed');
  const failover = k.find('send retry through the next RPC URL with the same signed transaction');
  const started = k.find('keeper started')[0];
  const carol = (await pub.getContractEvents({ address: manager.address, abi: manager.abi, eventName: 'ProtectionExecuted', args: { id: pid }, fromBlock: from + 1n })).length;
  ok(code === 0 && executed.length >= 1 && carol === 1 && failover.length === executed.length
    && failover.every((f) => executed.some((e) => e.tx === f.hash)) && (await pub.getTransactionCount({ address: k1.address })) === n0 + executed.length
    && JSON.stringify(started?.rpcUrls) === JSON.stringify(['127.0.0.1:1', `127.0.0.1:${PORT}`]) && started?.rpc === undefined,
  '19 KEEPER_RPC_URLS dead + live: reads fall back, each tx re-sent once through the live URL with the same hash, one nonce per execution',
  { code, executed: executed.map((e) => e.tx), failover: failover.map((f) => f.hash), carol, rpcUrls: started?.rpcUrls });
}

console.log(failures ? `\n${failures} check(s) failed` : '\nall keeper checks passed');
anvil.kill();
process.exit(failures ? 1 : 0);
