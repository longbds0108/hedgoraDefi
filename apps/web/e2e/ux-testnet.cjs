// C6: real wallet prompts on Arc Testnet for two scenarios, through the UI on port 3400.
// A: empty wallet (no loan) → Protected, on /protect only. B: a wallet with an unprotected loan → Protected.
// The injected wallet forwards reads to the Arc RPC and hands every prompt (transaction or signature) to Node, which
// signs with PROOF_UNPROTECTED_PRIVATE_KEY from the untracked .env (never printed). wallet_sendCalls is reported as
// unsupported, so the sequential path is measured (the worst case). After each scenario the protection is stopped,
// so the keeper and the B1 price steps are not affected.
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const OUT = process.env.E2E_OUT || require('path').join(__dirname, 'out', 'testnet');
const BASE = process.env.E2E_BASE || 'http://localhost:3400';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
require('fs').mkdirSync(OUT, { recursive: true });
const log = (k, v) => console.log(k, '=>', typeof v === 'string' ? v : JSON.stringify(v));

function walletScript(addr) {
  return `(() => {
    localStorage.setItem('hedgora:network', 'testnet');
    const listeners = {};
    const provider = {
      isMetaMask: true,
      on(e, f) { (listeners[e] ||= []).push(f); }, removeListener(e, f) { listeners[e] = (listeners[e] || []).filter((x) => x !== f); },
      async request({ method, params }) {
        if (method === 'eth_requestAccounts' || method === 'eth_accounts') return ['${addr}'];
        if (method === 'eth_chainId') return '0x4cef52';
        if (method === 'net_version') return '5042002';
        if (method === 'wallet_requestPermissions' || method === 'wallet_getPermissions') return [{ parentCapability: 'eth_accounts' }];
        if (method === 'wallet_switchEthereumChain') return null;
        if (method === 'wallet_getCapabilities' || method === 'wallet_sendCalls') { const e = new Error('Method not supported'); e.code = 4200; throw e; }
        if (method === 'eth_sendTransaction' || method === 'eth_signTypedData_v4') {
          const r = await window.__walletPrompt(method, JSON.stringify(params));
          if (r.error) { const e = new Error(r.error); e.code = -32603; throw e; }
          return r.result;
        }
        const res = await fetch('https://rpc.testnet.arc.io', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method, params: params ?? [] }) });
        const j = await res.json(); if (j.error) { const e = new Error(j.error.message); e.code = j.error.code; e.data = j.error.data; throw e; } return j.result;
      },
    };
    window.ethereum = provider;
    const info = { uuid: '00000000-0000-4000-8000-000000000002', name: 'Test Wallet', icon: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>', rdns: 'io.test.wallet' };
    const announce = () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: Object.freeze({ info, provider }) }));
    window.addEventListener('eip6963:requestProvider', announce); announce();
  })();`;
}

