/**
 * Public spot prices for the testnet mock feeds (no API key).
 *
 * The keeper is the owner of the Hedgora mock price feeds on Arc Testnet. By default it re-publishes the same
 * price, so the mock stays at its last value. With MOCK_PRICE_SOURCE=coinbase and MOCK_PRICE_PAIRS mapping a
 * feed to a pair (for example BTC-USD), the keeper publishes the public spot price instead, when a refresh is due.
 *
 * Testnet only. The mock feeds are not an oracle for real funds, and a failed read never publishes a new price.
 */

const PAIR = /^[A-Z]{3,5}-[A-Z]{3,5}$/;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** Exact decimal string -> integer with `decimals` digits. Extra digits are truncated. Rejects zero and negatives. */
export function parseScaled(text, decimals = 8) {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(String(text).trim());
  if (!m) throw new Error(`not a positive decimal: ${String(text).slice(0, 40)}`);
  const frac = (m[2] ?? '').padEnd(decimals, '0').slice(0, decimals);
  const value = BigInt(m[1] + frac);
  if (value <= 0n) throw new Error('price must be positive');
  return value;
}

/** Refuse a single refresh that moves the price by more than `maxRatio` (default 50 %). Protects against a bad source reply. */
export function assertNoJump(previous, next, maxRatio = 0.5) {
  if (previous <= 0n) return;
  const diff = next > previous ? next - previous : previous - next;
  if (Number(diff) / Number(previous) > maxRatio) throw new Error(`price moved more than ${maxRatio * 100}% in one refresh`);
}

/** MOCK_PRICE_PAIRS="0xFeed=BTC-USD,0xFeed2=BTC-EUR" -> Map(lowercase feed -> pair). Throws on a malformed entry. */
export function parsePairs(text) {
  const map = new Map();
  for (const item of String(text ?? '').split(',').map((s) => s.trim()).filter(Boolean)) {
    const [feed, pair, ...rest] = item.split('=').map((s) => s.trim());
    if (rest.length || !ADDRESS.test(feed ?? '') || !PAIR.test(pair ?? '')) throw new Error(`bad MOCK_PRICE_PAIRS entry: ${item.slice(0, 80)}`);
    map.set(feed.toLowerCase(), pair);
  }
  return map;
}

/**
 * Spot price for a pair from a public REST endpoint. Returns the price with 8 decimals as a bigint.
 * The reply must name the same base and currency that was asked for.
 */
export async function fetchSpotPrice(pair, { baseUrl = 'https://api.coinbase.com', fetchImpl = fetch, timeoutMs = 5000 } = {}) {
  if (!PAIR.test(pair)) throw new Error(`bad pair: ${pair}`);
  const [base, quote] = pair.split('-');
  const r = await fetchImpl(`${baseUrl}/v2/prices/${base}-${quote}/spot`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) throw new Error(`price source HTTP ${r.status} for ${pair}`);
  const j = await r.json();
  if (j?.data?.base !== base || j?.data?.currency !== quote) throw new Error(`price source answered another pair for ${pair}`);
  return parseScaled(j.data.amount, 8);
}
