/**
 * Public spot prices for the testnet mock feeds (no API key).
 *
 * The keeper is the owner of the Hedgora mock price feeds on Arc Testnet. By default it re-publishes the same
 * price, so the mock stays at its last value. With MOCK_PRICE_SOURCE=coinbase and MOCK_PRICE_PAIRS mapping a
 * feed to a source and pair, a due refresh publishes that public price instead.
 *
 * Sources:
 *   coinbase    spot prices, BASE-QUOTE (BTC-USD, BTC-EUR). Quotes exist for fiat currencies.
 *   hyperliquid mid price of the BTC perpetual, USD only. Hyperliquid has no EUR quote, so EUR feeds use coinbase.
 *
 * Testnet only. The mock feeds are not an oracle for real funds, and a failed read never publishes a new price.
 */

const SOURCES = new Set(['coinbase', 'hyperliquid']);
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

/**
 * MOCK_PRICE_PAIRS="0xFeed=BTC-USD,0xFeed2=coinbase:BTC-EUR" -> Map(lowercase feed -> { source, pair }).
 * The source is optional and defaults to coinbase. Throws on a malformed entry.
 */
export function parsePairs(text) {
  const map = new Map();
  for (const item of String(text ?? '').split(',').map((s) => s.trim()).filter(Boolean)) {
    const [feed, rhs, ...rest] = item.split('=').map((s) => s.trim());
    if (rest.length || !ADDRESS.test(feed ?? '')) throw new Error(`bad MOCK_PRICE_PAIRS entry: ${item.slice(0, 80)}`);
    const [source, pair] = rhs?.includes(':') ? rhs.split(':') : ['coinbase', rhs];
    if (!SOURCES.has(source) || !PAIR.test(pair ?? '')) throw new Error(`bad MOCK_PRICE_PAIRS entry: ${item.slice(0, 80)}`);
    if (source === 'hyperliquid' && !pair.endsWith('-USD')) throw new Error(`hyperliquid has USD quotes only: ${item.slice(0, 80)}`);
    map.set(feed.toLowerCase(), { source, pair });
  }
  return map;
}

/** Coinbase spot price for a BASE-QUOTE pair. Returns 8 decimals as a bigint. The reply must name the same pair. */
export async function fetchCoinbasePrice(pair, { baseUrl = 'https://api.coinbase.com', fetchImpl = fetch, timeoutMs = 5000 } = {}) {
  if (!PAIR.test(pair)) throw new Error(`bad pair: ${pair}`);
  const [base, quote] = pair.split('-');
  const r = await fetchImpl(`${baseUrl}/v2/prices/${base}-${quote}/spot`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) throw new Error(`price source HTTP ${r.status} for ${pair}`);
  const j = await r.json();
  if (j?.data?.base !== base || j?.data?.currency !== quote) throw new Error(`price source answered another pair for ${pair}`);
  return parseScaled(j.data.amount, 8);
}

/** Hyperliquid mid price of a perpetual (BTC-USD -> "BTC"). Public info endpoint, POST {type:"allMids"}. */
export async function fetchHyperliquidPrice(pair, { baseUrl = 'https://api.hyperliquid.xyz', fetchImpl = fetch, timeoutMs = 5000 } = {}) {
  if (!PAIR.test(pair) || !pair.endsWith('-USD')) throw new Error(`hyperliquid needs a -USD pair: ${pair}`);
  const coin = pair.split('-')[0];
  const r = await fetchImpl(`${baseUrl}/info`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ type: 'allMids' }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!r.ok) throw new Error(`price source HTTP ${r.status} for ${pair}`);
  const j = await r.json();
  if (typeof j?.[coin] !== 'string') throw new Error(`price source has no ${coin} mid`);
  return parseScaled(j[coin], 8);
}

/** Price for one mapping from parsePairs, using the source it names. */
export async function fetchPrice({ source, pair }, opts = {}) {
  if (source === 'hyperliquid') return fetchHyperliquidPrice(pair, { baseUrl: opts.hyperliquidUrl, fetchImpl: opts.fetchImpl, timeoutMs: opts.timeoutMs });
  return fetchCoinbasePrice(pair, { baseUrl: opts.coinbaseUrl, fetchImpl: opts.fetchImpl, timeoutMs: opts.timeoutMs });
}

/* ---------------------------------------------------------------- Pyth Pro (signed prices, needs a token) */

/** Pyth Pro REST API (docs.pyth.network/pro). The token is a Bearer token, read from PYTH_PRO_TOKEN by the caller. */
export const PYTH_PRO_URL = 'https://pyth-lazer.dourolabs.app';
/** Pyth Pro feed ids (GET https://pyth.dourolabs.app/v1/symbols): Crypto.BTC/USD and FX.EUR/USD. */
export const PYTH_PRO_FEEDS = { btcUsd: 1, eurUsd: 327 };

