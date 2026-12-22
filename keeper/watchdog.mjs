/**
 * Keeper watchdog: runs outside the keeper process, so it still alerts when the keeper itself is dead.
 *
 * Alerts (pure check, sent through alerts.mjs):
 *  - keeper-dead: the keeper's /health cannot be read, or its lastRoundAt is older than KEEPER_DEAD_AFTER_SEC (default 3600)
 *
 * Feed staleness (30 min) and the 200 bps two-source deviation are raised by the keeper itself (oracle-watch.mjs);
 * they use the same evaluateOracle rules, so they are not repeated here.
 *
 * Run: KEEPER_HEALTH_URLS=https://.../health node watchdog.mjs   (add --once for a single check; default is a loop every 5 min)
 */
export const DEFAULT_KEEPER_DEAD_AFTER_SEC = 3600;

/** Pure: one keeper's health reading -> alert or null. */
export function keeperHealthAlert({ url, health, error, now, deadAfterSec = DEFAULT_KEEPER_DEAD_AFTER_SEC }) {
  if (error || !health) {
    return { type: 'keeper-dead', key: url, summary: `keeper health cannot be read at ${url}: ${error ?? 'no response'}` };
  }
  if (!health.lastRoundAt) {
    return { type: 'keeper-dead', key: url, summary: 'keeper has not completed a round since it started' };
  }
  const ageSec = Math.floor((now - Date.parse(health.lastRoundAt)) / 1000);
  if (!(ageSec <= deadAfterSec)) {
    return { type: 'keeper-dead', key: url, summary: `keeper last completed a round ${ageSec}s ago, the limit is ${deadAfterSec}s`, ageSec };
  }
  return null;
}

/** Reads each /health URL (with timeout) and returns the alerts. Never throws. */
export async function checkKeepers(urls, { now = Date.now(), fetchImpl = fetch, deadAfterSec, timeoutMs = 5000 } = {}) {
  const alerts = [];
  for (const url of urls) {
    let health = null;
    let error = null;
    try {
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
      // 503 still carries the JSON body: a keeper that is failing its rounds is reported by its body
      health = await res.json().catch(() => null);
      if (!health) error = `HTTP ${res.status}`;
    } catch (e) {
      error = (e?.cause?.message || e?.message || String(e)).split('\n')[0];
    }
    const a = keeperHealthAlert({ url, health, error, now, deadAfterSec });
    if (a) alerts.push(a);
  }
  return alerts;
}

async function main() {
  const { sendAlert } = await import('./alerts.mjs');
  const urls = (process.env.KEEPER_HEALTH_URLS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!urls.length) { console.error('KEEPER_HEALTH_URLS is empty'); process.exit(2); }
  const cfg = {
    format: process.env.ALERT_FORMAT || 'generic',
    webhookUrl: process.env.ALERT_WEBHOOK_URL || '',
    telegramToken: process.env.ALERT_TELEGRAM_BOT_TOKEN || '',
    telegramChatId: process.env.ALERT_TELEGRAM_CHAT_ID || '',
    telegramApiBase: process.env.ALERT_TELEGRAM_API_BASE || 'https://api.telegram.org',
  };
  const deadAfterSec = Number(process.env.KEEPER_DEAD_AFTER_SEC || DEFAULT_KEEPER_DEAD_AFTER_SEC);
  const once = process.argv.includes('--once');
  do {
    for (const a of await checkKeepers(urls, { deadAfterSec })) {
      const r = await sendAlert(cfg, { ...a, at: new Date().toISOString(), chainId: Number(process.env.CHAIN_ID || 5042002), manager: '', keeper: '' });
      console.log(JSON.stringify({ t: new Date().toISOString(), level: 'warn', msg: a.summary, type: a.type, key: a.key, sent: r.ok }));
    }
    if (!once) await new Promise((r) => setTimeout(r, 300_000));
  } while (!once);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
