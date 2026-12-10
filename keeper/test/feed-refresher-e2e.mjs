#!/usr/bin/env node
/**
 * Feed refresher on a local anvil chain (no testnet funds, no secrets), started the way the hosted service starts it:
 * `node start.mjs` with HEDGORA_ROLE=feed-refresher. A local HTTP server stands in for Coinbase, and a JSON-RPC proxy
 * can refuse the first eth_sendRawTransaction the way Arc's public RPC sometimes does.
 *   1. one pass: both feeds move to the live price (USD, and EUR = BTC-USD / EUR-USD), one transaction each
 *   2. FEED_REFRESHER_PAUSED=true: due, logged as paused, nothing sent
 *   3. feed owner cannot pay one transaction: error logged, nothing sent, no crash; under 1 USDC: warn, sent
 *   4. RPC refuses the first send: the same signed bytes are sent once more; exactly one transaction per feed
 *   5. loop: a reading 40 % away from the last accepted one is not used; the loop keeps running
 *   6. a key that does not own the feeds: refuses to start
 *   7. HEDGORA_ROLE unset: start.mjs runs the keeper, not the refresher; an unknown role stops at start
 *
 * Usage: node test/feed-refresher-e2e.mjs   (needs anvil, and contracts/out from `forge build`)
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicClient, createWalletClient, defineChain, http, parseAbi } from 'viem';
import { mnemonicToAccount, privateKeyToAccount } from 'viem/accounts';

const here = dirname(fileURLToPath(import.meta.url));
const START = join(here, '..', 'start.mjs');
const OUT = join(here, '..', '..', 'contracts', 'out');
const PORT = 18655, PRICE_PORT = 18656, PROXY_PORT = 18657;
const RPC = `http://127.0.0.1:${PORT}`;
const KEYS = [0, 7].map((i) => `0x${Buffer.from(mnemonicToAccount('test test test test test test test test test test test junk', { addressIndex: i }).getHdKey().privateKey).toString('hex')}`);
const [owner, stranger] = KEYS.map((k) => privateKeyToAccount(k));

let failures = 0;
const ok = (cond, name, extra) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  refresher ${name}${extra !== undefined ? `  ${JSON.stringify(extra, (_, v) => (typeof v === 'bigint' ? v.toString() : v))}` : ''}`);
  if (!cond) failures++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------ chain, price source, proxy
const anvilBin = existsSync(join(homedir(), '.foundry/bin/anvil')) ? join(homedir(), '.foundry/bin/anvil') : 'anvil';
const anvil = spawn(anvilBin, ['--chain-id', '5042002', '--port', String(PORT), '--silent'], { stdio: 'ignore' });
process.on('exit', () => anvil.kill());
const chain = defineChain({ id: 5042002, name: 'anvil-arc', nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const pub = createPublicClient({ chain, transport: http(RPC) });
for (let i = 0; i < 50; i++) { try { await pub.getChainId(); break; } catch { await sleep(200); } }
const wal = createWalletClient({ account: owner, chain, transport: http(RPC) });
const rpc = (method, params = []) => pub.request({ method, params });

let prices = { 'BTC-USD': '50000.00', 'EUR-USD': '1.25' };
const priceServer = createServer((req, res) => {
  const pair = (req.url.match(/prices\/([A-Z]+-[A-Z]+)\/spot/) ?? [])[1];
  if (!prices[pair]) { res.writeHead(404).end(); return; }
  const [base, currency] = pair.split('-');
  res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data: { base, currency, amount: prices[pair] } }));
}).listen(PRICE_PORT);

let refuseSends = 0; // how many eth_sendRawTransaction calls the proxy refuses before forwarding
const proxy = createServer(async (req, res) => {
  let body = '';
  for await (const c of req) body += c;
  const msg = JSON.parse(body);
  if (msg.method === 'eth_sendRawTransaction' && refuseSends > 0) {
    refuseSends--;
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'The method "eth_sendRawTransaction" does not exist / is not available.' } }));
    return;
  }
  const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
  res.writeHead(r.status, { 'content-type': 'application/json' }).end(await r.text());
}).listen(PROXY_PORT);

// ------------------------------------------------------------------ two mock feeds owned by `owner`
const art = JSON.parse(readFileSync(join(OUT, 'MockPriceFeed.sol', 'MockPriceFeed.json'), 'utf8'));
const feedAbi = parseAbi(['function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)', 'function setPrice(int256)']);
async function deployFeed(initial) {
  const hash = await wal.deployContract({ abi: art.abi, bytecode: art.bytecode.object, args: [8, initial] });
  return (await pub.waitForTransactionReceipt({ hash })).contractAddress;
}
const USD = await deployFeed(40_000n * 10n ** 8n);
const EUR = await deployFeed(36_000n * 10n ** 8n);
const priceOf = async (f) => (await pub.readContract({ address: f, abi: feedAbi, functionName: 'latestRoundData' }))[1];
const nonce = () => pub.getTransactionCount({ address: owner.address });

// ------------------------------------------------------------------ run helpers
const baseEnv = { PATH: process.env.PATH, HEDGORA_ROLE: 'feed-refresher', FEED_OWNER_PRIVATE_KEY: KEYS[0], ARC_RPC_URL: RPC, FEED_USD: USD, FEED_EUR: EUR, PRICE_SOURCE_BASE_URL: `http://127.0.0.1:${PRICE_PORT}`, FEED_REFRESHER_PAUSE_FILE: join(here, '.no-such-pause-file') };
function run(args, extraEnv = {}, { killAfterMs } = {}) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [START, ...args], { env: { ...baseEnv, ...extraEnv }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    const timer = killAfterMs ? setTimeout(() => p.kill('SIGTERM'), killAfterMs) : null;
    p.on('exit', (code) => { if (timer) clearTimeout(timer); resolve({ code, out, lines: out.split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l)) }); });
  });
}
const msgs = (r, m) => r.lines.filter((l) => l.msg === m);

// 1. one pass
{
  const n0 = await nonce();
  const r = await run(['once']);
  const started = msgs(r, 'feed refresher started')[0];
  ok(r.code === 0 && !!started, '1: starts through start.mjs with HEDGORA_ROLE=feed-refresher', { code: r.code });
  ok(started?.feedOwner === owner.address && started?.feeds?.length === 2 && started?.minMove === '0.1 % (FEED_DEVIATION_BPS=10)' && started?.maxAge === '10 min' && /coinbase/.test(started?.priceSource ?? ''), '1: start line names the feed owner, both feeds, the source, 0.1 % and 10 min', started);
  ok(!r.out.includes(KEYS[0].slice(2)), '1: the key never appears in the output');
  ok(await priceOf(USD) === 50_000n * 10n ** 8n, '1: USD feed at the live BTC-USD', await priceOf(USD));
  ok(await priceOf(EUR) === 40_000n * 10n ** 8n, '1: EUR feed at BTC-USD / EUR-USD', await priceOf(EUR));
  const ups = msgs(r, 'feed updated');
  ok(ups.length === 2 && ups.every((u) => u.status === 'success' && u.why === 'move'), '1: two updates, status success', ups.map((u) => u.tx));
  ok(await nonce() === n0 + 2, '1: exactly two transactions');
  const check = msgs(r, 'price check')[0];
  ok(check?.feeds?.length === 2 && check.feeds.every((x) => x.action === 'send' && x.live && x.feedPrice), '1: one "price check" line per pass, with both feeds', check);
}

// 2. paused by the environment
{
  prices = { 'BTC-USD': '51000.00', 'EUR-USD': '1.25' };
  const n0 = await nonce();
  const r = await run(['once'], { FEED_REFRESHER_PAUSED: 'true' });
  ok(msgs(r, 'feed refresher started')[0]?.paused === true && msgs(r, 'feed refresher started')[0]?.pausedBy === 'FEED_REFRESHER_PAUSED', '2: start line says paused by FEED_REFRESHER_PAUSED');
  ok(msgs(r, 'due but paused; nothing sent').length === 2, '2: both feeds due and logged as paused');
  ok(await nonce() === n0 && await priceOf(USD) === 50_000n * 10n ** 8n, '2: nothing sent');
}

// 3. gas: cannot pay → error, nothing sent; under 1 USDC → warn, sent
{
  await rpc('anvil_setBalance', [owner.address, '0x3e8']); // 1000 wei
  const n0 = await nonce();
  const r = await run(['once']);
  ok(r.code === 0 && msgs(r, 'feed owner cannot pay for one transaction; nothing sent').length === 2, '3: no gas: error logged for each feed, process ends normally', { code: r.code });
  ok(await nonce() === n0, '3: no gas: nothing sent');
  await rpc('anvil_setBalance', [owner.address, `0x${(5n * 10n ** 17n).toString(16)}`]); // 0.5 USDC
  const r2 = await run(['once']);
  ok(msgs(r2, 'feed owner low on gas').length >= 1, '3: under 1 USDC: "feed owner low on gas" warning');
  ok(msgs(r2, 'feed updated').filter((u) => u.status === 'success').length === 2 && await priceOf(USD) === 51_000n * 10n ** 8n, '3: under 1 USDC: still sent');
  await rpc('anvil_setBalance', [owner.address, `0x${(100n * 10n ** 18n).toString(16)}`]);
}

// 4. RPC refuses the first send of each transaction: same bytes once more, one transaction per feed
{
  prices = { 'BTC-USD': '52000.00', 'EUR-USD': '1.25' };
  refuseSends = 1;
  const n0 = await nonce();
  const r = await run(['once'], { ARC_RPC_URL: `http://127.0.0.1:${PROXY_PORT}` });
  const retries = msgs(r, 'send failed; sending the same signed transaction once more');
  const ups = msgs(r, 'feed updated');
  ok(retries.length === 1, '4: the refused send is retried once with the same signed transaction', retries.map((x) => x.error));
  ok(ups.length === 2 && ups.every((u) => u.status === 'success') && ups.some((u) => u.tx === retries[0]?.tx), '4: the retried hash is the one that landed');
  ok(await nonce() === n0 + 2, '4: exactly one transaction per feed');
  // refused twice: only one retry, then the feed waits for the next pass; the other feed is still updated
  prices = { 'BTC-USD': '52000.00', 'EUR-USD': '1.24' };
  refuseSends = 2;
  const n1 = await nonce();
  const r2 = await run(['once'], { ARC_RPC_URL: `http://127.0.0.1:${PROXY_PORT}` });
  ok(r2.code === 0 && msgs(r2, 'feed update failed').length === 1 && msgs(r2, 'feed updated').length === 0 && await nonce() === n1, '4: refused twice: logged, nothing sent, no crash (only the EUR feed was due)');
  const r3 = await run(['once'], { ARC_RPC_URL: `http://127.0.0.1:${PROXY_PORT}` });
  ok(msgs(r3, 'feed updated').length === 1 && await nonce() === n1 + 1, '4: the next pass sends it');
}

// 5. loop: an abnormal reading is not used, the loop keeps running
{
  prices = { 'BTC-USD': '52100.00', 'EUR-USD': '1.25' };
  const switchPrice = setTimeout(() => { prices = { 'BTC-USD': '73000.00', 'EUR-USD': '1.25' }; }, 2500);
  const n0 = await nonce();
  const r = await run([], { FEED_INTERVAL_MS: '500' }, { killAfterMs: 5500 });
  clearTimeout(switchPrice);
  const ab = msgs(r, 'price reading looks abnormal; nothing sent');
  ok(ab.length >= 2, '5: a reading 40 % away from the last accepted one is refused, pass after pass', ab.length);
  ok(await priceOf(USD) === 52_100n * 10n ** 8n, '5: the feed keeps the last accepted price', await priceOf(USD));
  ok(msgs(r, 'feed refresher stopping').length === 1, '5: the loop was still running when stopped');
  ok(await nonce() === n0 + 2, '5: only the two normal updates were sent');
}

// 6. a key that does not own the feeds
{
  const r = await run(['once'], { FEED_OWNER_PRIVATE_KEY: KEYS[1] });
  ok(r.code === 2 && msgs(r, 'this key does not own the feed; refusing to run').length === 1, '6: refuses a key that does not own the feeds', { code: r.code, stranger: stranger.address });
}

// 7. role switch
{
  const r = await run(['--once'], { HEDGORA_ROLE: '', FEED_OWNER_PRIVATE_KEY: '' });
  ok(!msgs(r, 'feed refresher started').length && /PROTECTION_MANAGER|keeper/i.test(r.out), '7: HEDGORA_ROLE empty runs the keeper', r.out.split('\n')[0].slice(0, 160));
  const bad = await run(['once'], { HEDGORA_ROLE: 'refresher' });
  ok(bad.code === 2 && /HEDGORA_ROLE must be one of/.test(bad.out), '7: an unknown role stops at start');
}

priceServer.close(); proxy.close();
console.log(failures ? `${failures} feed refresher check(s) failed` : 'all feed refresher checks passed');
process.exit(failures ? 1 : 0);
