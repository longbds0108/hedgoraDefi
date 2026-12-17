// /protect UI checks on a phone viewport (390×844, touch), against the built app on port 3400 and Arc Testnet reads.
// Read-only: the injected wallet refuses every transaction and signature, so nothing is sent.
//   1. Term help (InfoTip): opens by tap, closes on an outside tap and on Escape (focus back on the button),
//      hit area at least 44×44 px, aria-expanded / aria-controls set. Also on Home.
//   2. Reserve first: with a free reserve the form offers "Use X already in your reserve" (on), Max adds it,
//      the summary says how much comes from the reserve and how much from the wallet, and the prompt count is shown.
//   3. Preset switch with Advanced edits: asks first; "Keep my changes" keeps them, "Use preset values" resets them;
//      "Reset to preset" clears the edits.
// The wallet is E2E_WALLET_KEY (default PROOF_PROTECTED_PRIVATE_KEY, which holds a free reserve), read from the
// untracked .env files and never printed; only its address is used.
//   node e2e/protect-ui.cjs     (exit 1 on the first failed check)
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const path = require('path');
const BASE = process.env.E2E_BASE || 'http://localhost:3400';
const OUT = process.env.E2E_OUT || path.join(__dirname, 'out', 'protect-ui');
const LOAN = process.env.E2E_LOAN || 'mock-usdc'; // a loan with no live policy and large enough for the presets
require('fs').mkdirSync(OUT, { recursive: true });
const src = require('fs').readFileSync(path.join(__dirname, 'ux-testnet.cjs'), 'utf8');
const walletScript = new Function(`${src.slice(src.indexOf('function walletScript'), src.indexOf('(async () => {'))}; return walletScript;`)();

