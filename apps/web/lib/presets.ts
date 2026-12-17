/**
 * Policy form limits and defaults that the UI enforces on top of the contract.
 *
 * Why a floor on "Max per repayment": the contract pays the executor
 *   tip = min(max(amount × tipBps / 10_000, MIN_TIP), tipMax, amount)
 * with MIN_TIP = 0.01 (lib/tip.ts). Below 2.00 the 0.01 floor is more than 0.5 % of the repayment, and for a
 * repayment of 0.01 or less the tip equals the whole repayment. Contract v4 enforces the floor: createPolicy and
 * updatePolicy refuse maxPerExecution < 2.00 (minRepay), and a repayment under 2.00 that would not clear the debt is
 * skipped (Skip.RepayTooSmall). The form refuses a smaller limit first, and the app warns when a policy's funds fall
 * under the floor, because such a policy can no longer repay.
 *
 * Imports carry the .ts extension so `node --test` can load this file (tests/presets.test.ts).
 */
import { DEFAULT_TIP_BPS, DEFAULT_TIP_MAX_6DP, MIN_TIP_6DP, defaultTipMax, tipFor } from './tip.ts';

/** Smallest "Max per repayment" the form accepts, in whole tokens (USDC and EURC). */
export const MIN_MAX_PER_EXECUTION_DISPLAY = '2.00';
/** The same floor in base units: 2 × 10^decimals. */
export function minMaxPerExecution(decimals: number): bigint {
  return 2n * 10n ** BigInt(decimals);
}
/** For 6-dp tokens (USDC, EURC on Arc): 2_000_000. */
export const MIN_MAX_PER_EXECUTION = minMaxPerExecution(6);

export const MAX_PER_EXECUTION_TOO_LOW =
  `At least ${MIN_MAX_PER_EXECUTION_DISPLAY}: the contract does not send a smaller repayment.`;

/**
 * Smallest budget (max per repayment, protection funds) that still leaves a 2.00 repayment once the tip is taken out:
 * the contract sizes amount + tip <= budget, so a budget of exactly 2.00 with a tip repays 1.99, which v4 refuses
 * (Skip.RepayTooSmall) unless it clears the loan. Rounded up to the cent: 2.01 with the default tip, 2.00 with none.
 */
export function minRepayBudget(decimals: number, tipBps: number = DEFAULT_TIP_BPS, tipMax: bigint = DEFAULT_TIP_MAX_6DP): bigint {
  const floor = minMaxPerExecution(decimals);
  const step = 10n ** BigInt(Math.max(0, decimals - 2));
  let b = floor;
  while (b - tipFor(b, tipBps, tipMax) < floor) b += step;
  return b;
}

/** A base-unit amount as a plain 2-decimal string (rounded down), for form messages. */
const twoDp = (x: bigint, decimals: number) => {
  const c = x / 10n ** BigInt(Math.max(0, decimals - 2));
  return `${c / 100n}.${(c % 100n).toString().padStart(2, '0')}`;
};

/** Message when "Max per repayment" meets the contract floor but the tip would take the repayment under it. */
export const maxPerBelowBudget = (need: bigint, decimals: number) =>
  `At least ${twoDp(need, decimals)}: the fee comes out of each repayment, and the repayment itself must be at least ${MIN_MAX_PER_EXECUTION_DISPLAY}.`;

/**
 * Form check for "Max per repayment". `maxPer` is in base units; null means the field does not parse. With the tip
 * terms, also refuses a limit whose repayment would fall under 2.00 once the tip is taken out (minRepayBudget).
 */
export function maxPerExecutionError(maxPer: bigint | null, decimals: number, tip?: { tipBps: number; tipMax: bigint }): string | null {
  if (maxPer === null || maxPer === 0n) return 'Enter an amount above zero';
  if (tip) {
    const need = minRepayBudget(decimals, tip.tipBps, tip.tipMax);
    if (maxPer < need && need > minMaxPerExecution(decimals)) return maxPerBelowBudget(need, decimals);
  }
  return maxPer < minMaxPerExecution(decimals) ? MAX_PER_EXECUTION_TOO_LOW : null;
}

/**
 * Protection funds are "almost empty" when what is left could not pay one 2.00 repayment plus its tip (with the
 * policy's tip terms when given, the default tip otherwise). Zero is included: the policy can then repay nothing.
 */
export function fundsAlmostEmpty(remaining: bigint, decimals: number, tip?: { tipBps: number; tipMax: bigint }): boolean {
  return remaining < minRepayBudget(decimals, tip?.tipBps, tip?.tipMax);
}

