#!/usr/bin/env node
/**
 * Operations test on a local anvil chain (chain id 5042002, no testnet funds, no secrets). Checks the keeper's
 * deployment gate, its /health endpoint, and its alert delivery to a local receiver for Discord and Telegram formats.
 *
 * Usage: node test/ops-e2e.mjs   (needs anvil on PATH or in ~/.foundry/bin; run `forge build` in contracts/ first)
 */
import { spawn } from 'node:child_process';
import { readFileSync, existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicClient, createWalletClient, defineChain, encodeDeployData, http, getAddress } from 'viem';
import { mnemonicToAccount, privateKeyToAccount } from 'viem/accounts';
import { libraryNames, linkBytecode } from './link-library.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const OUT = join(here, '..', '..', 'contracts', 'out');
const KEEPER = join(here, '..', 'keeper.mjs');
const PORT = 18660, RECV_PORT = 18661, HEALTH_PORT = 18662;
const RPC = `http://127.0.0.1:${PORT}`;
const MNEMONIC = 'test test test test test test test test test test test junk';
const hexKey = (i) => `0x${Buffer.from(mnemonicToAccount(MNEMONIC, { addressIndex: i }).getHdKey().privateKey).toString('hex')}`;
const admin = privateKeyToAccount(hexKey(0));
const K1 = hexKey(1); // keeper key (anvil dev account 1)
const k1 = privateKeyToAccount(K1);
const TOKEN = 'TESTTOKEN123:ABC';
const CHAT = '424242';

let failures = 0;
const ok = (cond, name, extra) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra !== undefined ? `  ${JSON.stringify(extra)}` : ''}`);
  if (!cond) failures++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const art = (name) => JSON.parse(readFileSync(join(OUT, `${name}.sol`, `${name}.json`), 'utf8'));

const anvilBin = existsSync(join(homedir(), '.foundry/bin/anvil')) ? join(homedir(), '.foundry/bin/anvil') : 'anvil';
const anvil = spawn(anvilBin, ['--chain-id', '5042002', '--port', String(PORT), '--silent'], { stdio: 'ignore' });
process.on('exit', () => anvil.kill());
const chain = defineChain({ id: 5042002, name: 'anvil-arc', nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const pub = createPublicClient({ chain, transport: http(RPC) });
for (let i = 0; ; i++) { try { await pub.getChainId(); break; } catch { if (i > 50) throw new Error('anvil did not start'); await sleep(100); } }
const w = createWalletClient({ account: admin, chain, transport: http(RPC) });

async function deploy(name, args = []) {
  const a = art(name);
  const libs = {};
  for (const lib of libraryNames(a)) libs[lib] = await deploy(lib);
  const hash = await w.sendTransaction({ data: encodeDeployData({ abi: a.abi, bytecode: linkBytecode(a, libs), args }) });
  const r = await pub.waitForTransactionReceipt({ hash });
  if (r.status !== 'success') throw new Error(`deploy ${name} reverted`);
  return getAddress(r.contractAddress);
}
const dir = mkdtempSync(join(tmpdir(), 'hedgora-ops-'));
const usdc = await deploy('MockERC20', ['USD Coin (test)', 'USDC', 6]);
const vault = await deploy('ReserveVault', [[usdc]]);
const manager = await deploy('ProtectionManager', [vault, admin.address, 3600n, []]);
const executor = await deploy('RepayExecutor', [manager]);
const v5 = join(dir, 'v5.json');
writeFileSync(v5, JSON.stringify({ version: 5, chainId: 5042002, core: { ProtectionManager: manager, ReserveVault: vault, RepayExecutor: executor }, keeper: { address: k1.address } }));
const v4 = join(dir, 'v4.json');
writeFileSync(v4, JSON.stringify({ version: 4, chainId: 5042002, core: { ProtectionManager: manager, ReserveVault: vault, RepayExecutor: executor } }));

// ---- local receiver: records every POST (path, body) and answers 200
const received = [];
const recv = createServer(async (req, res) => {
  let body = '';
  for await (const c of req) body += c;
  received.push({ path: req.url, body: body ? JSON.parse(body) : null });
  res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}');
});
await new Promise((r) => recv.listen(RECV_PORT, '127.0.0.1', r));

// ---- keeper runner: collects JSON log lines and raw output
function runKeeper(envExtra, { argv = [] } = {}) {
  const child = spawn(process.execPath, [KEEPER, ...argv], {
    env: { PATH: process.env.PATH, ARC_RPC_URL: RPC, ARC_WS_URL: `ws://127.0.0.1:${PORT}`, INTERVAL_MS: '1000', RECEIPT_TIMEOUT_MS: '20000', KEEPER_PRIVATE_KEY: K1, ...envExtra },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const lines = []; const raw = [];
  let buf = '';
  child.stdout.on('data', (d) => { raw.push(String(d)); buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); try { lines.push(JSON.parse(l)); } catch { lines.push({ raw: l }); } } });
  child.stderr.on('data', (d) => raw.push(String(d)));
  const done = new Promise((r) => child.on('exit', (code) => r(code)));
  return { child, lines, raw, done };
}
const mine = () => fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'anvil_mine', params: ['0x1'] }) }).catch(() => {});

