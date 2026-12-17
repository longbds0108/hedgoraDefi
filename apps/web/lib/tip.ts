/**
 * Executor tip economics, measured on Arc Testnet from real receipts (read-only, no key used).
 *
 * Source receipt: executeProtection by a wallet with no role, tx
 *   0x56d817e41d4f21f20bb8d87e111608ee3d2705fda3d50a337e5a4c6acb12a364 (block 75763924, status success)
 * gasUsed 290,752 × effectiveGasPrice 25 gwei = 7,268,800,000,000,000 wei of native USDC (18 dp).
 * The keeper's v1 execution (0xa35c6abe…81a1, gasUsed 269,785) costs the same per gas unit.
 *
 * Gas is paid in native USDC (18 dp). The tip is paid in the policy's debt token (USDC or EURC, 6 dp).
 * One native USDC base unit set equals 1e12 ERC-20 base units, so the cost is rounded up to 6 dp.
 * For EURC policies the comparison is approximate: the tip is EURC, the gas is USDC.
 *
 * Re-measure when the gas price moves: the warning below compares against this fixed number.
 */
export const MEASURED_EXEC_TX = '0x56d817e41d4f21f20bb8d87e111608ee3d2705fda3d50a337e5a4c6acb12a364';
export const MEASURED_EXEC_BLOCK = 75763924;
export const MEASURED_EXEC_GAS_USED = 290_752n;
export const MEASURED_EXEC_GAS_PRICE_WEI = 25_000_000_000n;
export const MEASURED_EXEC_COST_WEI = MEASURED_EXEC_GAS_USED * MEASURED_EXEC_GAS_PRICE_WEI;
/** Cost in 6-dp token units, rounded up: 7269 = 0.007269 USDC (exact value 0.0072688 USDC). */
export const MEASURED_EXEC_COST_6DP = (MEASURED_EXEC_COST_WEI + 10n ** 12n - 1n) / 10n ** 12n;
/**
 * Contract floor (ProtectionManager.MIN_TIP, from contract v3): a policy that offers a tip pays at least 0.01,
 * about 1.38x the measured cost above, and must set tipMax >= 0.01.
 */
export const MIN_TIP_6DP = 10_000n;
export const MIN_TIP_DISPLAY = '0.01';
/** Contract cap on the percentage: 50 bps = 0.5 % (ProtectionManager.MAX_TIP_BPS). */
export const MAX_TIP_BPS_CONTRACT = 50;
/**
 * Defaults for a new policy: 0.1 % of the repayment, at least the 0.01 floor (which covers the measured gas with
 * a 38 % margin), at most 1.00. The percentage takes over from 10 units of repayment up, so a larger rescue pays
 * more if gas rises.
 */
export const DEFAULT_TIP_BPS = 10;
export const DEFAULT_TIP_MAX_DISPLAY = '1.00';
export const DEFAULT_TIP_MAX_6DP = 1_000_000n;

/**
 * The contract's tip for a repayment `amount` (6-dp units), ProtectionManager._tipOf on v3:
 * min(max(amount * bps / 10_000, MIN_TIP), tipMax, amount), and 0 when no tip is offered.
 */
export function tipFor(amount: bigint, tipBps: number, tipMax: bigint): bigint {
  if (tipBps === 0 || tipMax === 0n) return 0n;
  let t = (amount * BigInt(tipBps)) / 10_000n;
  if (t < MIN_TIP_6DP) t = MIN_TIP_6DP;
  if (t > tipMax) t = tipMax;
  return t < amount ? t : amount;
}

/**
 * The contract's split of a budget into repayment and tip (ProtectionManager._quote): if the desired amount plus its
 * tip does not fit, the repayment shrinks by tip(budget). Always amount + tip <= budget.
 */
export function splitBudget(desired: bigint, budget: bigint, tipBps: number, tipMax: bigint): { amount: bigint; tip: bigint } {
  let amount = desired < budget ? desired : budget;
  let tip = tipFor(amount, tipBps, tipMax);
  if (amount + tip > budget) {
    amount = budget - tipFor(budget, tipBps, tipMax);
    tip = tipFor(amount, tipBps, tipMax);
  }
  return { amount, tip: amount === 0n ? 0n : tip };
}

/** Default cap for a form whose max per repayment is `maxPer`: 1.00, lowered to fit maxPer, never below the floor. */
export function defaultTipMax(maxPer6: bigint): bigint {
  if (maxPer6 >= DEFAULT_TIP_MAX_6DP) return DEFAULT_TIP_MAX_6DP;
  return maxPer6 > MIN_TIP_6DP ? maxPer6 : MIN_TIP_6DP;
}

/** The fee terms in words, with the contract's floor: 0.1 % of a 2.34 repayment would be 0.002, but 0.01 is paid. */
export function tipText(tipBps: number, tipMax: bigint, cap: string): string {
  return tipBps === 0 || tipMax === 0n ? 'None' : `${tipBps / 100} % of each repayment, at least ${MIN_TIP_DISPLAY} and at most ${cap}`;
}

/** Form check mirroring the contract (v3): a tip percentage needs a cap of at least the floor. */
export function tipMaxError(tipBps: number, tipMax6: bigint): string | null {
  if (tipBps > 0 && tipMax6 < MIN_TIP_6DP) return `At least ${MIN_TIP_DISPLAY} when a tip is offered (the contract's minimum tip)`;
  return null;
}

/** Short text for a form hint: value and source tx. */
export function measuredCostShort(): string {
  const usdc = (Number(MEASURED_EXEC_COST_WEI) / 1e18).toFixed(7);
  return `${usdc} USDC, tx ${MEASURED_EXEC_TX.slice(0, 8)}…${MEASURED_EXEC_TX.slice(-5)}`;
}

/** Human text for the measured cost, for the form. */
export function measuredCostText(): string {
  const usdc = (Number(MEASURED_EXEC_COST_WEI) / 1e18).toFixed(7);
  return `${usdc} USDC (gasUsed ${MEASURED_EXEC_GAS_USED.toLocaleString('en-US')} × 25 gwei, tx ${MEASURED_EXEC_TX.slice(0, 10)}…${MEASURED_EXEC_TX.slice(-4)}, block ${MEASURED_EXEC_BLOCK.toLocaleString('en-US')})`;
}

/**
 * Warning for a tip cap that is set but below the measured gas cost. Zero means "no tip" and is not warned.
 * `tipMax6` is in 6-dp base units (the policy's token). Returns null when there is nothing to say.
 */
export function tipGasWarning(tipMax6: bigint): string | null {
  if (tipMax6 === 0n || tipMax6 >= MEASURED_EXEC_COST_6DP) return null;
  return `Below the measured execution cost of ${measuredCostText()}. An executor may not run this policy for the tip.`;
}