export const FUNDS_ALMOST_EMPTY = 'Protection funds are almost empty';

/** The floor's share of a repayment, in basis points (rounded up): 50 at 2.00, 100 at 1.00. */
export function minTipShareBps(amount: bigint): bigint {
  if (amount === 0n) return 10_000n;
  return (MIN_TIP_6DP * 10_000n + amount - 1n) / amount;
}

/* ------------------------------------------------------------------------------------------------------------------
 * "Protect this loan": presets, defaults and price figures.
 *
 * Prices on screen come from the contract's previewPolicy (read on chain). previewLocal below mirrors it exactly, in
 * BigInt, so pages can show the same figures for policies that already exist without extra RPC calls; the test in
 * tests/preview-onchain.test.ts compares the two on real Arc Testnet positions.
 * ---------------------------------------------------------------------------------------------------------------- */
export const WAD = 10n ** 18n;
const wad = (s: string) => {
  const [i, f = ''] = s.split('.');
  return BigInt(i) * WAD + BigInt((f + '0'.repeat(18)).slice(0, 18));
};

export type PresetKey = 'safe' | 'balanced' | 'minimal';
export interface Preset { key: PresetKey; name: string; trigger: bigint; target: bigint; line: string }
/** Starting points, not advice: trigger and target health factors (WAD). Balanced is the default. */
export const PRESETS: Record<PresetKey, Preset> = {
  safe: { key: 'safe', name: 'Safe', trigger: wad('1.50'), target: wad('1.80'), line: 'Acts early and repays more each time' },
  balanced: { key: 'balanced', name: 'Balanced', trigger: wad('1.30'), target: wad('1.60'), line: 'The usual choice' },
  minimal: { key: 'minimal', name: 'Minimal', trigger: wad('1.15'), target: wad('1.40'), line: 'Acts late and repays less' },
};
export const DEFAULT_PRESET: PresetKey = 'balanced';
export const PRESET_NOTE = 'Presets are starting points, not financial advice.';

/** Defaults the form fills in (Advanced shows and lets the user change each one). */
export const DEFAULT_COOLDOWN_SEC = 60;
export const DEFAULT_EXPIRY_DAYS = 90;
/** Left in the wallet for gas when the debt is USDC (USDC is Arc's gas token): 0.10. */
export const GAS_RESERVE_6DP = 100_000n;

export interface LoanState { debt: bigint; collateralValue: bigint; lt: bigint }
export interface Terms { trigger: bigint; target: bigint; maxPerExecution: bigint; dailyLimit: bigint; tipBps: number; tipMax: bigint }
export interface PreviewFigures {
  hf: bigint; triggerPriceRatio: bigint; liquidationPriceRatio: bigint; repayAtTrigger: bigint; tipAtTrigger: bigint;
  hfAfter: bigint; liquidationPriceRatioAfter: bigint;
  /** v4: why nothing would be repaid at the trigger ('None' when a repayment would be sent). */
  skipAtTrigger: 'None' | 'NothingToRepay' | 'RepayTooSmall';
}
export const MAX_UINT = 2n ** 256n - 1n;
const min = (a: bigint, b: bigint) => (a < b ? a : b);
const mulDiv = (a: bigint, b: bigint, c: bigint) => (a * b) / c;

/** ProtectionManager._size: repayment and tip for a state and a budget. */
export function sizeRepayment(debt: bigint, collateralValue: bigint, lt: bigint, target: bigint, budget: bigint, tipBps: number, tipMax: bigint) {
  const maxDebtAtTarget = (collateralValue * lt) / target;
  const desired = debt > maxDebtAtTarget ? debt - maxDebtAtTarget : 0n;
  let amount = min(min(desired, debt), budget);
  let tip = tipFor(amount, tipBps, tipMax);
  if (amount + tip > budget) {
    amount = budget - tipFor(budget, tipBps, tipMax);
    tip = tipFor(amount, tipBps, tipMax);
  }
  if (amount === 0n) tip = 0n;
  return { desired, amount, tip };
}

/** ProtectionManager._sizeSkip (v4): NothingToRepay for 0; RepayTooSmall under 2 whole units unless it clears the debt. */
export function sizeSkip(amount: bigint, debt: bigint, decimals: number): PreviewFigures['skipAtTrigger'] {
  if (amount === 0n) return 'NothingToRepay';
  if (amount < debt && amount < minMaxPerExecution(decimals)) return 'RepayTooSmall';
  return 'None';
}

