/**
 * Hedgora Risk Engine (Blueprint §4) — deterministic, integer fixed-point (WAD = 1e18).
 * Single-collateral illustrative model; real adapters must follow the protocol's own risk math.
 */
import { formatUnits, parseUnits } from 'viem';
import { normalizeDecimal } from './decimal.ts';

export const WAD = 10n ** 18n;
export const mulW = (a: bigint, b: bigint) => (a * b) / WAD;
export const divW = (a: bigint, b: bigint) => (a * WAD) / b;
const min = (...xs: bigint[]) => xs.reduce((m, x) => (x < m ? x : m));
const max = (a: bigint, b: bigint) => (a > b ? a : b);

/** Parse a user-typed decimal string to WAD (commas: lib/decimal.ts). Returns null for empty/invalid/negative. */
export function toWad(input: string | number): bigint | null {
  const s = normalizeDecimal(String(input));
  if (s === null || !/^\d*\.?\d+$|^\d+\.$/.test(s)) return null;
  try {
    return parseUnits(s.endsWith('.') ? s.slice(0, -1) : s, 18);
  } catch {
    return null;
  }
}
export const w = (s: string | number) => toWad(s) ?? 0n;
export const toNum = (x: bigint) => Number(formatUnits(x, 18)); // display/plotting only

/**
 * ProtectionManager v2 split of one execution's budget between repayment and executor tip.
 * budget = min(allocation, maxPerExecution, remainingDaily); amount = min(desired, debt, budget);
 * tip = min(amount * tipBps / 10_000, tipMax); if amount + tip > budget, amount = budget - tip(budget).
 * All values in the same unit (token base units, or WAD consistently).
 */
export function splitBudget(desired: bigint, debt: bigint, budget: bigint, tipBps: number, tipMax: bigint): { amount: bigint; tip: bigint } {
  const tipOf = (x: bigint) => (tipBps === 0 || tipMax === 0n ? 0n : min((x * BigInt(tipBps)) / 10_000n, tipMax));
  let amount = min(desired, debt, budget);
  let tip = tipOf(amount);
  if (amount + tip > budget) { amount = budget - tipOf(budget); tip = tipOf(amount); }
  return { amount, tip: amount === 0n ? 0n : tip };
}

export interface RiskInputs {
  quantity: bigint;        // collateral units
  price: bigint;           // USD per unit
  debt: bigint;            // debt asset (USDC or EURC); price must be quoted in the same unit
  lt: bigint;              // liquidation threshold, fraction (0.8 = 0.8e18)
  trigger: bigint;         // HF trigger
  target: bigint;          // HF target
  allocation: bigint;      // reserve of the same asset allocated to the policy
  maxPerExecution: bigint;
  remainingDaily: bigint;
  /** Optional executor tip (v2), basis points and absolute cap (WAD). */
  tipBps?: number;
  tipMax?: bigint;
}

export type LimitReason = 'target' | 'debt' | 'allocation' | 'per-execution' | 'daily';
export type ProtectionState =
  | 'no-debt'
  | 'healthy'
  | 'full'           // triggered, target reachable within limits
  | 'partial'        // triggered, limits clamp repay below target
  | 'insufficient'   // triggered, nothing can be repaid
  | 'liquidatable';  // HF already below 1.00

export interface RiskResult {
  collateralValue: bigint;
  adjustedCollateral: bigint;
  hf: bigint | null;
  ltv: bigint | null;
  triggered: boolean;
  desiredRepay: bigint;
  actualRepay: bigint;
  tip: bigint;
  limitedBy: LimitReason | null;
  postDebt: bigint;
  postHF: bigint | null;
  liquidationPrice: bigint | null;
  state: ProtectionState;
}

/**
 * Same arithmetic and rounding as ProtectionManager._quote and MockLendingMarket:
 * amounts live in debt-token base units (`debtDecimals`, 6 for USDC/EURC), collateral value is truncated
 * to that unit, HF = value * lt / debt (WAD), desired = debt - floor(value * lt / target).
 * Inputs and outputs stay WAD for display; only the internal maths is quantised.
 */
