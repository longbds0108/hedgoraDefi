// Market rows for /markets. Morpho data comes from the Morpho Read API (REST); the GraphQL API it replaces
// shuts down on 2027-01-31. Pure helpers are kept apart from the IO so they can be tested.
import { formatUnits } from 'viem';

export const MORPHO_READ_API = 'https://api.morpho.org';
export const ARC_CHAIN_ID = 5042;
export const ZERO = '0x0000000000000000000000000000000000000000';
/** Lookback keys of /apy-averages, shortest first. */
export const APY_WINDOWS = ['6h', '24h', '7d', '30d', '90d', '1y'] as const;
export type ApyWindow = (typeof APY_WINDOWS)[number];
export type ApyAverages = Partial<Record<ApyWindow, number | null>>;

/** A token as its source describes it, identified by chain + address. */
export interface Asset {
  chainId: number;
  address: string;
  /** From the token metadata; a short address when the metadata could not be read. */
  symbol: string;
  name: string | null;
  /** Null when the metadata could not be read: amounts in this token then cannot be scaled and show "—". */
  decimals: number | null;
  priceUsd: number | null;
  /** logo_uri from the token metadata for this exact chain:address, if any. */
  logoUri: string | null;
}

/** Morpho Read API fields, kept raw: integers are base-unit strings, null when that endpoint failed. */
export interface MorphoRaw {
  /** /state total_supply_assets */
  supplyAssets: string | null;
  /** /state total_borrow_assets */
  borrowAssets: string | null;
  /** /liquidity market_liquidity: what can be borrowed from the market now */
  marketLiquidity: string | null;
  /** /liquidity reallocatable_liquidity: what the Public Allocator could move in from vaults. Not guaranteed. */
  reallocatableLiquidity: string | null;
  feeWad: string | null;
  lltvWad: string;
}

export interface MorphoMarket {
  chainId: number;
  /** Full market id (bytes32). With chainId it identifies the market. */
  id: string;
  listed: boolean;
  loan: Asset;
  collateral: Asset;
  /** 0.86 for 86 % */
  lltv: number;
  oracle: string | null;
  irm: string | null;
  raw: MorphoRaw;
  /** USD values from raw × loan price; null when the amount, the decimals or the price is missing. */
  suppliedUsd: number | null;
  borrowedUsd: number | null;
  liquidityUsd: number | null;
  reallocatableUsd: number | null;
  /** /apy-averages 6h: realized 6-hour average APY, 0.0491 for 4.91 %. Same window as the Morpho app's "(6h)" columns. */
  borrowApy: number | null;
  supplyApy: number | null;
  borrowApys: ApyAverages;
  supplyApys: ApyAverages;
  utilization: number | null;
  /** Protocol fee, 0.1 for 10 %. */
  fee: number | null;
  /** last_indexed_block of each endpoint. */
  blocks: { state: string | null; liquidity: string | null; apy: string | null };
  /** Parts the source did not return. Empty when the row is complete. */
  missing: string[];
}

/* ---------- Read API shapes (snake_case, integers as strings) ---------- */
export interface ApiMarket { market_id: string; loan_token: string; collateral_token: string; oracle_address: string; irm_address: string; lltv_wad: string }
export interface ApiState { total_supply_assets: string; total_borrow_assets: string; fee_wad: string; last_indexed_block?: string }
export interface ApiApy { supply_apy_averages: ApyAverages; borrow_apy_averages: ApyAverages; last_indexed_block?: string }
export interface ApiLiquidity { market_liquidity: string; reallocatable_liquidity: string; last_indexed_block?: string }
export interface ApiToken { symbol: string; name?: string | null; decimals: number; logo_uri?: string | null }

const isZero = (a?: string | null) => !a || a.toLowerCase() === ZERO;
/** Base units to a number, only for display and USD. Null when the amount or the decimals are unknown. */
export const units = (raw: string | null | undefined, decimals: number | null | undefined): number | null =>
  raw == null || decimals == null ? null : Number(formatUnits(BigInt(raw), decimals));
const usd = (amount: number | null, price: number | null) => (amount == null || price == null ? null : amount * price);

/** Idle markets (no collateral, no oracle or no IRM) cannot be borrowed from, so they are never shown. */
export const isBorrowable = (m: ApiMarket) => !isZero(m.collateral_token) && !isZero(m.oracle_address) && !isZero(m.irm_address) && !isZero(m.loan_token);

