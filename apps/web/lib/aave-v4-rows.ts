// Aave V4 rows for /markets: types and pure helpers (no IO), shared by the server reader and the page.
//
// Scope of each figure (aave/aave-v4, src/spoke/interfaces/ISpoke.sol and src/hub/interfaces/IHubBase.sol):
// - Main Spoke reserve: getReserveSuppliedAssets, getReserveTotalDebt. Only what users of this Spoke supplied and owe.
// - Hub asset: getAddedAssets, getAssetTotalOwed, getAssetLiquidity, getAssetDrawnRate. Shared by every Spoke
//   connected to that Hub asset, so it is larger than the Main Spoke figure and must be counted once per Hub asset.
// - The drawn rate is an annual rate in RAY (APR), the base rate before each borrower's risk premium.

/** Aave V4 is read on Arc Mainnet (Main Spoke, Core Hub). */
export const ARC_MAINNET_CHAIN_ID = 5042;
export const RAY = 10n ** 27n;

export interface AaveV4Reserve {
  /** Reserve id on the Main Spoke. */
  reserveId: number;
  /** Underlying token: the identity of the asset. */
  underlying: string;
  /** symbol() of the underlying, null when the read failed. */
  symbol: string | null;
  decimals: number;
  hub: string;
  assetId: number;
  /** Raw base-unit strings; null when that read failed. */
  spoke: { supplied: string | null; debt: string | null };
  hubAsset: { added: string | null; owed: string | null; liquidity: string | null; drawnRateRay: string | null };
  /** Oracle getReservePrice, USD with `priceDecimals` decimals. */
  priceRaw: string | null;
  /** Basis points: 8000 = 80 %. 0 means the reserve cannot back a loan. */
  collateralFactorBps: number | null;
  /** Basis points of the repaid debt value: 10500 = 105 %, a 5 % bonus. */
  maxLiquidationBonusBps: number | null;
}

export interface AaveV4Snapshot {
  chainId: number;
  spoke: string;
  oracle: string;
  priceDecimals: number;
  /** Every figure was read at this block. */
  block: string;
  /** Timestamp of that block, seconds. */
  blockTime: number;
  fetchedAt: number;
  reserves: AaveV4Reserve[];
}

/** Identity of a Hub asset: one liquidity pool, whatever Spoke reaches it. */
export const hubAssetKey = (r: Pick<AaveV4Reserve, 'hub' | 'assetId'>) => `${r.hub.toLowerCase()}:${r.assetId}`;

const toNum = (raw: string | null, decimals: number): number | null => {
  if (raw == null) return null;
  const v = BigInt(raw), base = 10n ** BigInt(decimals);
  return Number(v / base) + Number(v % base) / Number(base);
};

/** USD value of a raw amount at the oracle price; null if either is missing. */
export function reserveUsd(raw: string | null, r: Pick<AaveV4Reserve, 'decimals' | 'priceRaw'>, priceDecimals: number): number | null {
  const amount = toNum(raw, r.decimals), price = toNum(r.priceRaw, priceDecimals);
  return amount == null || price == null ? null : amount * price;
}

/** Hub drawn rate as an annual fraction: 0.0466 for 4.66 % APR. */
export const drawnApr = (rateRay: string | null) => (rateRay == null ? null : Number((BigInt(rateRay) * 10n ** 12n) / RAY) / 1e12);

/**
 * Hub debt / supplied = getAssetTotalOwed ÷ getAddedAssets (drawn + premium debt over everything added, all Spokes).
 * Not Aave's usage ratio: AssetInterestRateStrategy.calculateInterestRate (aave/aave-v4, src/hub) uses
 * drawn ÷ (liquidity + drawn + swept), with premium left out. Null when either input is missing or nothing was added.
 */
export function hubDebtToSupplied(h: AaveV4Reserve['hubAsset']): number | null {
  if (h.owed == null || h.added == null || BigInt(h.added) === 0n) return null;
  return Number((BigInt(h.owed) * 10n ** 12n) / BigInt(h.added)) / 1e12;
}

export interface AaveTotals {
  /** Main Spoke debt, one value per reserve. */
  spokeDebtUsd: { total: number | null; missing: number; count: number };
  /** Hub available liquidity, one value per Hub asset even when several reserves point to it. */
  hubLiquidityUsd: { total: number | null; missing: number; count: number };
}

export function aaveTotals(snap: Pick<AaveV4Snapshot, 'reserves' | 'priceDecimals'>): AaveTotals {
  const add = (acc: AaveTotals['spokeDebtUsd'], v: number | null) => {
    acc.count++;
    if (v == null) acc.missing++; else acc.total = (acc.total ?? 0) + v;
  };
  const out: AaveTotals = { spokeDebtUsd: { total: null, missing: 0, count: 0 }, hubLiquidityUsd: { total: null, missing: 0, count: 0 } };
  const seen = new Set<string>();
  for (const r of snap.reserves) {
    add(out.spokeDebtUsd, reserveUsd(r.spoke.debt, r, snap.priceDecimals));
    const k = hubAssetKey(r);
    if (seen.has(k)) continue;
    seen.add(k);
    add(out.hubLiquidityUsd, reserveUsd(r.hubAsset.liquidity, r, snap.priceDecimals));
  }
  return out;
}
