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
/** Default tip cap for a new policy: at least the measured cost, with headroom for a gas-price rise. */
export const DEFAULT_TIP_MAX_DISPLAY = '0.01';
export const DEFAULT_TIP_MAX_6DP = 10_000n;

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