export function buildMorphoRow(
  m: ApiMarket, listed: boolean,
  parts: { state: ApiState | null; apy: ApiApy | null; liq: ApiLiquidity | null },
  tokens: Map<string, ApiToken & { price: number | null }>,
  chainId = ARC_CHAIN_ID,
): MorphoMarket {
  const tok = (a: string): Asset => {
    const t = tokens.get(a.toLowerCase());
    return {
      chainId, address: a, symbol: t?.symbol ?? `${a.slice(0, 6)}…${a.slice(-4)}`, name: t?.name ?? null,
      decimals: t ? t.decimals : null, priceUsd: t?.price ?? null, logoUri: t?.logo_uri || null,
    };
  };
  const loan = tok(m.loan_token);
  const collateral = tok(m.collateral_token);
  const { state, apy, liq } = parts;
  const raw: MorphoRaw = {
    supplyAssets: state?.total_supply_assets ?? null,
    borrowAssets: state?.total_borrow_assets ?? null,
    marketLiquidity: liq?.market_liquidity ?? null,
    reallocatableLiquidity: liq?.reallocatable_liquidity ?? null,
    feeWad: state?.fee_wad ?? null,
    lltvWad: m.lltv_wad,
  };
  const amt = (r: string | null) => usd(units(r, loan.decimals), loan.priceUsd);
  const supplyRaw = raw.supplyAssets == null ? null : BigInt(raw.supplyAssets);
  const missing = [
    !tokens.has(m.loan_token.toLowerCase()) && 'loan token metadata',
    !tokens.has(m.collateral_token.toLowerCase()) && 'collateral token metadata',
    loan.priceUsd == null && 'loan token USD price',
    !state && 'market state',
    !liq && 'liquidity',
    !apy && 'APY averages',
  ].filter((x): x is string => !!x);
  return {
    chainId,
    id: m.market_id,
    listed,
    loan, collateral,
    lltv: Number(formatUnits(BigInt(m.lltv_wad), 18)),
    oracle: m.oracle_address, irm: m.irm_address,
    raw,
    suppliedUsd: amt(raw.supplyAssets), borrowedUsd: amt(raw.borrowAssets),
    liquidityUsd: amt(raw.marketLiquidity), reallocatableUsd: amt(raw.reallocatableLiquidity),
    borrowApy: apy?.borrow_apy_averages?.['6h'] ?? null,
    supplyApy: apy?.supply_apy_averages?.['6h'] ?? null,
    borrowApys: apy?.borrow_apy_averages ?? {},
    supplyApys: apy?.supply_apy_averages ?? {},
    utilization: raw.borrowAssets != null && supplyRaw != null && supplyRaw > 0n ? Number((BigInt(raw.borrowAssets) * 10n ** 18n) / supplyRaw) / 1e18 : null,
    fee: raw.feeWad == null ? null : Number(formatUnits(BigInt(raw.feeWad), 18)),
    blocks: { state: state?.last_indexed_block ?? null, liquidity: liq?.last_indexed_block ?? null, apy: apy?.last_indexed_block ?? null },
    missing,
  };
}

/**
 * Sum of USD values that may be missing. `missing` counts the rows left out, so a total is never
 * presented as complete when it is not; `total` is null when no row had a value.
 */
export function sumUsd(values: (number | null | undefined)[]): { total: number | null; missing: number; count: number } {
  let total: number | null = null, missing = 0;
  for (const v of values) { if (v == null || !Number.isFinite(v)) missing++; else total = (total ?? 0) + v; }
  return { total, missing, count: values.length };
}
/** Highest block among strings (source blocks are decimal strings). */
export const maxBlock = (blocks: (string | null | undefined)[]): string | null =>
  blocks.reduce<string | null>((a, b) => (b == null ? a : a == null || BigInt(b) > BigInt(a) ? b : a), null);

/* ---------- Morpho Blue maths (docs.morpho.org, liquidation and oracle pages) ---------- */
/** Liquidation incentive factor: min(1.15, 1 / (0.3 × LLTV + 0.7)). 86 % LLTV gives about 1.0438. */
export const liquidationIncentive = (lltv: number) => Math.min(1.15, 1 / (0.3 * lltv + 0.7));
/** Oracle price (scale 1e36, adjusted for decimals) as loan tokens per one collateral token. */
export function oracleHumanPrice(raw: string | bigint, loanDecimals: number, collateralDecimals: number): number {
  const p = typeof raw === 'bigint' ? raw : BigInt(raw);
  // price = human × 10^(loanDec − colDec) × 1e36  →  human = price / 10^(36 + loanDec − colDec)
  return Number(formatUnits(p, 36 + loanDecimals - collateralDecimals));
}

/* ---------- Formatting ---------- */
/** 979_350_000 → "979.35M". Small values keep two decimals; dust shows as "<0.01". */
export function compact(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '—';
  const a = Math.abs(n);
  if (a === 0) return '0';
  if (a < 0.01) return '<0.01';
  for (const [v, s] of [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']] as const) if (a >= v) return `${(n / v).toFixed(2)}${s}`;
  return n.toFixed(2);
}
export const compactUsd = (n: number | null | undefined) => {
  const c = compact(n);
  return c === '—' ? c : c.startsWith('<') ? `<$${c.slice(1)}` : `$${c}`;
};
export const pct = (x: number | null | undefined, digits = 2) => (x == null || !Number.isFinite(x) ? '—' : `${(x * 100).toFixed(digits)}%`);
/** Raw base units → compact display ("126.35M"); "—" when the amount or decimals are unknown. */
export const compactRaw = (raw: string | null | undefined, decimals: number | null | undefined) => compact(units(raw, decimals));
/** Raw base units written in full with grouping, for drawers: "126,350,021.46369". */
export function fullRaw(raw: string | null | undefined, decimals: number | null | undefined): string {
  if (raw == null || decimals == null) return '—';
  const [i, f] = formatUnits(BigInt(raw), decimals).split('.');
  return `${BigInt(i).toLocaleString('en-US')}${f ? `.${f}` : ''}`;
}

export type SortDir = 'asc' | 'desc';
/** Sort with nulls last whatever the direction. */
export function sortBy<T>(rows: T[], key: (r: T) => number | null, dir: SortDir): T[] {
  return [...rows].sort((a, b) => {
    const x = key(a), y = key(b);
    if (x == null && y == null) return 0;
    if (x == null) return 1;
    if (y == null) return -1;
    return dir === 'asc' ? x - y : y - x;
  });
}

export const morphoAppUrl = (id: string) => `https://app.morpho.org/arc/market/${id}`;
export const marketSelector = (id: string) => `${ARC_CHAIN_ID}:${id}`;
