// Testnet mock market (contracts/src/mocks/MockLendingMarket.sol): interest and liquidation maths, same integer
// arithmetic and rounding as the contract. The contract stays the authority: every liquidation is simulated first.

const WAD = 10n ** 18n;
export const CLOSE_FACTOR = 5n * 10n ** 17n; // 50 % of the debt per liquidation
export const LIQUIDATION_BONUS = 5n * 10n ** 16n; // 5 % extra collateral value
export const SECONDS_PER_YEAR = 365n * 24n * 3600n;

const ceilDiv = (a: bigint, b: bigint) => (a === 0n ? 0n : (a - 1n) / b + 1n);

/** Simple-interest rate a year, in basis points, from the market's per-second WAD rate, rounded to the nearest bp
 *  (the per-second rate is itself rounded down on chain, so 10 % stored reads back as 999.99… bps). */
export const aprBps = (ratePerSecond: bigint) => (ratePerSecond * SECONDS_PER_YEAR * 10_000n + WAD / 2n) / WAD;

/** "10.00 % a year" from the per-second rate. */
export function aprText(ratePerSecond: bigint): string {
  const bps = aprBps(ratePerSecond);
  return `${(bps / 100n).toString()}.${(bps % 100n).toString().padStart(2, '0')} % a year`;
}

export interface LiquidationInput {
  debt: bigint; // debt-token base units, interest included
  collateral: bigint; // collateral-token base units held by the position
  price: bigint; // feed answer
  feedDecimals: number;
  collateralDecimals: number;
  debtDecimals: number;
}

/** Most debt one liquidation may repay: debt × CLOSE_FACTOR, rounded up. */
export const maxLiquidation = (debt: bigint) => ceilDiv(debt * CLOSE_FACTOR, WAD);

/** Collateral the liquidator receives for `repay`: value × 1.05 at the feed price, rounded down, capped at the position. */
export function seizedFor(repay: bigint, x: LiquidationInput): bigint {
  if (x.price <= 0n) return 0n;
  const value = (repay * (WAD + LIQUIDATION_BONUS)) / WAD;
  const den = 10n ** BigInt(x.collateralDecimals + x.feedDecimals);
  const num = 10n ** BigInt(x.debtDecimals);
  const seized = (value * den) / (x.price * num);
  return seized > x.collateral ? x.collateral : seized;
}
