import { compute, divW, mulW, toNum, w } from '@/lib/risk';

/**
 * The one example loan behind the landing page and the simulator's starting values, so they cannot disagree.
 * Illustrative only: nothing here is read from the chain or shown as the user's own loan.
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
  defaultDrop: 30, // percent
};

/** Debt in WAD that gives `EXAMPLE.startHf` at `price` USD per BTC: quantity × price × LT ÷ startHf. */
export function exampleDebt(price: number): bigint {
  const collateral = mulW(EXAMPLE.quantity, w(String(Math.round(price))));
  return divW(mulW(collateral, EXAMPLE.lt), EXAMPLE.startHf);
}

export interface PathPoint { drop: number; price: number; bare: number; prot: number; debt: number; reserve: number; spent: number; exec: boolean }
export const MAX_DROP = 40;
export const STEPS_PER_PCT = 4;

/** Walks the price down in 0.25 % steps. The policy acts whenever HF ≤ trigger, using the same compute() as the app. */
export function examplePath(base: number): PathPoint[] {
  const out: PathPoint[] = [];
  const debt0 = exampleDebt(base);
  let debt = debt0, allocation = EXAMPLE.allocation, daily = EXAMPLE.daily, spent = 0n;
  for (let i = 0; i <= MAX_DROP * STEPS_PER_PCT; i++) {
    const drop = i / STEPS_PER_PCT;
    const usd = Math.round(base * (1 - drop / 100));
    const price = w(String(usd));
    const bare = compute({ quantity: EXAMPLE.quantity, lt: EXAMPLE.lt, price, debt: debt0, trigger: 0n, target: 0n, allocation: 0n, maxPerExecution: 0n, remainingDaily: 0n }).hf!;
    const r = compute({ quantity: EXAMPLE.quantity, lt: EXAMPLE.lt, price, debt, trigger: EXAMPLE.trigger, target: EXAMPLE.target, allocation, maxPerExecution: EXAMPLE.maxPerExecution, remainingDaily: daily });
    const exec = r.actualRepay > 0n;
    if (exec) { debt = r.postDebt; allocation -= r.actualRepay; daily -= r.actualRepay; spent += r.actualRepay; }
    out.push({ drop, price: usd, bare: toNum(bare), prot: toNum(exec ? r.postHF! : r.hf!), debt: toNum(debt), reserve: toNum(allocation), spent: toNum(spent), exec });
  }
  return out;
}
