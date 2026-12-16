import { divW, mulW, toNum, w } from '@/lib/risk';

/**
 * The one example position behind every landing block (RiskStudy, PolicyLab, the app preview), so the blocks cannot
 * disagree. Illustrative only: nothing here is read from the chain or shown as the user's own loan.
 */
export const EXAMPLE = {
  quantity: w('0.1'), // cirBTC collateral
  price: 60000, // USD per BTC, used when the live feed cannot be read
  lt: w('0.8'), // liquidation threshold
  startHf: w('1.6'), // the debt is sized so the health factor starts here at any starting price
  trigger: w('1.3'),
  target: w('1.6'),
  maxPerExecution: w('1000'),
  allocation: w('1500'),
  daily: w('1500'),
  freeReserve: w('2500'),
  defaultDrop: 30, // percent
};

/** Debt in WAD that gives `EXAMPLE.startHf` at `price` USD per BTC: quantity × price × LT ÷ startHf. */
export function exampleDebt(price: number): bigint {
  const collateral = mulW(EXAMPLE.quantity, w(String(Math.round(price))));
  return divW(mulW(collateral, EXAMPLE.lt), EXAMPLE.startHf);
}

/** Debt in whole USDC for display. */
export const exampleDebtText = (price: number) => Math.round(toNum(exampleDebt(price))).toLocaleString('en-US');