/** ProtectionManager.previewPolicy (v4), without the parameter validation (the form validates first). */
export function previewLocal(s: LoanState, t: Terms, allocation: bigint, decimals = 6): PreviewFigures {
  const hf = s.debt === 0n ? MAX_UINT : (s.collateralValue * s.lt) / s.debt;
  const cvLt = s.collateralValue * s.lt;
  const zero = { hf, triggerPriceRatio: 0n, liquidationPriceRatio: 0n, repayAtTrigger: 0n, tipAtTrigger: 0n, hfAfter: 0n, liquidationPriceRatioAfter: 0n, skipAtTrigger: 'None' as const };
  if (s.debt === 0n || cvLt === 0n) return zero;
  const triggerPriceRatio = mulDiv(t.trigger, s.debt * WAD, cvLt);
  const liquidationPriceRatio = mulDiv(s.debt, WAD * WAD, cvLt);
  const cvAt = hf <= t.trigger ? s.collateralValue : mulDiv(s.debt, t.trigger, s.lt);
  const budget = min(min(allocation, t.maxPerExecution), t.dailyLimit);
  const sized = sizeRepayment(s.debt, cvAt, s.lt, t.target, budget, t.tipBps, t.tipMax);
  const skipAtTrigger = sizeSkip(sized.amount, s.debt, decimals);
  const [amount, tip] = skipAtTrigger === 'None' ? [sized.amount, sized.tip] : [0n, 0n];
  const debtAfter = s.debt - amount;
  return {
    hf, triggerPriceRatio, liquidationPriceRatio, repayAtTrigger: amount, tipAtTrigger: tip, skipAtTrigger,
    hfAfter: debtAfter === 0n ? MAX_UINT : (cvAt * s.lt) / debtAfter,
    liquidationPriceRatioAfter: mulDiv(debtAfter, WAD * WAD, cvLt),
  };
}

/** A price ratio from previewPolicy (WAD, relative to the current collateral price) as a price in the same units. */
export const priceAt = (price: bigint, ratio: bigint) => (price * ratio) / WAD;

const roundUpTo = (x: bigint, step: bigint) => ((x + step - 1n) / step) * step;
const cent = (decimals: number) => 10n ** BigInt(Math.max(0, decimals - 2));

/** Terms for a preset with no budget limit: previewPolicy then reports the full repayment the trigger would ask for. */
export function openTerms(p: Preset, decimals: number): Terms {
  const big = 10n ** BigInt(decimals + 12);
  return { trigger: p.trigger, target: p.target, maxPerExecution: big, dailyLimit: big, tipBps: DEFAULT_TIP_BPS, tipMax: defaultTipMax(big) };
}

/**
 * Suggested protection funds: two repayments at the trigger with their fees (2 × (repayAtTrigger + tipAtTrigger); the
 * caller passes the sum), rounded up to the cent, and never under minRepayBudget (2.01 with the default tip): one
 * 2.00 repayment plus its fee, the least the contract will act on.
 */
export function suggestedFunds(repayAtTrigger: bigint, decimals: number): bigint {
  const two = roundUpTo(2n * repayAtTrigger, cent(decimals));
  const floor = minRepayBudget(decimals);
  return two > floor ? two : floor;
}

/** Most the user can put in from the wallet: everything, less 0.10 USDC kept for gas when the debt is USDC. */
export function maxFunds(walletBalance: bigint, symbol: string): bigint {
  if (symbol !== 'USDC') return walletBalance;
  return walletBalance > GAS_RESERVE_6DP ? walletBalance - GAS_RESERVE_6DP : 0n;
}

/**
 * Defaults for the Advanced fields once the preset and the funds are known:
 * - max per repayment: the repayment at the trigger, rounded up to the cent; at least minRepayBudget (2.01: a 2.00
 *   repayment plus the default tip); at most the funds;
 * - daily limit: twice that, at most the funds (never under the max per repayment, which the contract requires);
 * - cooldown 60 s, expiry 90 days, the default tip (lib/tip.ts), anyone may execute.
 * Returns null when the funds are under minRepayBudget: the form then asks for more.
 */
export function defaultTerms(p: Preset, repayAtTrigger: bigint, funds: bigint, decimals: number): (Terms & { cooldown: number; expiryDays: number; keeperOnly: false }) | null {
  const floor = minRepayBudget(decimals);
  if (funds < floor) return null;
  let maxPer = roundUpTo(repayAtTrigger, cent(decimals));
  if (maxPer < floor) maxPer = floor;
  if (maxPer > funds) maxPer = funds;
  let daily = 2n * maxPer;
  if (daily > funds) daily = funds;
  if (daily < maxPer) daily = maxPer;
  return { trigger: p.trigger, target: p.target, maxPerExecution: maxPer, dailyLimit: daily, tipBps: DEFAULT_TIP_BPS, tipMax: defaultTipMax(maxPer), cooldown: DEFAULT_COOLDOWN_SEC, expiryDays: DEFAULT_EXPIRY_DAYS, keeperOnly: false };
}

