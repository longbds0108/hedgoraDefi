// Server-side reader for Morpho markets on Arc Mainnet, from the Morpho Read API.
// Called by /api/morpho-arc so visitors share one cached snapshot: the API allows 750 requests a minute per IP,
// and a full read is about 3 calls per market plus 2 per token.
import {
  ARC_CHAIN_ID, MORPHO_READ_API, buildMorphoRow, isBorrowable, marketSelector,
  type ApiApy, type ApiLiquidity, type ApiMarket, type ApiState, type ApiToken, type MorphoMarket,
} from './markets';

import type { Freshness } from './snapshot-cache';

export interface MorphoSnapshot { chainId: number; markets: MorphoMarket[]; fetchedAt: number }
/** What /api/morpho-arc returns: the snapshot plus its freshness state. */
export type MorphoResponse = MorphoSnapshot & Freshness;

// No framework data cache here: /api/morpho-arc keeps one snapshot with its own fetchedAt, so the time shown on
// the page is the time the API was actually read.
async function get<T>(path: string): Promise<T> {
  const r = await fetch(`${MORPHO_READ_API}${path}`, { headers: { accept: 'application/json' }, cache: 'no-store' });
  if (!r.ok) throw new Error(`Morpho API ${r.status} on ${path.split('?')[0]}`);
  return (await r.json()) as T;
}
const tryGet = <T,>(path: string) => get<{ data: T }>(path).then((j) => j.data).catch(() => null);

/** Every page of a cursor-paginated list. */
async function all<T>(path: string): Promise<T[]> {
  const out: T[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < 20; i++) {
    const sep = path.includes('?') ? '&' : '?';
    const j: { data: T[]; cursor: string | null } = await get(`${path}${sep}limit=1000${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
    out.push(...j.data);
    cursor = j.cursor;
    if (!cursor) break;
  }
  return out;
}

/** Run tasks with at most `n` in flight. */
async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i]); }
  }));
  return out;
}

export async function readArcMorpho(): Promise<MorphoSnapshot> {
  const [everything, listed] = await Promise.all([
    all<ApiMarket>(`/v0/blue/markets?chain_id=${ARC_CHAIN_ID}`),
    all<ApiMarket>(`/v0/blue/markets?chain_id=${ARC_CHAIN_ID}&listed=true`),
  ]);
  const listedIds = new Set(listed.map((m) => m.market_id.toLowerCase()));
  const markets = everything.filter(isBorrowable);

  const tokenAddrs = [...new Set(markets.flatMap((m) => [m.loan_token.toLowerCase(), m.collateral_token.toLowerCase()]))];
  const tokenRows = await pool(tokenAddrs, 6, async (a) => {
    const [meta, price] = await Promise.all([
      tryGet<ApiToken>(`/v0/tokens/${ARC_CHAIN_ID}:${a}`),
      tryGet<{ price: number | null }>(`/v0/tokens/${ARC_CHAIN_ID}:${a}/price`),
    ]);
    return [a, meta ? { ...meta, price: price?.price ?? null } : null] as const;
  });
  const tokens = new Map(tokenRows.filter((t): t is readonly [string, ApiToken & { price: number | null }] => t[1] !== null));

  const rows = await pool(markets, 6, async (m) => {
    const sel = marketSelector(m.market_id);
    const [state, apy, liq] = await Promise.all([
      tryGet<ApiState>(`/v0/blue/markets/${sel}/state`),
      tryGet<ApiApy>(`/v0/blue/markets/${sel}/apy-averages`),
      tryGet<ApiLiquidity>(`/v0/blue/markets/${sel}/liquidity`),
    ]);
    return buildMorphoRow(m, listedIds.has(m.market_id.toLowerCase()), { state, apy, liq }, tokens);
  });
  return { chainId: ARC_CHAIN_ID, markets: rows, fetchedAt: Date.now() };
}
