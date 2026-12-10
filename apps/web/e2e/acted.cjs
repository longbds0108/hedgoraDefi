const s = require('fs').readFileSync(__dirname + '/protect-fork.cjs', 'utf8');
eval(s.split('(async () => {')[0] + `(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  for (const [w, h, tag] of [[1440, 900, '1440'], [390, 844, '390']]) {
    const ctx = await b.newContext({ viewport: { width: w, height: h } });
    await ctx.addInitScript(walletScript(USER));
    const { p, errs } = await page(ctx);
    await p.goto(BASE + '/home', { waitUntil: 'networkidle' });
    await connect(p);
    await p.waitForSelector('text=/Repaid /', { timeout: 60000 }).catch(() => {});
    await sleep(1500);
    await p.screenshot({ path: OUT + '/6-home-acted-' + tag + '.png', fullPage: true });
    log('acted ' + tag, await p.locator('.notice').allInnerTexts());
    log('checks ' + tag, await checks(p, 'home-acted'));
    log('errors ' + tag, errs.filter((e) => !/429/.test(e)));
    await ctx.close();
  }
  await b.close();
})();`);