/**
 * "Covers a fall to about $Z": the liquidation price once every unit of the funds has gone into repayments (tips at
 * the floor taken out). Below that price the loan could be liquidated even after the funds are used up. Approximate:
 * repayments come in steps limited per repayment and per day.
 */
export function coversFallTo(price: bigint, s: LoanState, funds: bigint, t: Terms): bigint | null {
  const cvLt = s.collateralValue * s.lt;
  if (s.debt === 0n || cvLt === 0n || t.maxPerExecution === 0n) return null;
  const steps = (funds + t.maxPerExecution - 1n) / t.maxPerExecution;
  const tips = steps * tipFor(t.maxPerExecution, t.tipBps, t.tipMax);
  const usable = funds > tips ? funds - tips : 0n;
  const debtAfter = s.debt > usable ? s.debt - usable : 0n;
  return priceAt(price, mulDiv(debtAfter, WAD * WAD, cvLt));
}

/** How many repayments of the size the trigger asks for the remaining funds still cover (floor). */
export function repaymentsCovered(funds: bigint, repay: bigint, tip: bigint): number {
  const each = repay + tip;
  return each === 0n ? 0 : Number(funds / each);
}

/** Collateral price at which a loan is liquidated (HF 1.00), in the debt asset per collateral unit (price units). */
export function liquidationPrice(price: bigint, s: LoanState): bigint | null {
  const cvLt = s.collateralValue * s.lt;
  return s.debt === 0n || cvLt === 0n ? null : priceAt(price, mulDiv(s.debt, WAD * WAD, cvLt));
}

/** Liquidation price for a given debt with the same collateral (for "moved from $B to $C" after a repayment). */
export function liquidationPriceForDebt(price: bigint, s: LoanState, debt: bigint): bigint | null {
  return liquidationPrice(price, { ...s, debt });
}

/** Distance to liquidation in percent of the current price (1 decimal), e.g. 37.5 means a 37.5 % fall liquidates. */
export function distanceToLiquidationPct(price: bigint, liq: bigint | null): number | null {
  if (liq === null || price === 0n) return null;
  if (liq >= price) return 0;
  return Number(((price - liq) * 1000n) / price) / 10;
}

/** Money in the debt asset's currency: USDC in dollars, EURC in euros. `x` has `decimals` decimals. */
export function fmtMoney(x: bigint, symbol: string, decimals: number, dp = 0): string {
  const sign = symbol === 'EURC' ? '€' : symbol === 'USDC' ? '$' : '';
  const neg = x < 0n;
  const abs = neg ? -x : x;
  const scale = 10n ** BigInt(decimals);
  // Whole amounts are prices: to the nearest, like the charts. Amounts with cents are cut, never rounded up.
  const whole = dp === 0 ? (abs + scale / 2n) / scale : abs / scale;
  let frac = '';
  if (dp > 0) frac = '.' + ((abs % scale) * 10n ** BigInt(dp) / scale).toString().padStart(dp, '0');
  const body = `${whole.toLocaleString('en-US')}${frac}`;
  return `${neg ? '−' : ''}${sign}${body}${sign ? '' : ` ${symbol}`}`;
}

/** "BTC" for the BTC test tokens (cirBTC, mcirBTC), the symbol otherwise. */
export const assetName = (symbol: string) => (/btc$/i.test(symbol) ? 'BTC' : symbol);

/** The fields under Advanced on /protect. A field the user typed in is "edited" until reset. */
export const ADVANCED_FIELDS = ['trigger', 'target', 'maxPer', 'daily', 'cooldown', 'days', 'tipBps', 'tipMax'] as const;
export type AdvancedField = (typeof ADVANCED_FIELDS)[number];

/** The Advanced fields the user changed, in display order. */
export function editedFields(over: Partial<Record<string, string>>): AdvancedField[] {
  return ADVANCED_FIELDS.filter((k) => over[k] !== undefined);
}

/**
 * What a click on another preset does: 'none' on the current one; 'switch' at once when nothing under Advanced was
 * edited; 'confirm' otherwise, because switching resets those edits ("Keep my changes" / "Use preset values").
 */
export function presetSwitchAction(current: PresetKey, next: PresetKey, edited: readonly string[]): 'none' | 'switch' | 'confirm' {
  if (current === next) return 'none';
  return edited.length ? 'confirm' : 'switch';
}
