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

// 8. MOCK_PRICE_SOURCE=pyth-pro: signed prices relayed through PythProFeedRelay, which owns the feeds.
//    A local server stands in for the Pyth Pro API and FakePythLazer for the verifier (it reads the envelope,
//    not the signature; the real signature check is contracts/test/fork/ArcPythProFork.t.sol).
{
  const TOKEN = 'e2e-pyth-token-not-real';
  const artOf = (file, name) => JSON.parse(readFileSync(join(OUT, file, `${name}.json`), 'utf8'));
  const deploy = async (a, args = []) => (await pub.waitForTransactionReceipt({ hash: await wal.deployContract({ abi: a.abi, bytecode: a.bytecode.object, args }) })).contractAddress;
  const fake = await deploy(artOf('PythProFeedRelay.t.sol', 'FakePythLazer'));
  const relayArt = artOf('PythProFeedRelay.sol', 'PythProFeedRelay');
  const USD2 = await deployFeed(40_000n * 10n ** 8n);
  const EUR2 = await deployFeed(36_000n * 10n ** 8n);
  const RUSD = await deploy(relayArt, [fake, USD2, 1, 0, 120n, 0n, owner.address]);
  const REUR = await deploy(relayArt, [fake, EUR2, 1, 327, 120n, 3n * 86_400n, owner.address]);
  const ownAbi = parseAbi(['function transferOwnership(address)', 'function owner() view returns (address)', 'function queueReleaseFeed(address) returns (bytes32)', 'function executeReleaseFeed(address)']);
  for (const [f, r] of [[USD2, RUSD], [EUR2, REUR]]) await pub.waitForTransactionReceipt({ hash: await wal.writeContract({ address: f, abi: ownAbi, functionName: 'transferOwnership', args: [r] }) });

  let pyth = { btc: 5_100_000_000_000n, fx: 125_000n, fxAgeSec: 0, comboFails: false }; // 51,000 USD; EUR/USD 1.25000
  const feedBytes = (id, price, expo, updatedUs) => {
    const b = Buffer.alloc(4 + 1 + 9 + 3 + 10);
    let o = b.writeUInt32BE(id, 0); o = b.writeUInt8(3, o);
    o = b.writeUInt8(0, o); o = b.writeBigInt64BE(price, o);
    o = b.writeUInt8(4, o); o = b.writeInt16BE(expo, o);
    o = b.writeUInt8(12, o); o = b.writeUInt8(1, o); b.writeBigUInt64BE(updatedUs, o);
    return b;
  };
  const seenAuth = [];
  let served = 0;
  let limited = false; // answer 429, as Pyth Pro does over its request limit
  const pythServer = createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    seenAuth.push(req.headers.authorization);
    if (req.headers.authorization !== `Bearer ${TOKEN}`) { res.writeHead(403).end('Not entitled'); return; }
    if (limited) { res.writeHead(429).end('/v1/latest_price is rate limited'); return; }
    const ids = JSON.parse(body).priceFeedIds;
    if (ids.length > 1 && pyth.comboFails) { res.writeHead(500).end(); return; }
    // every update 1 ms newer than the last, so two runs inside one block second are not skipped by the relay
    const nowUs = BigInt((await pub.getBlock()).timestamp) * 1_000_000n + BigInt(++served) * 1000n;
    const feeds = [feedBytes(1, pyth.btc, -8, nowUs)];
    if (ids.includes(327)) feeds.push(feedBytes(327, pyth.fx, -5, nowUs - BigInt(pyth.fxAgeSec) * 1_000_000n));
    const head = Buffer.alloc(14);
    head.writeUInt32BE(0x93c7d375, 0); head.writeBigUInt64BE(nowUs, 4); head.writeUInt8(3, 12); head.writeUInt8(feeds.length, 13);
    const payload = Buffer.concat([head, ...feeds]);
    const len = Buffer.alloc(2); len.writeUInt16BE(payload.length);
    const update = Buffer.concat([Buffer.from('2a22999a', 'hex'), Buffer.alloc(65), len, payload]);
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ evm: { encoding: 'hex', data: update.toString('hex') } }));
  }).listen(PRICE_PORT + 10);
  const pyEnv = { MOCK_PRICE_SOURCE: 'pyth-pro', PYTH_PRO_TOKEN: TOKEN, PYTH_PRO_BASE_URL: `http://127.0.0.1:${PRICE_PORT + 10}`, FEED_USD: USD2, FEED_EUR: EUR2, PYTH_RELAY_USD: RUSD, PYTH_RELAY_EUR: REUR };

  // the watched Coinbase price stands a little beside the Pyth Pro one, as in real life
  prices = { 'BTC-USD': '51010.00', 'EUR-USD': '1.25' };
  const n0 = await nonce();
  const r = await run(['once'], pyEnv);
  const started = msgs(r, 'feed refresher started')[0];
  ok(r.code === 0 && /pyth-pro/.test(started?.priceSource ?? '') && started?.feeds?.every((f) => f.relay), '8: starts with pyth-pro and names both relays', started);
  ok(await priceOf(USD2) === 5_100_000_000_000n && await priceOf(EUR2) === 4_080_000_000_000n, '8: USD feed = BTC/USD, EUR feed = BTC/USD / EUR/USD (40,800)', [await priceOf(USD2), await priceOf(EUR2)]);
  ok(msgs(r, 'feed updated').length === 2 && await nonce() === n0 + 2, '8: one relay transaction per feed');
  ok(!r.out.includes(TOKEN) && !r.out.includes(KEYS[0].slice(2)), '8: neither the Pyth token nor the key appears in the output');
  ok(seenAuth.every((a) => a === `Bearer ${TOKEN}`), '8: the token is sent as a Bearer header');

  // FX market closed for 4 days: the USD feed moves, the EUR feed waits, nothing is sent for it
  pyth = { ...pyth, btc: 5_200_000_000_000n, fxAgeSec: 4 * 86_400 };
  prices = { 'BTC-USD': '52010.00', 'EUR-USD': '1.25' };
  const n1 = await nonce();
  const r2 = await run(['once'], pyEnv);
  ok(msgs(r2, 'EUR/USD quote missing or too old (FX market closed); nothing sent').length === 1 && await priceOf(USD2) === 5_200_000_000_000n && await priceOf(EUR2) === 4_080_000_000_000n && await nonce() === n1 + 1, '8: EUR/USD older than maxQuoteAge: USD updated, EUR waits');

  // combined request fails: BTC/USD alone still moves the USD feed
  pyth = { ...pyth, btc: 5_300_000_000_000n, fxAgeSec: 0, comboFails: true };
  prices = { 'BTC-USD': '53010.00', 'EUR-USD': '1.25' };
  const r3 = await run(['once'], pyEnv);
  ok(await priceOf(USD2) === 5_300_000_000_000n && msgs(r3, 'EUR/USD quote missing or too old (FX market closed); nothing sent').length === 1, '8: combined request fails: BTC/USD alone, EUR waits');
  pyth = { ...pyth, comboFails: false };

  // the loop: the free price is watched, Pyth Pro is asked only for a due feed
  const asks = () => seenAuth.length;
  pyth = { ...pyth, btc: 5_300_000_000_000n };
  await run(['once'], pyEnv); // brings the EUR feed, which waited above, to the same price
  const quietEnv = { ...pyEnv, FEED_INTERVAL_MS: '300', FEED_DEVIATION_BPS: '50' };
  let a0 = asks(), n2 = await nonce();
  const idle = await run([], quietEnv, { killAfterMs: 4000 });
  ok(msgs(idle, 'price check').length >= 4 && asks() === a0 && await nonce() === n2, '8: nothing due: many passes, no Pyth Pro request, nothing sent', { passes: msgs(idle, 'price check').length });

  // Coinbase is past the threshold, Pyth Pro is not: one request, then the feeds are held
  prices = { 'BTC-USD': '53280.00', 'EUR-USD': '1.25' };
  a0 = asks();
  const edge = await run([], quietEnv, { killAfterMs: 4000 });
  ok(msgs(edge, 'price check').length >= 4 && asks() === a0 + 1 && await nonce() === n2, '8: the two sources disagree about the threshold: asked once, not every pass', { passes: msgs(edge, 'price check').length, asked: asks() - a0 });

  // rate limited: one request per try, and the wait between tries doubles; it recovers by itself
  prices = { 'BTC-USD': '54010.00', 'EUR-USD': '1.25' };
  pyth = { ...pyth, btc: 5_400_000_000_000n };
  limited = true;
  a0 = asks();
  const reopen = setTimeout(() => { limited = false; }, 6500);
  const lim = await run([], { ...quietEnv, PYTH_RETRY_SEC: '2' }, { killAfterMs: 24_000 });
  clearTimeout(reopen);
  const refusals = msgs(lim, 'price source failed; nothing sent');
  ok(refusals.length >= 1 && refusals.length <= 3 && /HTTP 429/.test(refusals[0].error) && refusals.every((x, i) => x.nextTryInSec === 2 * 2 ** i), '8: rate limited: the wait doubles', refusals.map((x) => x.nextTryInSec));
  ok(asks() === a0 + refusals.length + 1 && await priceOf(USD2) === 5_400_000_000_000n && await priceOf(EUR2) === 4_320_000_000_000n && await nonce() === n2 + 2, '8: reopened: one request updates both feeds', { asked: asks() - a0 });

  // the free price cannot be read: the age of the feeds still counts
  const keep = prices;
  prices = {};
  a0 = asks(); n2 = await nonce();
  const blind = await run(['once'], pyEnv);
  ok(msgs(blind, 'watched price failed; only the age of the feeds counts').length === 1 && asks() === a0, '8: no watched price, feeds young: nothing asked');
  await rpc('evm_increaseTime', [5]); await rpc('evm_mine', []);
  const old = await run(['once'], { ...pyEnv, FEED_MAX_AGE_SEC: '1' });
  ok(asks() === a0 + 1 && msgs(old, 'feed updated').length === 2 && await nonce() === n2 + 2, '8: no watched price, feeds old: asked once, both updated');
  prices = keep;

  // paused: due, logged, nothing asked or sent
  prices = { 'BTC-USD': '55010.00', 'EUR-USD': '1.25' };
  a0 = asks(); n2 = await nonce();
  const off = await run(['once'], { ...pyEnv, FEED_REFRESHER_PAUSED: 'true' });
  ok(msgs(off, 'due but paused; nothing sent').length === 2 && asks() === a0 && await nonce() === n2, '8: paused: due and logged, no request, nothing sent');

  // refusals at start: no token, a wrong token, swapped relays, a released feed
  const noTok = await run(['once'], { ...pyEnv, PYTH_PRO_TOKEN: '' });
  ok(noTok.code === 2 && /needs PYTH_PRO_TOKEN/.test(noTok.out), '8: no token: stops at start');
  const badTok = await run(['once'], { ...pyEnv, PYTH_PRO_TOKEN: 'wrong' });
  ok(badTok.code === 0 && msgs(badTok, 'price source failed; nothing sent').length === 1 && /HTTP 403/.test(msgs(badTok, 'price source failed; nothing sent')[0]?.error ?? ''), '8: refused token: logged, nothing sent');
  const swapped = await run(['once'], { ...pyEnv, PYTH_RELAY_USD: REUR, PYTH_RELAY_EUR: RUSD });
  ok(swapped.code === 2 && msgs(swapped, 'this relay does not write this feed; refusing to run').length === 1, '8: swapped relays: refuses to run');
  // releaseFeed is timelocked: queue, wait the 24 h delay on anvil, execute
  await pub.waitForTransactionReceipt({ hash: await wal.writeContract({ address: RUSD, abi: ownAbi, functionName: 'queueReleaseFeed', args: [owner.address] }) });
  await rpc('evm_increaseTime', [86_400]); await rpc('evm_mine', []);
  await pub.waitForTransactionReceipt({ hash: await wal.writeContract({ address: RUSD, abi: ownAbi, functionName: 'executeReleaseFeed', args: [owner.address] }) });
  const released = await run(['once'], pyEnv);
  ok(released.code === 2 && msgs(released, 'the relay does not own the feed; refusing to run').length === 1, '8: a released feed: refuses to run');
  pythServer.close();
}

