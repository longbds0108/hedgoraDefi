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

export interface Asset { symbol: string; logo?: string; address?: string; decimals: number; priceUsd: number | null }

export interface MorphoMarket {
  id: string;
  listed: boolean;
  loan: Asset;
  collateral: Asset;
  /** 0.86 for 86 % */
  lltv: number;
  oracle: string | null;
  irm: string | null;
  /** Token units of the loan asset. */
  borrowed: number;
  liquidity: number;
  supplied: number;
  /** Extra liquidity the Public Allocator can move in from Vault V2s. Not guaranteed. */
  reallocatable: number | null;
  borrowedUsd: number | null;
  liquidityUsd: number | null;
  suppliedUsd: number | null;
  /** Realized 6-hour average, 0.0491 for 4.91 %. Same window as the Morpho app's "(6h)" columns. */
  borrowApy: number | null;
  supplyApy: number | null;
  borrowApys: ApyAverages;
  supplyApys: ApyAverages;
  utilization: number | null;
  /** Protocol fee, 0.1 for 10 %. */
  fee: number | null;
  lastBlock: string | null;
}

/* ---------- Read API shapes (snake_case, integers as strings) ---------- */
export interface ApiMarket { market_id: string; loan_token: string; collateral_token: string; oracle_address: string; irm_address: string; lltv_wad: string }
export interface ApiState { total_supply_assets: string; total_borrow_assets: string; fee_wad: string; last_indexed_block?: string }
export interface ApiApy { supply_apy_averages: ApyAverages; borrow_apy_averages: ApyAverages }
export interface ApiLiquidity { market_liquidity: string; reallocatable_liquidity: string }
export interface ApiToken { symbol: string; decimals: number; logo_uri?: string | null }

const isZero = (a?: string | null) => !a || a.toLowerCase() === ZERO;
/** Base units to a display number. Amounts stay bigint until here, as the Morpho docs ask. */
export const toUnits = (raw: string | null | undefined, decimals: number) => (raw == null ? 0 : Number(formatUnits(BigInt(raw), decimals)));
const usd = (amount: number, price: number | null) => (price == null ? null : amount * price);

/** Idle markets (no collateral, no oracle or no IRM) cannot be borrowed from, so they are never shown. */
export const isBorrowable = (m: ApiMarket) => !isZero(m.collateral_token) && !isZero(m.oracle_address) && !isZero(m.irm_address) && !isZero(m.loan_token);

export function buildMorphoRow(
  m: ApiMarket, listed: boolean,
  parts: { state: ApiState | null; apy: ApiApy | null; liq: ApiLiquidity | null },
  tokens: Map<string, ApiToken & { price: number | null }>,
): MorphoMarket {
  const tok = (a: string): Asset => {
    const t = tokens.get(a.toLowerCase());
    return { symbol: t?.symbol ?? `${a.slice(0, 6)}…`, decimals: t?.decimals ?? 18, logo: t?.logo_uri || undefined, address: a, priceUsd: t?.price ?? null };
  };
  const loan = tok(m.loan_token);
  const collateral = tok(m.collateral_token);
  const { state, apy, liq } = parts;
  const supplied = toUnits(state?.total_supply_assets, loan.decimals);
  const borrowed = toUnits(state?.total_borrow_assets, loan.decimals);
  const liquidity = liq ? toUnits(liq.market_liquidity, loan.decimals) : Math.max(0, supplied - borrowed);
  const supplyRaw = state ? BigInt(state.total_supply_assets) : 0n;
  return {
    id: m.market_id,
    listed,
    loan, collateral,
    lltv: Number(formatUnits(BigInt(m.lltv_wad), 18)),
    oracle: m.oracle_address, irm: m.irm_address,
    borrowed, supplied, liquidity,
    reallocatable: liq ? toUnits(liq.reallocatable_liquidity, loan.decimals) : null,
    borrowedUsd: usd(borrowed, loan.priceUsd), suppliedUsd: usd(supplied, loan.priceUsd), liquidityUsd: usd(liquidity, loan.priceUsd),
    borrowApy: apy?.borrow_apy_averages?.['6h'] ?? null,
    supplyApy: apy?.supply_apy_averages?.['6h'] ?? null,
    borrowApys: apy?.borrow_apy_averages ?? {},
    supplyApys: apy?.supply_apy_averages ?? {},
    utilization: state && supplyRaw > 0n ? Number((BigInt(state.total_borrow_assets) * 10n ** 18n) / supplyRaw) / 1e18 : null,
    fee: state ? Number(formatUnits(BigInt(state.fee_wad), 18)) : null,
    lastBlock: state?.last_indexed_block ?? null,
  };
}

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
