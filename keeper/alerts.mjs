/**
 * Alert delivery for the keeper. Building the request is pure (unit-tested); sending is one POST with a timeout.
 *
 * Formats (ALERT_FORMAT):
 *   generic (default) and slack: JSON with `text` (Slack needs it) plus the structured fields.
 *   discord: JSON with `content` (Discord reads it) and a username.
 *   telegram: sendMessage on the bot API. The bot token is part of the URL, so it is never logged, and it is removed
 *             from any error text before the text is logged.
 */

export const ALERT_FORMATS = ['generic', 'slack', 'discord', 'telegram'];

/** One line for humans: what happened and where. Discord's content limit is 2,000 characters; this stays far below. */
export function alertText(a) {
  return `Hedgora keeper ${a.type} (chain ${a.chainId}): ${a.key}${a.summary ? ` - ${a.summary}` : ''}`.slice(0, 1800);
}

/**
 * Builds { url, body } for one alert. Throws if the chosen format is missing its settings.
 * @param {object} cfg       { format, webhookUrl, telegramToken, telegramChatId, telegramApiBase }
 * @param {object} a         { type, key, chainId, manager, keeper, summary, details }
 */
export function buildAlertRequest(cfg, a) {
  const format = cfg.format || 'generic';
  if (!ALERT_FORMATS.includes(format)) throw new Error(`ALERT_FORMAT must be one of ${ALERT_FORMATS.join(', ')}`);
  const text = alertText(a);
  if (format === 'telegram') {
    if (!cfg.telegramToken || !cfg.telegramChatId) throw new Error('ALERT_FORMAT=telegram needs ALERT_TELEGRAM_BOT_TOKEN and ALERT_TELEGRAM_CHAT_ID');
    const base = (cfg.telegramApiBase || 'https://api.telegram.org').replace(/\/+$/, '');
    return { url: `${base}/bot${cfg.telegramToken}/sendMessage`, body: { chat_id: cfg.telegramChatId, text } };
  }
  if (!cfg.webhookUrl) throw new Error('ALERT_WEBHOOK_URL is not set');
  if (format === 'discord') return { url: cfg.webhookUrl, body: { username: 'Hedgora keeper', content: text } };
  return {
    url: cfg.webhookUrl,
    body: { text, source: 'hedgora-keeper', type: a.type, key: a.key, at: a.at, chainId: a.chainId, manager: a.manager, keeper: a.keeper, ...(a.details ?? {}) },
  };
}

/** Removes a secret from text before it is logged. */
export function redact(text, secret) {
  return secret ? String(text).split(secret).join('<redacted>') : String(text);
}

/**
 * POSTs the alert. Resolves to { ok, status } or { ok: false, error }. Never throws, never logs the URL or token.
 * @param {function} [fetchImpl]  injectable for tests
 */
export async function sendAlert(cfg, a, { fetchImpl = fetch, timeoutMs = 5000 } = {}) {
  let req;
  try { req = buildAlertRequest(cfg, a); }
  catch (e) { return { ok: false, error: e.message }; }
  try {
    const response = await fetchImpl(req.url, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(req.body), signal: AbortSignal.timeout(timeoutMs),
    });
    return response.ok ? { ok: true, status: response.status } : { ok: false, status: response.status };
  } catch (e) {
    const secret = cfg.telegramToken;
    return { ok: false, error: redact((e?.cause?.message || e?.message || String(e)).split('\n')[0], secret) };
  }
}

/**
 * Counts failures in a row. hit() returns true while the streak is at or above the threshold; reset() on success.
 */
export function createStreak(threshold) {
  if (!Number.isInteger(threshold) || threshold < 1) throw new Error('streak threshold must be a positive integer');
  let n = 0;
  return {
    hit() { n++; return n >= threshold; },
    reset() { n = 0; },
    count() { return n; },
    threshold,
  };
}
