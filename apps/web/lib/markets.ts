// Market rows for /markets. Pure helpers, kept apart from the page so they can be tested.

export const MORPHO_API = 'https://api.morpho.org/graphql';

export const MORPHO_ARC_QUERY = `{ markets(first: 200, where: { chainId_in: [5042] }) { items {
  marketId listed lltv irmAddress oracle { address }
  loanAsset { symbol decimals logoURI address } collateralAsset { symbol decimals logoURI address }
  state { supplyAssets borrowAssets liquidityAssets supplyAssetsUsd borrowAssetsUsd liquidityAssetsUsd supplyApy borrowApy utilization }
} } }`;

export interface Asset { symbol: string; logo?: string; address?: string; decimals: number }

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
  borrowedUsd: number | null;
  liquidityUsd: number | null;
  suppliedUsd: number | null;
  /** 0.0491 for 4.91 % */
  borrowApy: number | null;
  supplyApy: number | null;
  utilization: number | null;
}

const num = (x: unknown): number | null => (x == null || x === '' ? null : Number(x));
const units = (x: unknown, decimals: number) => {
  if (x == null) return 0;
  try { return Number(BigInt(String(x).split('.')[0])) / 10 ** decimals; } catch { return Number(x) / 10 ** decimals; }
};
const asset = (a: any): Asset => ({ symbol: a?.symbol ?? 'Unknown', logo: a?.logoURI || undefined, address: a?.address, decimals: Number(a?.decimals ?? 18) });

/** Turn Morpho API items into rows. Idle markets (no collateral or no oracle) are dropped: nobody can borrow there. */
export function normalizeMorpho(items: any[]): MorphoMarket[] {
  return items
    .filter((m) => m?.collateralAsset && m?.oracle?.address && m?.state && m?.loanAsset?.symbol !== 'UNKNOWN')
    .map((m) => {
      const loan = asset(m.loanAsset);
      const s = m.state;
      return {
        id: m.marketId,
        listed: Boolean(m.listed),
        loan,
        collateral: asset(m.collateralAsset),
        lltv: m.lltv != null ? Number(m.lltv) / 1e18 : 0,
        oracle: m.oracle?.address ?? null,
        irm: m.irmAddress ?? null,
        borrowed: units(s.borrowAssets, loan.decimals),
        liquidity: units(s.liquidityAssets, loan.decimals),
        supplied: units(s.supplyAssets, loan.decimals),
        borrowedUsd: num(s.borrowAssetsUsd),
        liquidityUsd: num(s.liquidityAssetsUsd),
        suppliedUsd: num(s.supplyAssetsUsd),
        borrowApy: num(s.borrowApy),
        supplyApy: num(s.supplyApy),
        utilization: num(s.utilization),
      };
    });
}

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
