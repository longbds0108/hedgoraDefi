/**
 * Hedgora Risk Engine (Blueprint §4) — deterministic, integer fixed-point (WAD = 1e18).
 * Single-collateral illustrative model; real adapters must follow the protocol's own risk math.
 */
import { formatUnits, parseUnits } from 'viem';

export const WAD = 10n ** 18n;
export const mulW = (a: bigint, b: bigint) => (a * b) / WAD;
export const divW = (a: bigint, b: bigint) => (a * WAD) / b;
const min = (...xs: bigint[]) => xs.reduce((m, x) => (x < m ? x : m));
const max = (a: bigint, b: bigint) => (a > b ? a : b);

/** Parse a user-typed decimal string to WAD. Returns null for empty/invalid/negative. */
export function toWad(input: string | number): bigint | null {
  const s = String(input).trim().replace(/,/g, '');
  if (!/^\d*\.?\d+$|^\d+\.$/.test(s)) return null;
  try {
    return parseUnits(s.endsWith('.') ? s.slice(0, -1) : s, 18);
  } catch {
    return null;
  }
}
export const w = (s: string | number) => toWad(s) ?? 0n;
export const toNum = (x: bigint) => Number(formatUnits(x, 18)); // display/plotting only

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
    return { collateralValue, adjustedCollateral, hf: null, ltv: null, triggered: false, desiredRepay: 0n, actualRepay: 0n, limitedBy: null, postDebt: 0n, postHF: null, liquidationPrice, state: 'no-debt' };
  }
  const hf = (cv * i.lt) / debt;
  const ltv = cv > 0n ? divW(debt, cv) : null;
  const triggered = hf <= i.trigger;

  let desired = 0n;
  let actual = 0n;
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
    actual = min(...caps.map((c) => c[0]));
    limitedBy = caps.find((c) => c[0] === actual)![1];
  }
  const post = debt - actual;
  const postHF = post > 0n ? (cv * i.lt) / post : null;

  let state: ProtectionState = 'healthy';
  if (hf < WAD) state = 'liquidatable';
  else if (triggered) state = actual === 0n ? 'insufficient' : limitedBy === 'target' || limitedBy === 'debt' ? 'full' : 'partial';

  return { collateralValue, adjustedCollateral, hf, ltv, triggered, desiredRepay: up(desired), actualRepay: up(actual), limitedBy, postDebt: up(post), postHF, liquidationPrice, state };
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
export const fmtUsdc = (x: bigint, dp = 0) => `${fmtFixed(x, dp)} USDC`;
export const fmtAmt = (x: bigint, dp = 0) => fmtFixed(x, dp);
/** Money in a position's quote currency: USDC-quoted → $, EURC-quoted → €. */
export const fmtMoney = (x: bigint, quote: string, dp = 0) => `${quote === 'EURC' ? '€' : '$'}${fmtFixed(x, dp)}`;
export const fmtHf = (x: bigint | null) => (x === null ? '∞' : toNum(x) >= 100 ? '>99' : fmtFixed(x, 2));
export const fmtPct = (x: bigint | null, dp = 1) => (x === null ? '—' : `${fmtFixed(x * 100n, dp)}%`);

export type RiskTier = 'safe' | 'watch' | 'risk' | 'critical' | 'none';
export function riskTier(hf: bigint | null, trigger = w('1.3')): RiskTier {
  if (hf === null) return 'none';
  if (hf < w('1.05')) return 'critical';
  if (hf <= trigger) return 'risk';
  if (hf <= trigger + w('0.2')) return 'watch';
  return 'safe';
}