let failed = 0;
const check = (ok, name, detail) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${JSON.stringify(detail)}`}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const lib = await import(path.join(__dirname, '..', '..', '..', 'bench', 'lib.mjs'));
  const addr = lib.wallet(process.env.E2E_WALLET_KEY || 'PROOF_PROTECTED_PRIVATE_KEY').address;
  const b = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await ctx.exposeFunction('__walletPrompt', async () => ({ error: 'read-only check: refused' }));
  await ctx.addInitScript(walletScript(addr));
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));

  const connect = async () => {
    const c = p.getByRole('button', { name: /^Connect wallet$/ }).first();
    if (await c.isVisible().catch(() => false)) { await c.tap(); const o = p.getByText('Test Wallet').first(); if (await o.isVisible({ timeout: 4000 }).catch(() => false)) await o.tap(); }
  };
  const tipState = async (btn) => {
    const id = await btn.getAttribute('aria-controls');
    return { expanded: await btn.getAttribute('aria-expanded'), visible: await p.locator(`[id="${id}"]`).isVisible(), id };
  };

  // The form is a wizard: set the protection → set money aside → review and sign.
  const next = async () => { await p.getByRole('button', { name: 'Continue' }).tap(); await sleep(400); };
  const back = async () => { await p.getByRole('button', { name: 'Back' }).tap(); await sleep(400); };
  const review = async () => { await next(); await p.locator('ul.list-check li').first().waitFor({ timeout: 30000 }); };
  const firstLine = async () => (await p.locator('ul.list-check li').first().innerText()).replace(/\s+/g, ' ');

  await p.goto(`${BASE}/protect?loan=${LOAN}`, { waitUntil: 'networkidle' });
  await connect();
  await p.waitForSelector('text=How early should it act?', { timeout: 90000 });
  await sleep(4000);

  // ---- 1. InfoTip ----
  const hf = p.getByRole('button', { name: 'What is Health factor?' }).first();
  await hf.scrollIntoViewIfNeeded();
  const box = await hf.boundingBox();
  check(box && box.width >= 44 && box.height >= 44, 'info button hit area is at least 44×44 px', box);
  let s = await tipState(hf);
  check(s.expanded === 'false' && !s.visible && !!s.id, 'popover starts closed, aria-controls set', s);
  await hf.tap();
  s = await tipState(hf);
  check(s.expanded === 'true' && s.visible, 'tap opens the popover (aria-expanded=true)', s);
  const pop = await p.locator(`[id="${s.id}"]`).boundingBox();
  check(pop && pop.x >= 0 && pop.x + pop.width <= 390, 'popover stays inside the 390 px screen', pop);
  await p.screenshot({ path: `${OUT}/infotip-open-390.png` });
  // an outside tap on plain text (the loan summary line), not on a link or a control
  const outside = await p.getByText(/^You owe /).first().boundingBox();
  await p.touchscreen.tap(outside.x + 20, outside.y + 8);
  await sleep(200);
  s = await tipState(hf);
  check(s.expanded === 'false' && !s.visible, 'tap outside closes it', s);
  await hf.tap();
  await p.keyboard.press('Escape');
  await sleep(100);
  s = await tipState(hf);
  const focused = await hf.evaluate((el) => document.activeElement === el);
  check(s.expanded === 'false' && !s.visible && focused, 'Escape closes it and focus returns to the button', { ...s, focused });
  await hf.tap();
  await hf.tap();
  s = await tipState(hf);
  check(s.expanded === 'false', 'a second tap on the button closes it', s);
  const n = await p.getByRole('button', { name: /^What is / }).count();
  check(n >= 2, 'term help on the loan line and the preset card', n);
  check(await p.locator('[title^="Health factor"], [title^="Trigger health factor"]').count() === 0, 'no hover-only health factor tooltip left', null);

  // ---- 2. Reserve first ----
  await next();
  await p.getByLabel('Protection funds', { exact: true }).waitFor({ timeout: 30000 });
  const reserve = p.getByLabel(/^Use .* already in your reserve$/);
  const hasReserve = await reserve.isVisible().catch(() => false);
  // the option exists only when the wallet has a free reserve; without one the checks below cannot run
  if (!hasReserve) console.log('SKIP  reserve first: this wallet has no free reserve now (stop a protection first to free some)');
  if (hasReserve) {
    check(await reserve.isChecked(), 'reserve option is on by default', null);
    const funds = p.getByLabel('Protection funds', { exact: true });
    const free = Number((await p.getByText(/^Use .* already in your reserve$/).innerText()).replace(/[^0-9.]/g, ''));
    const split = (free + 3).toFixed(2); // part reserve, part wallet
    const reserveOnly = Math.max(2.5, Math.min(5, free)).toFixed(2);
    await funds.fill(split);
    await sleep(500);
    await review();
    const li = await firstLine();
    check(/from your Hedgora reserve and .* from your wallet/.test(li), 'summary splits reserve and wallet', li);
    const steps = (await p.getByText(/wallet prompts:/).innerText().catch(() => '')).replace(/\s+/g, ' ');
    check(/^\d wallet prompts: .*add the reserve part\./.test(steps), 'prompt count shown, with the reserve step', steps);
    await p.screenshot({ path: `${OUT}/reserve-split-390.png`, fullPage: true });
    await back();
    await funds.fill(reserveOnly);
    await sleep(500);
    await review();
    const li2 = await firstLine();
    check(/from your Hedgora reserve is set aside .* Nothing leaves your wallet/.test(li2), 'reserve covers it: nothing from the wallet', li2);
    check(await p.getByRole('button', { name: /^Protect$/ }).isVisible(), 'reserve-only button is "Protect" (one prompt)', null);
    await back();
    await reserve.tap();
    await funds.fill(split);
    await sleep(500);
    await review();
    const li3 = await firstLine();
    check(/leaves your wallet/.test(li3), 'option off: all from the wallet, as before', li3);
    await back();
    await reserve.tap();
  }
  await back();

  // ---- 3. Preset switch with Advanced edits ----
  await p.locator('details.inset summary').tap();
  const cooldown = p.getByLabel('Wait between repayments', { exact: true });
  await cooldown.fill('300');
  await sleep(300);
  check(/1 changed/.test(await p.locator('details.inset summary').innerText()), 'Advanced counts the changed field', null);
  check(await p.getByText(/Edited \(preset: /).first().isVisible(), 'the changed field is marked, with the preset value', null);
  const safe = p.getByRole('radio', { name: /Safe/ });
  await safe.tap();
  const alert = p.getByRole('alert').filter({ hasText: 'Switching to Safe resets your Advanced changes' });
  check(await alert.isVisible(), 'switching preset with edits asks first', null);
  check(await p.getByRole('button', { name: 'Keep my changes' }).evaluate((el) => document.activeElement === el), 'focus moves to "Keep my changes"', null);
  await p.screenshot({ path: `${OUT}/preset-confirm-390.png`, fullPage: true });
  await p.getByRole('button', { name: 'Keep my changes' }).tap();
  check(!(await alert.isVisible()) && (await cooldown.inputValue()) === '300' && (await safe.getAttribute('aria-checked')) === 'false', '"Keep my changes" keeps the edit and the preset', null);
  await safe.tap();
  await p.getByRole('button', { name: 'Use preset values' }).tap();
  await sleep(300);
  check((await safe.getAttribute('aria-checked')) === 'true' && (await cooldown.inputValue()) !== '300', '"Use preset values" switches and resets the edit', await cooldown.inputValue());
  const balanced = p.getByRole('radio', { name: /Balanced/ });
  await balanced.tap();
  check((await balanced.getAttribute('aria-checked')) === 'true' && !(await p.getByRole('alert').filter({ hasText: 'Switching to' }).isVisible().catch(() => false)), 'without edits a preset switches at once', null);
  await cooldown.fill('300');
  await p.getByRole('button', { name: 'Reset to preset' }).tap();
  await sleep(300);
  check((await cooldown.inputValue()) !== '300' && !(await p.getByRole('button', { name: 'Reset to preset' }).isVisible().catch(() => false)), '"Reset to preset" clears the edits', await cooldown.inputValue());
  check(await p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), 'no horizontal scroll at 390 px', null);

  // ---- Home ----
  await p.goto(`${BASE}/home`, { waitUntil: 'networkidle' });
  await p.getByRole('button', { name: 'What is Health factor?' }).first().waitFor({ timeout: 90000 });
  await sleep(3000);
  const hh = p.getByRole('button', { name: 'What is Health factor?' }).first();
  await hh.scrollIntoViewIfNeeded();
  await hh.tap();
  s = await tipState(hh);
  check(s.expanded === 'true' && s.visible, 'Home: tap opens the health factor help', s);
  await p.screenshot({ path: `${OUT}/home-infotip-390.png` });
  await p.keyboard.press('Escape');
  check((await tipState(hh)).expanded === 'false', 'Home: Escape closes it', null);

  check(errs.length === 0, 'no page errors', errs);
  await b.close();
  console.log(failed ? `${failed} check(s) failed` : 'all checks passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('FAILED', e.message); process.exit(1); });
