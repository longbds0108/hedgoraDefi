// Every money action of the app on an Arc Testnet fork (anvil :8547): add funds, pause, resume, borrow, repay, add and
// remove collateral, stop protection, reserve deposit and withdraw, and a rejected wallet prompt. Nothing reaches testnet.
// Needs a wallet (USER_ADDR, unlocked in anvil) that already has a protected mock-eurc loan: run protect-fork.cjs first.
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const OUT = process.env.E2E_OUT || require('path').join(__dirname, 'out', 'actions-fork');
const BASE = process.env.E2E_BASE || 'http://localhost:3400';
const FORK = 'http://127.0.0.1:8547';
const USER = process.env.USER_ADDR || '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
require('fs').mkdirSync(OUT, { recursive: true });

function walletScript(addr, atomic) {
  return `(() => {
    localStorage.setItem('hedgora:network', 'testnet');
    window.__prompts = [];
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
        if (method === 'wallet_getCapabilities') { const e = new Error('Method not supported'); e.code = 4200; throw e; }
        if (['eth_sendTransaction', 'eth_signTypedData_v4', 'personal_sign', 'wallet_sendCalls'].includes(method)) window.__prompts.push(method);
        if (method === 'eth_sendTransaction' && window.__reject) { const e = new Error('User rejected the request.'); e.code = 4001; throw e; }
        const r = await fetch('${FORK}', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method, params: params ?? [] }) });
        const j = await r.json(); if (j.error) { const e = new Error(j.error.message); e.code = j.error.code; e.data = j.error.data; throw e; } return j.result;
      },
    };
    window.ethereum = provider;
    const info = { uuid: '00000000-0000-4000-8000-000000000001', name: 'Test Wallet', icon: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>', rdns: 'io.test.wallet' };
    const announce = () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: Object.freeze({ info, provider }) }));
    window.addEventListener('eip6963:requestProvider', announce); announce();
  })();`;
}

const log = (k, v) => console.log(k, '=>', typeof v === 'string' ? v : JSON.stringify(v));

async function forkRoute(route) {
  const res = await fetch(FORK, { method: 'POST', headers: { 'content-type': 'application/json' }, body: route.request().postData() });
  route.fulfill({ status: 200, contentType: 'application/json', body: await res.text(), headers: { 'access-control-allow-origin': '*' } });
}

async function page(ctx) {
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text().slice(0, 200) + ' @ ' + (m.location()?.url ?? '')); });
  p.on('response', (r) => { if (r.status() === 429) errs.push('429: ' + r.url().slice(0, 120)); });
  await p.route(/rpc\.testnet\.arc\.io/, forkRoute);
  return { p, errs };
}

async function connect(p) {
  const btn = p.getByRole('button', { name: /^Connect wallet$/ }).first();
  if (await btn.isVisible().catch(() => false)) {
    await btn.click();
    const opt = p.getByText('Test Wallet').first();
    if (await opt.isVisible({ timeout: 4000 }).catch(() => false)) await opt.click();
  }
}


let failed = 0;
const check = (ok, name, detail) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${JSON.stringify(detail)}`}`); if (!ok) failed++; };

(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(walletScript(USER));
  const { p, errs } = await page(ctx);
  const open = async (path, ready) => { await p.goto(BASE + path, { waitUntil: 'load' }); await connect(p); await ready().waitFor({ timeout: 60000 }); await sleep(1500); };
  const panel = async (name, want = 'is-ok') => {
    await p.waitForSelector('.tx-panel.is-ok, .tx-panel.is-failed', { timeout: 90000 });
    const el = p.locator('.tx-panel').first();
    const cls = await el.getAttribute('class');
    check(cls.includes(want), name, (await el.innerText()).replace(/\s+/g, ' ').slice(0, 300));
    await p.screenshot({ path: `${OUT}/${name.replace(/[^a-z]+/gi, '-')}.png` });
    await sleep(2500);
  };
  const btn = (name) => p.getByRole('button', { name, exact: true });

  await open('/home', () => btn('Pause').first());
  await btn('Add funds').first().click();
  await p.locator('.modal input').first().fill('3');
  await p.locator('.modal').getByRole('button', { name: /Approve & top up|^Top up$/ }).click();
  await panel('add funds');
  await open('/home', () => btn('Pause').first());
  await btn('Pause').first().click();
  await panel('pause');
  await open('/home', () => btn('Resume').first());
  await btn('Resume').first().click();
  await panel('resume');

  for (const [op, label, amount] of [['borrow', 'Borrow', '1'], ['repay', 'Repay', '1.5'], ['collateral', 'Add collateral', '0.0002'], ['withdraw', 'Remove collateral', '0.0001']]) {
    await open(`/positions?manage=mock-eurc&op=${op}`, () => p.locator('.drawer .amount input'));
    await p.locator('.drawer .amount input').fill(amount);
    const go = p.locator('.drawer .btn-block');
    await go.filter({ hasText: label }).waitFor();
    for (let i = 0; i < 40 && await go.isDisabled(); i++) await sleep(500);
    await go.click();
    await panel(label.toLowerCase());
  }

  await open('/protect?loan=mock-eurc', () => p.getByRole('button', { name: /^Stop protection/ }).first());
  await p.getByRole('button', { name: /^Stop protection/ }).first().click();
  await p.locator('.modal').getByRole('button', { name: 'Stop protection', exact: true }).click();
  await panel('stop protection');

  await open('/reserve', () => btn('Deposit').last());
  await btn('Deposit').last().click();
  await p.locator('.modal input').first().fill('2');
  await p.locator('.modal').getByRole('button', { name: /deposit$/i }).last().click();
  await panel('reserve deposit');
  await open('/reserve', () => btn('Withdraw').last());
  await btn('Withdraw').last().click();
  await p.locator('.modal input').first().fill('1');
  await p.evaluate(() => { window.__reject = true; });
  await p.locator('.modal').getByRole('button', { name: 'Withdraw', exact: true }).click();
  await panel('wallet rejection is shown as not sent', 'is-failed');
  await p.evaluate(() => { window.__reject = false; });
  await p.locator('.modal').getByRole('button', { name: 'Withdraw', exact: true }).click();
  await sleep(1000);
  await panel('reserve withdraw');

  check(errs.filter((e) => e.startsWith('pageerror')).length === 0, 'no page errors', errs);
  await b.close();
  console.log(failed ? `${failed} check(s) failed` : 'all checks passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0]); process.exit(1); });
