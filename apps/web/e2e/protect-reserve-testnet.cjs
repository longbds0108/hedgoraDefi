// Reserve-first funding on Arc Testnet, through the UI on port 3400 with real wallet prompts.
// The protected proof wallet (PROOF_PROTECTED_PRIVATE_KEY, from the untracked .env, never printed) protects its
// E2E_LOAN loan with (free reserve + E2E_WALLET_PART) USDC: the reserve part and the wallet part in one form.
// Every wallet prompt is counted and its transaction recorded. The policy is left in place: stop it with
// `node bench/recover-funds.mjs run v4`, which revokes it and withdraws the reserve back to the same wallet.
//   node e2e/protect-reserve-testnet.cjs
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const path = require('path');
const BASE = process.env.E2E_BASE || 'http://localhost:3400';
const OUT = process.env.E2E_OUT || path.join(__dirname, 'out', 'reserve-testnet');
const LOAN = process.env.E2E_LOAN || 'mock-usdc';
const WALLET_PART = Number(process.env.E2E_WALLET_PART || '3');
require('fs').mkdirSync(OUT, { recursive: true });
const src = require('fs').readFileSync(path.join(__dirname, 'ux-testnet.cjs'), 'utf8');
const walletScript = new Function(`${src.slice(src.indexOf('function walletScript'), src.indexOf('(async () => {'))}; return walletScript;`)();
const log = (k, v) => console.log(k, '=>', typeof v === 'string' ? v : JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? x.toString() : x)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const lib = await import(path.join(__dirname, '..', '..', '..', 'bench', 'lib.mjs'));
  await lib.assertArcTestnet();
  const w = lib.wallet('PROOF_PROTECTED_PRIVATE_KEY');
  const usdc = lib.TOKENS.USDC.address;
  const market = lib.MARKETS[LOAN];
  const before = {
    free: await lib.read(lib.VAULT, lib.abi.vault, 'freeBalance', [w.address, usdc]),
    wallet: await lib.read(usdc, lib.abi.erc20, 'balanceOf', [w.address]),
    allowance: await lib.read(usdc, lib.abi.erc20, 'allowance', [w.address, lib.VAULT]),
  };
  log('before', { free: lib.fmt(before.free, 6), wallet: lib.fmt(before.wallet, 6), allowance: lib.fmt(before.allowance, 6) });
  const prompts = [];

  const b = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.exposeFunction('__walletPrompt', async (method, paramsJson) => {
    const params = JSON.parse(paramsJson);
    try {
      if (method === 'eth_sendTransaction') {
        const t = params[0];
        const hash = await w.client.sendTransaction({ account: w.client.account, chain: lib.chain, to: t.to, data: t.data, value: t.value ? BigInt(t.value) : 0n, ...(t.gas ? { gas: BigInt(t.gas) } : {}) });
        prompts.push({ method, hash });
        return { result: hash };
      }
      const typed = JSON.parse(params[1]);
      delete typed.types.EIP712Domain;
      const sig = await w.client.account.signTypedData({ domain: typed.domain, types: typed.types, primaryType: typed.primaryType, message: typed.message });
      prompts.push({ method, primaryType: typed.primaryType });
      return { result: sig };
    } catch (e) { prompts.push({ method, refused: (e.shortMessage ?? e.message).slice(0, 300) }); return { error: e.shortMessage ?? e.message }; }
  });
  await ctx.addInitScript(walletScript(w.address));
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error') console.log('console error', m.text().slice(0, 300)); });

  await p.goto(`${BASE}/protect?loan=${LOAN}`, { waitUntil: 'networkidle' });
  const c = p.getByRole('button', { name: /^Connect wallet$/ }).first();
  if (await c.isVisible().catch(() => false)) { await c.click(); const o = p.getByText('Test Wallet').first(); if (await o.isVisible({ timeout: 4000 }).catch(() => false)) await o.click(); }
  await p.waitForSelector('text=How early should it act?', { timeout: 90000 });
  await sleep(4000);
  const funds = (Number(lib.fmt(before.free, 6)) + WALLET_PART).toFixed(2);
  // The form is a wizard: protection → money set aside → review and sign.
  const next = async () => { await p.getByRole('button', { name: 'Continue' }).click(); await sleep(600); };
  await next();
  await p.getByLabel('Protection funds', { exact: true }).fill(funds);
  await sleep(800);
  await next();
  log('summary', (await p.locator('ul.list-check li').first().innerText()).replace(/\s+/g, ' '));
  const promptText = (await p.getByText(/wallet prompts:/).innerText().catch(() => '')).replace(/\s+/g, ' ');
  log('shown', promptText);
  await p.screenshot({ path: `${OUT}/form.png`, fullPage: true });
  await p.getByRole('button', { name: /Approve & protect|^Protect$/ }).click();
  await p.waitForSelector('.tx-panel.is-ok, .tx-panel.is-failed', { timeout: 300000 });
  log('panel', (await p.locator('.tx-panel').first().innerText()).replace(/\s+/g, ' '));
  await p.screenshot({ path: `${OUT}/done.png`, fullPage: true });

  const pid = await lib.read(market.adapter, lib.abi.adapter, 'positionIdOf', [w.address]);
  const id = await lib.read(lib.PM, lib.abi.manager, 'livePolicyOf', [market.adapter, pid]);
  const after = {
    policy: id,
    allocation: id ? await lib.read(lib.VAULT, lib.abi.vault, 'allocation', [id]) : 0n,
    free: await lib.read(lib.VAULT, lib.abi.vault, 'freeBalance', [w.address, usdc]),
    wallet: await lib.read(usdc, lib.abi.erc20, 'balanceOf', [w.address]),
    quoteSkip: id ? Number((await lib.read(lib.PM, lib.abi.manager, 'quote', [id])).skip) : null,
  };
  const shownCount = Number((promptText.match(/^(\d+) wallet prompts/) ?? [])[1] ?? 1);
  log('after', { policy: after.policy, allocation: lib.fmt(after.allocation, 6), free: lib.fmt(after.free, 6), wallet: lib.fmt(after.wallet, 6), quoteSkip: after.quoteSkip });
  const signed = prompts.filter((x) => !x.refused);
  log('prompts', { shown: shownCount, actual: signed.length, list: prompts });
  const ok = id > 0n && lib.fmt(after.allocation, 6) === Number(funds).toFixed(6) && after.free === 0n && signed.length === shownCount && errs.length === 0;
  log('result', ok ? 'PASS' : 'FAIL');
  await b.close();
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error('FAILED', e.message); process.exit(1); });
