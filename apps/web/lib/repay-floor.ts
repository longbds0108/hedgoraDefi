/**
 * Contract v4 does not send a repayment under 2.00 unless it clears the loan (Skip.RepayTooSmall). On a small loan the
 * repayment a trigger asks for can be under that, so protection starts at a lower price than the trigger says. These
 * helpers say from which health factor a repayment is sent, and which target or debt avoids the gap.
 */
import { PRESETS, WAD, minMaxPerExecution, previewLocal, priceAt, sizeSkip, type LoanState, type PreviewFigures, type Terms } from './presets.ts';
import { defaultTipMax, splitBudget } from './tip.ts';

const STEP = WAD / 100n; // targets are offered to the cent
const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;

/** Debt from which every preset's first repayment reaches 2.00, rounded up to the next cent plus one for rounding. */
export function minDebtForPresets(decimals: number): bigint {
  const floor = minMaxPerExecution(decimals), cent = 10n ** BigInt(decimals - 2);
  const need = Object.values(PRESETS).map((p) => ceilDiv(floor * p.target, p.target - p.trigger));
  return (need.reduce((a, b) => (a > b ? a : b)) / cent + 1n) * cent;
}

/** Health factor at and below which a repayment up to `target` is at least 2.00. Null when the debt is 2.00 or less. */
export function firstRepayHf(debt: bigint, target: bigint, decimals: number): bigint | null {
  const floor = minMaxPerExecution(decimals);
  return debt > floor ? (target * (debt - floor)) / debt : null;
}

/** Lowest target, in steps of 0.01, whose repayment at `startHf` is at least 2.00. Null when none up to 10.00 is. */
export function minTargetFor(debt: bigint, startHf: bigint, decimals: number): bigint | null {
  const floor = minMaxPerExecution(decimals);
  if (debt <= floor + 1n) return null;
  // One base unit of margin: the contract floors the debt it aims for, and interest moves the debt a little.
  const t = ceilDiv(ceilDiv(startHf * debt, debt - floor - 1n), STEP) * STEP;
  return t <= 10n * WAD ? t : null;
}

/**
 * True when only the 24-hour limit stands in the way: the funds and the limit per repayment allow a repayment the contract
 * accepts, but what is left of the daily limit does not (nothing, or under 2.00 without clearing the loan).
 */
export function limitBlocksToday(debt: bigint, t: Pick<Terms, 'maxPerExecution' | 'dailyLimit' | 'tipBps' | 'tipMax'>, allocation: bigint, remainingDaily: bigint, decimals: number): boolean {
  if (debt === 0n) return false;
  const sends = (daily: bigint) => {
    const budget = [allocation, t.maxPerExecution, daily].reduce((a, b) => (a < b ? a : b));
    return sizeSkip(splitBudget(debt, budget, t.tipBps, t.tipMax).amount, debt, decimals) === 'None';
  };
  return sends(t.dailyLimit) && !sends(remainingDaily);
}

/** The daily limit is a rolling 24-hour window: repayments of the last 24 hours count, and each frees up as it ages out. */
export const ROLLING_LIMIT_NOTE = 'Repayments from the last 24 hours count against the limit; it frees up as they age out.';

export interface Reach {
  pv: PreviewFigures;
  /** Why no repayment is sent at the trigger: the levels ask for under 2.00, or the funds and limits allow under 2.00. */
  tooSmall: 'levels' | 'funds' | null;
  /** With tooSmall 'levels': the health factor and price where repayments really start. Null: not before liquidation. */
  startHf: bigint | null;
  startPrice: bigint | null;
}

/** What a policy does at its trigger, and where it really starts when the repayment there would be under 2.00. */
export function policyReach(loan: LoanState & { price: bigint }, terms: Terms, allocation: bigint, decimals: number): Reach {
  const pv = previewLocal(loan, terms, allocation, decimals);
  if (pv.skipAtTrigger !== 'RepayTooSmall') return { pv, tooSmall: null, startHf: null, startPrice: null };
  const big = 10n ** BigInt(decimals + 12);
  const open = previewLocal(loan, { ...terms, maxPerExecution: big, dailyLimit: big, tipMax: defaultTipMax(big) }, big, decimals);
  if (open.skipAtTrigger !== 'RepayTooSmall') return { pv, tooSmall: 'funds', startHf: null, startPrice: null };
  const hf = firstRepayHf(loan.debt, terms.target, decimals);
  const startHf = hf !== null && hf > WAD ? hf : null;
  return { pv, tooSmall: 'levels', startHf, startPrice: startHf === null || pv.hf === 0n ? null : priceAt(loan.price, (startHf * WAD) / pv.hf) };
}