const EVM_MAGIC = 0x2a22999a;
const PAYLOAD_MAGIC = 0x93c7d375;

/**
 * Decode a Pyth Pro EVM update the way contracts/src/oracles/PythProFeedRelay.sol does, without checking the signature
 * (the chain does that). Envelope: uint32 magic, 65-byte signature, uint16 payload length, payload. Payload: uint32
 * magic, uint64 timestamp (µs), uint8 channel, uint8 feed count, then per feed uint32 id, uint8 property count and
 * properties. Only price (0, int64), exponent (4, int16) and feedUpdateTimestamp (12, flag + uint64) are accepted, as in
 * the contract. Returns { timestampUs, feeds: Map(id -> { price, exponent, updatedUs }) }; throws on any other layout.
 */
export function decodePythProUpdate(hex) {
  const b = Buffer.from(String(hex).replace(/^0x/, ''), 'hex');
  if (b.length < 71 || b.readUInt32BE(0) !== EVM_MAGIC) throw new Error('not a Pyth Pro EVM update');
  const len = b.readUInt16BE(69);
  if (b.length !== 71 + len) throw new Error('Pyth Pro update length does not match its header');
  const p = b.subarray(71);
  let pos = 0;
  const take = (n) => { if (pos + n > p.length) throw new Error('Pyth Pro payload truncated'); const s = p.subarray(pos, pos + n); pos += n; return s; };
  if (take(4).readUInt32BE(0) !== PAYLOAD_MAGIC) throw new Error('not a Pyth Pro payload');
  const timestampUs = take(8).readBigUInt64BE(0);
  take(1); // channel
  const feeds = new Map();
  for (let i = 0, n = take(1)[0]; i < n; i++) {
    const id = take(4).readUInt32BE(0);
    const f = { price: 0n, exponent: 0, updatedUs: 0n };
    for (let k = 0, m = take(1)[0]; k < m; k++) {
      const prop = take(1)[0];
      if (prop === 0) f.price = take(8).readBigInt64BE(0);
      else if (prop === 4) f.exponent = take(2).readInt16BE(0);
      else if (prop === 12) { if (take(1)[0]) f.updatedUs = take(8).readBigUInt64BE(0); }
      else throw new Error(`Pyth Pro property ${prop} is not read by the relay`);
    }
    feeds.set(id, f);
  }
  if (pos !== p.length) throw new Error('Pyth Pro payload has extra bytes');
  return { timestampUs, feeds };
}

/**
 * The price the relay writes, with `decimals` digits: base when there is no quote, else base / quote.
 * Same integer maths as PythProFeedRelay._convert, so the refresher compares against exactly what would land.
 */
export function pythProPrice(base, quote = null, decimals = 8) {
  if (!base || base.price <= 0n) throw new Error('Pyth Pro base price missing');
  let shift = decimals + base.exponent;
  let num = base.price;
  let den = 1n;
  if (quote) {
    if (quote.price <= 0n) throw new Error('Pyth Pro quote price missing');
    shift -= quote.exponent;
    den = quote.price;
  }
  if (shift >= 0) num *= 10n ** BigInt(shift);
  else den *= 10n ** BigInt(-shift);
  return num / den;
}

/**
 * Latest signed Pyth Pro update for `ids` in the EVM format, decoded. POST /v1/latest_price, channel fixed_rate@200ms.
 * Returns { update (0x hex, ready for PythProFeedRelay.relay), timestampUs, feeds }. Error messages never contain the token.
 */
export async function fetchPythProUpdate(ids, { token, baseUrl = PYTH_PRO_URL, fetchImpl = fetch, timeoutMs = 5000 } = {}) {
  if (!token) throw new Error('PYTH_PRO_TOKEN is not set');
  const r = await fetchImpl(`${baseUrl}/v1/latest_price`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ priceFeedIds: ids, properties: ['price', 'exponent', 'feedUpdateTimestamp'], formats: ['evm'], channel: 'fixed_rate@200ms', jsonBinaryEncoding: 'hex' }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!r.ok) {
    const retryAfter = Number(r.headers?.get?.('retry-after'));
    throw Object.assign(new Error(`Pyth Pro HTTP ${r.status} for feeds ${ids.join(',')}`), { status: r.status, ...(retryAfter > 0 ? { retryAfterSec: retryAfter } : {}) });
  }
  const j = await r.json();
  const data = j?.evm?.data;
  if (typeof data !== 'string' || !/^(0x)?[0-9a-fA-F]+$/.test(data)) throw new Error('Pyth Pro reply has no EVM update');
  const update = data.startsWith('0x') ? data : `0x${data}`;
  const decoded = decodePythProUpdate(update);
  for (const id of ids) if (!decoded.feeds.has(id)) throw new Error(`Pyth Pro update has no feed ${id}`);
  return { update, ...decoded };
}
