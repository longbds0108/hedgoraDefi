// Full-page screenshots of the main routes at four widths, dark and light, without a wallet.
// Against the built app on port 3400 (Arc Testnet reads). Output: e2e/screenshots/<set>/<route>-<width>-<theme>.jpg
//   node e2e/screenshots.cjs before|after
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const path = require('path');
const fs = require('fs');
const BASE = process.env.E2E_BASE || 'http://localhost:3400';
const SET = process.argv[2] || 'before';
const OUT = path.join(__dirname, 'screenshots', SET);
const ROUTES = ['/', '/home', '/protect', '/reserve', '/positions', '/markets', '/simulator', '/topup', '/settings'];
const WIDTHS = [[1440, 900], [1024, 768], [768, 1024], [390, 844]];
fs.mkdirSync(OUT, { recursive: true });

(async () => {
  for (let i = 0; i < 30; i++) { try { await fetch(BASE); break; } catch { await new Promise((r) => setTimeout(r, 1000)); } }
  const b = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  const report = [];
  for (const theme of ['dark', 'light']) {
    for (const [w, h] of WIDTHS) {
      const ctx = await b.newContext({ viewport: { width: w, height: h }, isMobile: w < 500, hasTouch: w < 500, reducedMotion: 'reduce' });
      await ctx.addInitScript((t) => { try { localStorage.setItem('hedgora:theme', t); } catch {} }, theme);
      const p = await ctx.newPage();
      for (const r of ROUTES) {
        const errs = [];
        p.removeAllListeners('pageerror'); p.on('pageerror', (e) => errs.push(e.message));
        await p.goto(BASE + r, { waitUntil: 'networkidle', timeout: 60000 }).catch((e) => errs.push('goto: ' + e.message));
        await p.waitForTimeout(1500);
        const overflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        const name = `${r === '/' ? 'landing' : r.slice(1)}-${w}-${theme}.jpg`;
        await p.screenshot({ path: path.join(OUT, name), fullPage: true, type: 'jpeg', quality: 70 });
        report.push({ name, overflow, errors: errs.length });
      }
      await ctx.close();
    }
  }
  await b.close();
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 1));
  console.log(report.filter((x) => x.overflow > 0 || x.errors).map((x) => `${x.name} overflow=${x.overflow} errors=${x.errors}`).join('\n') || 'no overflow, no page errors');
})();
