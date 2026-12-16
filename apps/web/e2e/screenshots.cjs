// Full-page screenshots of the main routes at four widths, dark and light, without a wallet.
// Against the built app on port 3400 (Arc Testnet reads). Output: e2e/screenshots/<set>/<route>-<width>-<theme>.jpg
//   node e2e/screenshots.cjs before|after
// Each page is also checked for:
//   overflow  horizontal scroll (px);
//   covered   text hidden under a fixed or sticky bar: bottom bars with the page scrolled to the end, top bars at the start;
//   overlaps  pairs of text boxes that intersect (text drawn over other text).
// A full-page capture paints fixed bars where they sit in the first viewport, so bottom bars are hidden in it and an
// extra <route>-<width>-<theme>-end.jpg shows the real end of the page with the bar in place.
// Env: ROUTES=/,/home  WIDTHS=390,1440  THEMES=dark  narrow the run.
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const path = require('path');
const fs = require('fs');
const BASE = process.env.E2E_BASE || 'http://localhost:3400';
const SET = process.argv[2] || 'before';
const OUT = path.join(__dirname, 'screenshots', SET);
const HEIGHTS = { 1440: 900, 1024: 768, 768: 1024, 390: 844 };
const ROUTES = process.env.ROUTES ? process.env.ROUTES.split(',') : ['/', '/home', '/protect', '/reserve', '/positions', '/activity', '/markets', '/simulator', '/topup', '/settings', '/assistant', '/docs'];
const WIDTHS = (process.env.WIDTHS ? process.env.WIDTHS.split(',').map(Number) : [1440, 1024, 768, 390]).map((w) => [w, HEIGHTS[w] || 900]);
const THEMES = process.env.THEMES ? process.env.THEMES.split(',') : ['dark', 'light'];
fs.mkdirSync(OUT, { recursive: true });

// Runs in the page. Marks bars and returns the text boxes needed by both checks.
function audit(phase) {
  const vh = innerHeight, vw = innerWidth;
  // checkVisibility also skips content that is not painted, such as the body of a closed <details>.
  const visible = (el) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true }) && !el.closest('[aria-hidden="true"]');
  const bars = [...document.querySelectorAll('body *')].filter((el) => {
    const cs = getComputedStyle(el);
    if (cs.position !== 'fixed' && cs.position !== 'sticky') return false;
    const r = el.getBoundingClientRect();
    return r.height > 0 && r.width > vw * 0.5 && r.bottom > 0 && r.top < vh && visible(el);
  });
  const inBar = (el) => bars.some((b) => b.contains(el));
  const label = (el) => `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).join('.') : ''}`;
  const texts = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const s = n.textContent.trim();
    const el = n.parentElement;
    if (!s || !el || el.closest('svg, script, style, noscript') || !visible(el)) continue;
    const range = document.createRange(); range.selectNodeContents(n);
    for (const r of range.getClientRects()) {
      if (r.width < 2 || r.height < 2) continue;
      // Text clipped away by an overflow ancestor (sr-only, marquee) is not drawn.
      let clipped = false;
      for (let e = el; e && e !== document.body; e = e.parentElement) {
        const cs = getComputedStyle(e);
        if (cs.overflow === 'visible' && cs.overflowX === 'visible' && cs.clip === 'auto') continue;
        const c = e.getBoundingClientRect();
        if (r.right <= c.left || r.left >= c.right || r.bottom <= c.top || r.top >= c.bottom || c.width < 2 || c.height < 2) { clipped = true; break; }
      }
      // Ink band: a line box is taller than its glyphs (most of all in display numbers with line-height 1), so the
      // overlap test uses the cap-height band around the middle of the box, not the whole box.
      const half = 0.36 * parseFloat(getComputedStyle(el).fontSize), mid = (r.top + r.bottom) / 2;
      if (!clipped) texts.push({ el, bar: inBar(el), text: s.slice(0, 40), x1: r.left, y1: r.top, x2: r.right, y2: r.bottom, i1: mid - half, i2: mid + half });
    }
  }
  const hit = (a, b, m) => Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1) > m && Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1) > m;
  const drawnOver = (a, b) => Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1) > 2 && Math.min(a.i2, b.i2) - Math.max(a.i1, b.i1) > 1;
  if (phase === 'overlaps') {
    const out = [];
    const t = texts.filter((x) => !x.bar).sort((a, b) => a.y1 - b.y1);
    for (let i = 0; i < t.length; i++) {
      for (let j = i + 1; j < t.length && t[j].y1 < t[i].y2; j++) {
        if (t[i].el === t[j].el && t[i].text === t[j].text) continue;
        if (drawnOver(t[i], t[j])) out.push(`"${t[i].text}" (${label(t[i].el)}) × "${t[j].text}" (${label(t[j].el)})`);
      }
    }
    return out;
  }
  // phase 'top' (scrolled to the start) or 'bottom' (scrolled to the end): text under a bar on that edge.
  const edge = bars.filter((b) => { const r = b.getBoundingClientRect(); return phase === 'top' ? r.top < vh / 2 : r.top >= vh / 2; });
  const out = [];
  for (const b of edge) {
    const r = b.getBoundingClientRect(); const box = { x1: r.left, y1: r.top, x2: r.right, y2: r.bottom };
    for (const x of texts) if (!b.contains(x.el) && !x.bar && hit(x, box, 1)) out.push(`"${x.text}" (${label(x.el)}) under ${label(b)}`);
  }
  return out;
}

