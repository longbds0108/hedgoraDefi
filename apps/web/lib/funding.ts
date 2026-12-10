/**
 * Where the protection funds come from, and which wallet prompts that takes (contract v4).
 *
 * ProtectionManager v4 funds a new policy either from the caller's free reserve (createPolicy with allocationAmount)
 * or from the wallet (createPolicyWithDeposit, with an approval or an EIP-2612 permit). No single call does both, so
 * a mix takes one more transaction: create with the wallet part, then increaseAllocation for the reserve part.
 *
 *   reserve covers it all         createPolicy                                         1 prompt
 *   wallet only, allowance set    createPolicyWithDeposit                              1 prompt
 *   wallet only, permit           permit signature, createPolicyWithDepositPermit      2 prompts
 *   wallet only, approve          approve, createPolicyWithDeposit                     2 prompts
 *   mixed                         the wallet-only steps for the wallet part, then increaseAllocation   +1 prompt
 *
 * With nothing in the reserve (or the option off) the steps are exactly the wallet-only ones, as before.
 */

export type FundingStep =
  | 'createFromReserve' // createPolicy(params, fromReserve)
  | 'permit' // EIP-2612 signature for fromWallet (no gas)
  | 'approve' // ERC-20 approve of fromWallet to the ReserveVault
  | 'createWithDeposit' // createPolicyWithDeposit(params, fromWallet)
  | 'createWithDepositPermit' // createPolicyWithDepositPermit(params, fromWallet, permit)
  | 'addFromReserve'; // increaseAllocation(newId, fromReserve)

export interface FundingPlan {
  fromReserve: bigint;
  fromWallet: bigint;
  steps: FundingStep[];
  /** Wallet prompts (signatures and transactions): steps.length. */
  prompts: number;
}

export interface FundingInput {
  /** Total protection funds. */
  funds: bigint;
  /** The wallet's free balance in the ReserveVault for the debt token. */
  free: bigint;
  /** "Use X already in your reserve" (on by default when free > 0). */
  useReserve: boolean;
  /** The wallet's current allowance to the ReserveVault. */
  allowance: bigint;
  /** How the wallet part is allowed when the allowance is short: a permit signature (default) or an approve transaction. */
  mode: 'permit' | 'approve';
}

export function fundingPlan({ funds, free, useReserve, allowance, mode }: FundingInput): FundingPlan {
  const fromReserve = useReserve && free > 0n ? (free < funds ? free : funds) : 0n;
  const fromWallet = funds - fromReserve;
  const steps: FundingStep[] = [];
  if (fromWallet === 0n) {
    if (fromReserve > 0n) steps.push('createFromReserve');
  } else {
    if (allowance >= fromWallet) steps.push('createWithDeposit');
    else if (mode === 'permit') steps.push('permit', 'createWithDepositPermit');
    else steps.push('approve', 'createWithDeposit');
    if (fromReserve > 0n) steps.push('addFromReserve');
  }
  return { fromReserve, fromWallet, steps, prompts: steps.length };
}

/** Most the form accepts: the wallet's usable balance, plus the free reserve when the option is on. */
export function maxProtectionFunds(walletUsable: bigint, free: bigint, useReserve: boolean): bigint {
  return walletUsable + (useReserve ? free : 0n);
}
