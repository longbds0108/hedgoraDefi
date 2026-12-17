// UX-2..4 check on an Arc Testnet fork (anvil :8547): empty wallet → mint → test loan → Protect, counting wallet prompts.
// The app (port 3400) and the injected wallet both talk to the fork, so the real contracts run without touching testnet.
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const OUT = process.env.E2E_OUT || require('path').join(__dirname, 'out', 'fork');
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

async function checks(p, name) {
  return p.evaluate((name) => {
    const t = document.body.innerText;
    const over = document.scrollingElement.scrollWidth > window.innerWidth + 1;
    const banned = ['allocation', 'cooldown', ' tip', 'keeperonly', 'keeper-only', 'executor', 'wad', 'demo'].filter((w) => t.toLowerCase().includes(w));
    return { name, overflow: over, scrollWidth: document.scrollingElement.scrollWidth, banned };
  }, name);
}

(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(walletScript(USER));
  const { p, errs } = await page(ctx);

  await p.goto(BASE + '/protect', { waitUntil: 'networkidle' });
  await connect(p);
  await p.waitForSelector('text=You have no loan yet', { timeout: 60000 });
  await p.screenshot({ path: `${OUT}/1-empty-1440.png`, fullPage: true });
  log('empty wallet page', await checks(p, 'protect-empty'));

  const mint = p.getByRole('button', { name: 'Mint test BTC' });
  if (await mint.isVisible().catch(() => false)) {
    await mint.click();
    await p.waitForSelector('.tx-panel.is-ok, .tx-panel.is-failed', { timeout: 90000 });
    log('mint panel', await p.locator('.tx-panel').innerText());
  }
  await p.getByRole('button', { name: 'Open test loan' }).waitFor({ timeout: 60000 });
  log('loan plan', await p.locator('.onb-steps li').nth(1).innerText());
  await p.getByRole('button', { name: 'Open test loan' }).click();
  await p.waitForSelector('text=How early should it act?', { timeout: 120000 });
  log('prompts after loan', await p.evaluate(() => window.__prompts));
  await sleep(2500);
  await p.screenshot({ path: `${OUT}/2-form-1440.png`, fullPage: true });
  log('form', await checks(p, 'protect-form'));
  log('preset cards', await p.locator('[aria-label="Preset"] .option-card').allInnerTexts());
  // The form is a wizard: protection → money set aside → review and sign.
  const next = async () => { await p.getByRole('button', { name: 'Continue' }).click(); await sleep(600); };
  await next();
  await sleep(1500);
  log('funds hint', await p.locator('.field-hint').first().innerText());
  await p.screenshot({ path: `${OUT}/2b-funds-1440.png`, fullPage: true });
  await next();
  await p.locator('ul.list-check li').first().waitFor({ timeout: 60000 });
  log('review', await p.locator('ul.list-check').innerText());
  await p.screenshot({ path: `${OUT}/2c-review-1440.png`, fullPage: true });

  const before = (await p.evaluate(() => window.__prompts)).length;
  await p.getByRole('button', { name: /Approve & protect|^Protect$/ }).click();
  await p.waitForSelector('text=Your loan is protected', { timeout: 120000 }).catch(() => {});
  const prompts = await p.evaluate(() => window.__prompts);
  log('protect prompts', prompts.slice(before));
  log('total prompts empty wallet → protected', prompts);
  await sleep(1500);
  await p.screenshot({ path: `${OUT}/3-protected-1440.png`, fullPage: true });
  log('protected', await checks(p, 'protect-done'));

  await p.goto(BASE + '/home', { waitUntil: 'networkidle' });
  await p.waitForSelector('text=Repayments covered', { timeout: 60000 }).catch(() => {});
  await sleep(1500);
  await p.screenshot({ path: `${OUT}/4-home-1440.png`, fullPage: true });
  log('home', await checks(p, 'home'));
  log('home card', await p.locator('.grid-2 > .card').first().innerText().catch(() => 'none'));
  const tb = (await p.evaluate(() => window.__prompts)).length;
  await p.getByRole('button', { name: 'Add funds' }).first().click();
  await p.locator('.modal').waitFor();
  await p.locator('.modal').getByRole('button', { name: /Approve & top up|^Top up$/ }).click();
  await p.waitForSelector('.tx-panel.is-ok, .tx-panel.is-failed', { timeout: 120000 });
  log('top up panel', await p.locator('.tx-panel').first().innerText());
  log('top up prompts', (await p.evaluate(() => window.__prompts)).slice(tb));
  await sleep(2000);
  await p.screenshot({ path: `${OUT}/4b-home-topped-1440.png`, fullPage: true });
  log('home card after top up', await p.locator('.grid-2 > .card').first().innerText().catch(() => 'none'));

  for (const r of ['/dashboard', '/protection', '/positions', '/reserve', '/activity', '/markets', '/simulator', '/settings', '/topup', '/assistant', '/docs']) {
    const res = await p.goto(BASE + r, { waitUntil: 'domcontentloaded' });
    log('route ' + r, { status: res.status(), url: p.url().replace(BASE, '') });
  }

  const m = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await m.addInitScript(walletScript(USER));
  const { p: mp, errs: merrs } = await page(m);
  for (const r of ['/protect', '/home']) {
    await mp.goto(BASE + r, { waitUntil: 'networkidle' });
    await connect(mp);
    await sleep(4000);
    await mp.screenshot({ path: `${OUT}/5-${r.slice(1)}-390.png`, fullPage: true });
    log('mobile ' + r, await checks(mp, r));
  }
  log('console errors 1440', errs);
  log('console errors 390', merrs);
  await b.close();
})().catch((e) => { console.error('FAILED', e.message); process.exit(1); });