(async () => {
  const lib = await import(require('path').join(__dirname, '..', '..', '..', 'bench', 'lib.mjs'));
  await lib.assertArcTestnet();
  const w = lib.wallet('PROOF_UNPROTECTED_PRIVATE_KEY');
  const addr = w.address;
  const prompts = [];
  let scenario = 'A';

  const b = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.exposeFunction('__walletPrompt', async (method, paramsJson) => {
    const params = JSON.parse(paramsJson);
    try {
      if (method === 'eth_sendTransaction') {
        const t = params[0];
        const hash = await w.client.sendTransaction({ account: w.client.account, chain: lib.chain, to: t.to, data: t.data, value: t.value ? BigInt(t.value) : 0n, ...(t.gas ? { gas: BigInt(t.gas) } : {}) });
        prompts.push({ scenario, method, hash });
        return { result: hash };
      }
      const typed = JSON.parse(params[1]);
      delete typed.types.EIP712Domain;
      const sig = await w.client.account.signTypedData({ domain: typed.domain, types: typed.types, primaryType: typed.primaryType, message: typed.message });
      prompts.push({ scenario, method });
      return { result: sig };
    } catch (e) { return { error: e.shortMessage ?? e.message }; }
  });
  await ctx.addInitScript(walletScript(addr));
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text().slice(0, 160) + ' @ ' + (m.location()?.url ?? '').slice(0, 90)); });

  const waitRun = async () => { await p.waitForSelector('.tx-panel.is-ok, .tx-panel.is-failed', { timeout: 240000 }); const t = await p.locator('.tx-panel').first().innerText(); return t.replace(/\s+/g, ' '); };
  const stop = async () => {
    await p.getByRole('button', { name: 'Stop protection and return funds' }).click();
    await p.getByRole('button', { name: 'Stop protection', exact: true }).click();
    return waitRun();
  };

  // ---------- A: empty wallet → Protected ----------
  await p.goto(BASE + '/protect', { waitUntil: 'networkidle' });
  const cbtn = p.getByRole('button', { name: /^Connect wallet$/ }).first();
  if (await cbtn.isVisible().catch(() => false)) { await cbtn.click(); const o = p.getByText('Test Wallet').first(); if (await o.isVisible({ timeout: 4000 }).catch(() => false)) await o.click(); }
  await p.waitForSelector('text=You have no loan yet', { timeout: 90000 });
  await p.screenshot({ path: `${OUT}/A1-empty.png`, fullPage: true });
  const mint = p.getByRole('button', { name: 'Mint test BTC' });
  if (await mint.isVisible().catch(() => false)) { await mint.click(); log('A mint', await waitRun()); }
  await p.getByRole('button', { name: 'Open test loan' }).waitFor({ timeout: 90000 });
  await p.getByRole('button', { name: 'Open test loan' }).click();
  await p.waitForSelector('text=How early should it act?', { timeout: 240000 });
  log('A loan', await p.locator('.tx-panel').first().innerText().then((t) => t.replace(/\s+/g, ' ')).catch(() => 'panel gone'));
  await sleep(4000);
  await p.screenshot({ path: `${OUT}/A2-form.png`, fullPage: true });
  log('A presets', (await p.locator('[aria-label="Preset"] .option-card').allInnerTexts()).map((t) => t.replace(/\n/g, ' | ')));
  // The form is a wizard: protection → money set aside → review and sign.
  const next = async () => { await p.getByRole('button', { name: 'Continue' }).click(); await sleep(600); };
  await next();
  await sleep(1500);
  log('A funds hint', await p.locator('.field-hint').first().innerText());
  await next();
  await p.getByRole('button', { name: /Approve & protect|^Protect$/ }).click();
  log('A protect', await waitRun());
  await p.waitForSelector('text=Your loan is protected', { timeout: 60000 }).catch(() => {});
  await p.screenshot({ path: `${OUT}/A3-protected.png`, fullPage: true });
  log('A prompts', prompts.filter((x) => x.scenario === 'A').map((x) => x.method));

  scenario = 'cleanup-A';
  log('A stop', await stop());
  await sleep(3000);

  // ---------- B: wallet with an unprotected loan → Protected ----------
  scenario = 'B';
  await p.goto(BASE + '/protect', { waitUntil: 'networkidle' });
  await p.getByRole('button', { name: 'Continue' }).click({ timeout: 90000 }); // the loan list comes first
  await p.waitForSelector('text=How early should it act?', { timeout: 90000 });
  await sleep(4000);
  await p.screenshot({ path: `${OUT}/B1-form.png`, fullPage: true });
  await next();
  await sleep(1500);
  await next();
  await p.getByRole('button', { name: /Approve & protect|^Protect$/ }).click();
  log('B protect', await waitRun());
  await p.waitForSelector('text=Your loan is protected', { timeout: 60000 }).catch(() => {});
  log('B prompts', prompts.filter((x) => x.scenario === 'B').map((x) => x.method));

  await p.goto(BASE + '/home', { waitUntil: 'networkidle' });
  await p.waitForSelector('text=Repayments covered', { timeout: 90000 }).catch(() => {});
  await sleep(2000);
  await p.screenshot({ path: `${OUT}/B2-home.png`, fullPage: true });
  log('B home card', (await p.locator('.grid-2 > .card').first().innerText()).replace(/\n/g, ' | '));

  scenario = 'cleanup-B';
  await p.goto(BASE + '/protect', { waitUntil: 'networkidle' });
  await p.getByRole('button', { name: 'Stop protection and return funds' }).waitFor({ timeout: 90000 });
  log('B stop', await stop());

  log('all prompts', prompts);
  log('console errors', errs);
  await b.close();
})().catch((e) => { console.error('FAILED', e.message); process.exit(1); });
