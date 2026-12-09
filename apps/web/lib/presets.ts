/**
 * Policy form limits and defaults that the UI enforces on top of the contract.
 *
 * Why a floor on "Max per repayment": contract v3 pays the executor
 *   tip = min(max(amount × tipBps / 10_000, MIN_TIP), tipMax, amount)
 * with MIN_TIP = 0.01 (lib/tip.ts). Below 2.00 the 0.01 floor is more than 0.5 % of the repayment, and for a
 * repayment of 0.01 or less the tip equals the whole repayment. v3 is deployed and does not check this, so the
 * form refuses a smaller limit and the app warns when a policy's funds fall under the floor (the last repayments
 * of an almost empty policy are small). The next contract version adds the same check to _validate
 * (docs/NEXT_CONTRACT_VERSION.md).
 *
 * Imports carry the .ts extension so `node --test` can load this file (tests/presets.test.ts).
 */
import { MIN_TIP_6DP } from './tip.ts';

/** Smallest "Max per repayment" the form accepts, in whole tokens (USDC and EURC). */
export const MIN_MAX_PER_EXECUTION_DISPLAY = '2.00';
/** The same floor in base units: 2 × 10^decimals. */
export function minMaxPerExecution(decimals: number): bigint {
  return 2n * 10n ** BigInt(decimals);
}
/** For 6-dp tokens (USDC, EURC on Arc): 2_000_000. */
export const MIN_MAX_PER_EXECUTION = minMaxPerExecution(6);

export const MAX_PER_EXECUTION_TOO_LOW =
  `At least ${MIN_MAX_PER_EXECUTION_DISPLAY} so the executor tip stays under 0.5 % of each repayment.`;

/** Form check for "Max per repayment". `maxPer` is in base units; null means the field does not parse. */
export function maxPerExecutionError(maxPer: bigint | null, decimals: number): string | null {
  if (maxPer === null || maxPer === 0n) return 'Enter an amount above zero';
  if (maxPer < minMaxPerExecution(decimals)) return MAX_PER_EXECUTION_TOO_LOW;
  return null;
}

/**
 * Protection funds are "almost empty" when what is left could not pay one full-size repayment at the floor.
 * Zero is included: the policy can then repay nothing at all.
 */
export function fundsAlmostEmpty(remaining: bigint, decimals: number): boolean {
  return remaining < minMaxPerExecution(decimals);
}

export const FUNDS_ALMOST_EMPTY = 'Protection funds are almost empty';

/** The floor's share of a repayment, in basis points (rounded up): 50 at 2.00, 100 at 1.00. */
export function minTipShareBps(amount: bigint): bigint {
  if (amount === 0n) return 10_000n;
  return (MIN_TIP_6DP * 10_000n + amount - 1n) / amount;
}