// ---- A. deployment gate
{
  const k = runKeeper({ DEPLOYMENT_MANIFEST: v4 }, { argv: ['--once'] });
  const code = await k.done;
  ok(code === 2 && k.lines.some((l) => l.level === 'error' && /version 4/.test(l.msg ?? '')), 'A. a v4 manifest is refused (exit 2, no round)', { code });
}
{
  const k = runKeeper({ DEPLOYMENT_MANIFEST: join(dir, 'missing.json') }, { argv: ['--once'] });
  const code = await k.done;
  ok(code === 2 && k.lines.some((l) => /no deployment manifest/.test(l.msg ?? '')), 'B. a missing manifest is refused with the deploy hint (exit 2)', { code });
}
{
  const k = runKeeper({ DEPLOYMENT_MANIFEST: v5, PROTECTION_MANAGER: '0x477f454357B245A74FBae66b62D9d4CC671F65b2' }, { argv: ['--once'] });
  const code = await k.done;
  ok(code === 2 && k.lines.some((l) => /deprecated v4 manager/.test(l.msg ?? '')), 'C. PROTECTION_MANAGER = v4 is refused by name (exit 2)', { code });
}
{
  const k = runKeeper({ DEPLOYMENT_MANIFEST: v5, PROTECTION_MANAGER: '0x0000000000000000000000000000000000000abc' }, { argv: ['--once'] });
  const code = await k.done;
  ok(code === 2 && k.lines.some((l) => /differs from the v5 manifest/.test(l.msg ?? '')), 'D. PROTECTION_MANAGER that differs from the manifest is refused (exit 2)', { code });
}

// ---- E. loop: /health JSON, Discord low-gas alert (content, no text), keeper log has no webhook secret
async function waitFor(fn, ms = 20_000) {
  for (let t = 0; t < ms; t += 200) { if (await fn()) return true; await mine(); await sleep(200); }
  return false;
}
{
  const hook = `http://127.0.0.1:${RECV_PORT}/discord/SECRETHOOKPATH`;
  const k = runKeeper({
    DEPLOYMENT_MANIFEST: v5, HEALTH_PORT: String(HEALTH_PORT), ALERT_FORMAT: 'discord', ALERT_WEBHOOK_URL: hook,
    ALERT_MIN_INTERVAL_MS: '0', MIN_GAS_USDC: '1000000000',
  });
  const health = async () => {
    try { const r = await fetch(`http://127.0.0.1:${HEALTH_PORT}/health`); return { status: r.status, body: await r.json() }; } catch { return null; }
  };
  const healthy = await waitFor(async () => { const h = await health(); return h && h.body.lastSuccessAt; });
  const h = await health();
  ok(healthy && h.status === 200 && h.body.ok === true && h.body.deployment === 'v5' && h.body.manager.toLowerCase() === manager.toLowerCase() && typeof h.body.policiesTracked === 'number',
    'E1. /health returns JSON 200 with the v5 manager, lastBlock and policiesTracked', h?.body && { status: h.status, ok: h.body.ok, policiesTracked: h.body.policiesTracked, lastBlock: h.body.lastBlock });
  const notFound = await fetch(`http://127.0.0.1:${HEALTH_PORT}/other`).then((r) => r.status).catch(() => null);
  ok(notFound === 404, 'E2. any path other than GET /health is 404', { notFound });
  const gotLow = await waitFor(() => received.some((r) => r.path.startsWith('/discord/') && r.body?.content?.includes('low-gas')));
  const low = received.find((r) => r.path.startsWith('/discord/') && r.body?.content?.includes('low-gas'));
  ok(gotLow && typeof low.body.content === 'string' && low.body.text === undefined && low.body.username === 'Hedgora keeper',
    'E3. Discord receives the low-gas alert as content (no text field)', low && { content: low.body.content.slice(0, 120) });
  k.child.kill('SIGTERM');
  await k.done;
  ok(!k.raw.join('').includes('SECRETHOOKPATH'), 'E4. the webhook path (a secret) never appears in the keeper output');
}

// ---- F. Telegram: sendMessage with chat_id and text, token only in the path, token never in the keeper output
{
  const k = runKeeper({
    DEPLOYMENT_MANIFEST: v5, ALERT_FORMAT: 'telegram', ALERT_TELEGRAM_BOT_TOKEN: TOKEN, ALERT_TELEGRAM_CHAT_ID: CHAT,
    ALERT_TELEGRAM_API_BASE: `http://127.0.0.1:${RECV_PORT}`, ALERT_MIN_INTERVAL_MS: '0', MIN_GAS_USDC: '1000000000',
  });
  const gotTg = await waitFor(() => received.some((r) => r.path === `/bot${TOKEN}/sendMessage` && r.body?.text?.includes('low-gas')));
  const tg = received.find((r) => r.path === `/bot${TOKEN}/sendMessage`);
  ok(gotTg && String(tg.body.chat_id) === CHAT && Object.keys(tg.body).sort().join(',') === 'chat_id,text',
    'F1. Telegram receives sendMessage with chat_id and text (low-gas)', tg && { keys: Object.keys(tg.body) });
  k.child.kill('SIGTERM');
  await k.done;
  ok(!k.raw.join('').includes(TOKEN.split(':')[1]), 'F2. the Telegram bot token never appears in the keeper output');
}

recv.close();
anvil.kill();
console.log(failures ? `\n${failures} check(s) failed` : '\nall ops checks passed');
process.exit(failures ? 1 : 0);