(async () => {
  for (let i = 0; i < 30; i++) { try { await fetch(BASE); break; } catch { await new Promise((r) => setTimeout(r, 1000)); } }
  const b = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  const report = [];
  for (const theme of THEMES) {
    for (const [w, h] of WIDTHS) {
      const ctx = await b.newContext({ viewport: { width: w, height: h }, isMobile: w < 500, hasTouch: w < 500, reducedMotion: 'reduce' });
      await ctx.addInitScript((t) => { try { localStorage.setItem('hedgora:theme', t); } catch {} }, theme);
      const p = await ctx.newPage();
      for (const r of ROUTES) {
        const errs = [];
        p.removeAllListeners('pageerror'); p.on('pageerror', (e) => errs.push(e.message));
        await p.goto(BASE + r, { waitUntil: 'networkidle', timeout: 60000 }).catch((e) => errs.push('goto: ' + e.message));
        await p.waitForTimeout(1500);
        const base = `${r === '/' ? 'landing' : r.slice(1)}-${w}-${theme}`;
        const overflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        const overlaps = await p.evaluate(audit, 'overlaps');
        const coveredTop = await p.evaluate(audit, 'top');
        await p.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        await p.waitForTimeout(400);
        const coveredBottom = await p.evaluate(audit, 'bottom');
        const hasBottomBar = await p.evaluate(() => [...document.querySelectorAll('body *')].some((el) => getComputedStyle(el).position === 'fixed' && el.getBoundingClientRect().top >= innerHeight / 2 && el.getBoundingClientRect().height > 0 && el.getBoundingClientRect().width > innerWidth / 2));
        if (hasBottomBar) await p.screenshot({ path: path.join(OUT, `${base}-end.jpg`), type: 'jpeg', quality: 70 });
        await p.evaluate(() => window.scrollTo(0, 0));
        // Hide bottom bars for the full-page capture only (see the header comment).
        const hidden = await p.evaluate(() => {
          const els = [...document.querySelectorAll('body *')].filter((el) => getComputedStyle(el).position === 'fixed' && el.getBoundingClientRect().top >= innerHeight / 2 && el.getBoundingClientRect().height > 0);
          els.forEach((el) => el.setAttribute('data-shot-hidden', el.style.visibility || '_'));
          els.forEach((el) => { el.style.visibility = 'hidden'; });
          return els.length;
        });
        await p.screenshot({ path: path.join(OUT, `${base}.jpg`), fullPage: true, type: 'jpeg', quality: 70 });
        if (hidden) await p.evaluate(() => document.querySelectorAll('[data-shot-hidden]').forEach((el) => { const v = el.getAttribute('data-shot-hidden'); el.style.visibility = v === '_' ? '' : v; el.removeAttribute('data-shot-hidden'); }));
        report.push({ name: `${base}.jpg`, overflow, errors: errs.length, covered: [...coveredTop, ...coveredBottom], overlaps });
      }
      await ctx.close();
    }
  }
  await b.close();
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 1));
  const bad = report.filter((x) => x.overflow > 0 || x.errors || x.covered.length || x.overlaps.length);
  console.log(bad.map((x) => `${x.name} overflow=${x.overflow} errors=${x.errors} covered=${x.covered.length} overlaps=${x.overlaps.length}`).join('\n') || 'no overflow, no page errors, nothing covered, no overlapping text');
})();