export function compute(i: RiskInputs, debtDecimals = 6): RiskResult {
  const Q = 10n ** BigInt(18 - debtDecimals);
  const up = (x: bigint) => x * Q;
  const cv = mulW(i.quantity, i.price) / Q; // base units, truncated like the market
  const debt = i.debt / Q;
  const collateralValue = up(cv);
  const adjustedCollateral = mulW(collateralValue, i.lt);
  const denomLiq = mulW(i.quantity, i.lt);
  const liquidationPrice = i.debt > 0n && denomLiq > 0n ? divW(i.debt, denomLiq) : null;

  if (debt === 0n) {
    return { collateralValue, adjustedCollateral, hf: null, ltv: null, triggered: false, desiredRepay: 0n, actualRepay: 0n, tip: 0n, limitedBy: null, postDebt: 0n, postHF: null, liquidationPrice, state: 'no-debt' };
  }
  const hf = (cv * i.lt) / debt;
  const ltv = cv > 0n ? divW(debt, cv) : null;
  const triggered = hf <= i.trigger;

  let desired = 0n;
  let actual = 0n;
  let tip = 0n;
  let limitedBy: LimitReason | null = null;
  if (triggered && i.target > 0n) {
    const maxDebtAtTarget = (cv * i.lt) / i.target;
    desired = debt > maxDebtAtTarget ? debt - maxDebtAtTarget : 0n;
    const caps: [bigint, LimitReason][] = [
      [desired, 'target'],
      [debt, 'debt'],
      [i.allocation / Q, 'allocation'],
      [i.maxPerExecution / Q, 'per-execution'],
      [i.remainingDaily / Q, 'daily'],
    ];
    const budget = min(caps[2][0], caps[3][0], caps[4][0]);
    const split = splitBudget(desired, debt, budget, i.tipBps ?? 0, (i.tipMax ?? 0n) / Q);
    actual = split.amount;
    tip = split.tip;
    limitedBy = caps.find((c) => c[0] === min(desired, debt, budget))![1];
  }
  const post = debt - actual;
  const postHF = post > 0n ? (cv * i.lt) / post : null;

  let state: ProtectionState = 'healthy';
  if (hf < WAD) state = 'liquidatable';
  else if (triggered) state = actual === 0n ? 'insufficient' : limitedBy === 'target' || limitedBy === 'debt' ? 'full' : 'partial';

  return { collateralValue, adjustedCollateral, hf, ltv, triggered, desiredRepay: up(desired), actualRepay: up(actual), tip: up(tip), limitedBy, postDebt: up(post), postHF, liquidationPrice, state };
}

/** HF for an arbitrary price (plotting). */
export function hfAtPrice(i: Pick<RiskInputs, 'quantity' | 'lt' | 'debt'>, price: bigint): bigint | null {
  if (i.debt === 0n) return null;
  return divW(mulW(mulW(i.quantity, price), i.lt), i.debt);
}

export interface PolicyLimits { trigger: bigint; target: bigint; maxPerExecution: bigint; dailyLimit: bigint; allocation: bigint; freeReserve: bigint; }
export function validatePolicy(p: PolicyLimits): Partial<Record<keyof PolicyLimits, string>> {
  const e: Partial<Record<keyof PolicyLimits, string>> = {};
  if (p.trigger <= WAD) e.trigger = 'Trigger must be above 1.00 — at 1.00 the position is already liquidatable.';
  if (p.target <= p.trigger) e.target = 'Target must be higher than the trigger.';
  if (p.target > 10n * WAD) e.target = 'Target above 10.00 is refused by the contract (MAX_TARGET).';
  if (p.maxPerExecution <= 0n) e.maxPerExecution = 'Must be greater than 0.';
  if (p.dailyLimit <= 0n) e.dailyLimit = 'Must be greater than 0.';
  else if (p.dailyLimit < p.maxPerExecution) e.dailyLimit = 'Daily limit cannot be lower than the per-execution limit.';
  if (p.allocation <= 0n) e.allocation = 'Allocate at least some reserve.';
  else if (p.allocation > p.freeReserve) e.allocation = 'Exceeds free reserve balance — funds cannot be double-allocated.';
  return e;
}

/* ---------- formatting ---------- */
function fmtFixed(x: bigint, dp: number) {
  const n = toNum(x);
  return n.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
}
export const fmtUsd = (x: bigint, dp = 0) => `$${fmtFixed(x, dp)}`;
export const fmtAmt = (x: bigint, dp = 0) => fmtFixed(x, dp);
/** Money in a position's quote currency: USDC-quoted → $, EURC-quoted → €. */
export const fmtMoney = (x: bigint, quote: string, dp = 0) => `${quote === 'EURC' ? '€' : '$'}${fmtFixed(x, dp)}`;
/**
 * Cut to two decimals, not rounded: 0.999 must not read as 1.00, nor 1.297 as a 1.30 trigger not yet reached.
 * From 1.00 up, 0.0001 of slack hides integer truncation and a moment's interest (a target of 1.60 read back as 1.59999).
 */
export const fmtHf = (x: bigint | null) => {
  if (x === null) return '∞';
  const v = x >= WAD ? x + WAD / 10_000n : x;
  return v >= 100n * WAD ? '>99' : toNum(v - (v % (WAD / 100n))).toFixed(2);
};
export const fmtPct = (x: bigint | null, dp = 1) => (x === null ? '—' : `${fmtFixed(x * 100n, dp)}%`);

export type RiskTier = 'safe' | 'watch' | 'risk' | 'critical' | 'none';
export function riskTier(hf: bigint | null, trigger = w('1.3')): RiskTier {
  if (hf === null) return 'none';
  if (hf < w('1.05')) return 'critical';
  if (hf <= trigger) return 'risk';
  if (hf <= trigger + w('0.2')) return 'watch';
  return 'safe';
}
