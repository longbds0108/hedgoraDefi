// Borrow limit for Hedgora's mock lending markets on Arc Testnet.
// MockLendingMarket.borrow(amount) reverts with InsufficientLiquidity when the market holds less than `amount`
// of the debt token, and with Unhealthy when collateralValue × lt / debt would fall below 1 WAD.
// The form allows the smaller of the two, so neither revert is reachable from a value it accepts.

const WAD = 10n ** 18n;

export interface BorrowInputs {
  /** Collateral value in debt-token base units (MockLendingMarket.collateralValue). */
  collateralValue: bigint;
  /** Liquidation threshold, WAD (0.8e18 = 80 %). */
  lt: bigint;
  /** Current debt in debt-token base units. */
  debt: bigint;
  /** Debt-token balance held by the market: what it can lend right now. */
  liquidity: bigint;
}

export interface BorrowLimit {
  /** Extra debt the collateral allows before health factor 1.00. */
  byCollateral: bigint;
  liquidity: bigint;
  /** min(byCollateral, liquidity) */
  available: bigint;
  /** Which bound sets `available`. Liquidity wins a tie: that is the one that can move under the user. */
  limitedBy: 'collateral' | 'liquidity';
}

/** Same integer maths as MockLendingMarket._healthy: debt' ≤ floor(collateralValue × lt / WAD). */
export function borrowLimit({ collateralValue, lt, debt, liquidity }: BorrowInputs): BorrowLimit {
  const cap = (collateralValue * lt) / WAD;
  const byCollateral = cap > debt ? cap - debt : 0n;
  const liq = liquidity > 0n ? liquidity : 0n;
  return liq <= byCollateral
    ? { byCollateral, liquidity: liq, available: liq, limitedBy: 'liquidity' }
    : { byCollateral, liquidity: liq, available: byCollateral, limitedBy: 'collateral' };
}

/**
 * An amount written out exactly, so the shown limit, the Max fill and the block message all name the same value:
 * every significant decimal is kept (1.589034, not 1.58), trailing zeros are dropped down to `minDp` (1.00, 38,605.20),
 * and the integer part is grouped. Strip the commas and it parses back to `x`.
 */
export function exactAmount(x: bigint, decimals: number, minDp = 2): string {
  const neg = x < 0n;
  const v = neg ? -x : x;
  const base = 10n ** BigInt(decimals);
  const int = (v / base).toLocaleString('en-US');
  let frac = decimals ? (v % base).toString().padStart(decimals, '0').replace(/0+$/, '') : '';
  if (frac.length < minDp) frac = frac.padEnd(Math.min(minDp, Math.max(decimals, frac.length)), '0');
  return `${neg ? '−' : ''}${int}${frac ? '.' + frac : ''}`;
}

/** Label of the Borrow transaction step, written from the exact amount passed to borrow() and the debt token's unit. */
export function borrowStepLabel(amount: bigint, debt: { symbol: string; decimals: number }): string {
  return `Borrow ${exactAmount(amount, debt.decimals)} ${debt.symbol}`;
}

export type BorrowBlock ={ reason: 'liquidity' | 'collateral'; message: string };

/** Why `amount` cannot be borrowed, or null when the contract would accept it. `fmt` renders an amount with its symbol. */
export function borrowBlock(amount: bigint, limit: BorrowLimit, fmt: (x: bigint) => string): BorrowBlock | null {
  if (amount <= limit.available) return null;
  // Name the bound that is actually exceeded; when both are, the tighter one.
  const overLiquidity = amount > limit.liquidity;
  const overCollateral = amount > limit.byCollateral;
  const reason: BorrowBlock['reason'] = overLiquidity && overCollateral ? limit.limitedBy : overLiquidity ? 'liquidity' : 'collateral';
  return reason === 'liquidity'
    ? { reason, message: limit.liquidity === 0n ? 'The market has no liquidity to lend right now.' : `The market can lend only ${fmt(limit.liquidity)} right now.` }
    : { reason, message: limit.byCollateral === 0n ? 'Your collateral does not support more debt: the position is at health factor 1.00.' : `Your collateral supports at most ${fmt(limit.byCollateral)} more before health factor 1.00.` };
}
