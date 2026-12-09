/**
 * Pure maths for Morpho positions read through the Hedgora adapter. No I/O, so it is unit-tested in tests/morpho.test.ts.
 */

/** Hedgora health factor, WAD: collateralValue * lt / debt. Same ratio Morpho checks for liquidation. null when there is no debt. */
export function morphoHealthFactor(collateralValue: bigint, lt: bigint, debt: bigint): bigint | null {
  if (debt === 0n) return null;
  return (collateralValue * lt) / debt;
}

/** Lending capacity from the stored market totals (interest not accrued, so a lower bound). Never negative. */
export function morphoLiquidity(totalSupplyAssets: bigint, totalBorrowAssets: bigint): bigint {
  return totalSupplyAssets > totalBorrowAssets ? totalSupplyAssets - totalBorrowAssets : 0n;
}