// 9. alerts: a feed that stays old and a price source that keeps failing are reported once when they start, and once
//    more when they end. Only the Coinbase path is used: the feeds are new and owned by the feed owner.
{
  const hooks = [];
  const hook = createServer((req, res) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => { hooks.push(JSON.parse(b)); res.writeHead(200).end(); }); });
  await new Promise((r) => hook.listen(18659, '127.0.0.1', r));
  const USD9 = await deployFeed(40_000n * 10n ** 8n);
  const EUR9 = await deployFeed(36_000n * 10n ** 8n);
  await rpc('evm_increaseTime', [2000]); await rpc('evm_mine', []); // both feeds are now 2000 s old, past FEED_STALE_ALERT_SEC
  prices = {}; // the price source refuses every pass at first
  const recover = setTimeout(() => { prices = { 'BTC-USD': '40100.00', 'EUR-USD': '1.25' }; }, 3500);
  const alertEnv = { FEED_USD: USD9, FEED_EUR: EUR9, ALERT_WEBHOOK_URL: 'http://127.0.0.1:18659/hook', FEED_INTERVAL_MS: '300' };
  const r = await run([], alertEnv, { killAfterMs: 9000 });
  clearTimeout(recover); hook.close();
  const count = (t, s) => hooks.filter((h) => h.type === t && h.state === s).length;
  const raised = hooks.filter((h) => h.state === 'raised').map((h) => `${h.type}:${h.key}`);
  ok(new Set(raised).size === raised.length && raised.length === 3, '9: each problem is reported once while it lasts', raised);
  ok(count('feed-stale', 'raised') === 2 && count('price-source', 'raised') === 1, '9: both old feeds and the failing source are reported');
  ok(count('feed-stale', 'resolved') === 2 && count('price-source', 'resolved') === 1, '9: all three are reported again as resolved once fresh', hooks.map((h) => `${h.type}:${h.state}`));
  ok(msgs(r, 'price source failed; nothing sent').length >= 3 && msgs(r, 'feed updated').length >= 2, '9: the passes went on: failures, then updates');
  ok(hooks.every((h) => h.source === 'hedgora-feed-refresher' && typeof h.at === 'string'), '9: each message names its source and time');
  ok(!JSON.stringify(hooks).includes(KEYS[0].slice(2)), '9: the feed owner key is not in any message');
}

priceServer.close(); proxy.close();
console.log(failures ? `${failures} feed refresher check(s) failed` : 'all feed refresher checks passed');
process.exit(failures ? 1 : 0);
