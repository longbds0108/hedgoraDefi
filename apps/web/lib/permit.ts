/**
 * EIP-2612 permits for USDC and EURC on Arc (both FiatToken v2: domain version "2").
 * The spender is always the ReserveVault, which pulls the funds; ProtectionManager only forwards the signature.
 */
import { erc20Abi, parseSignature, type Address, type PublicClient, type WalletClient } from 'viem';

const permitReadAbi = [
  { type: 'function', name: 'nonces', stateMutability: 'view', inputs: [{ name: 'owner', type: 'address' }], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'version', stateMutability: 'view', inputs: [], outputs: [{ type: 'string' }] },
] as const;

export interface PermitSig { deadline: bigint; v: number; r: `0x${string}`; s: `0x${string}` }

/** Seconds a permit stays valid: long enough for a slow wallet, short enough not to linger. */
export const PERMIT_TTL_SEC = 30 * 60;

export async function signPermit(
  pub: PublicClient, wallet: WalletClient, chainId: number,
  p: { token: Address; owner: Address; spender: Address; value: bigint; now: number },
): Promise<PermitSig> {
  const [name, version, nonce] = await Promise.all([
    pub.readContract({ address: p.token, abi: erc20Abi, functionName: 'name' }),
    pub.readContract({ address: p.token, abi: permitReadAbi, functionName: 'version' }).catch(() => '2'),
    pub.readContract({ address: p.token, abi: permitReadAbi, functionName: 'nonces', args: [p.owner] }),
  ]);
  const deadline = BigInt(p.now + PERMIT_TTL_SEC);
  const signature = await wallet.signTypedData({
    account: p.owner,
    domain: { name, version, chainId, verifyingContract: p.token },
    types: { Permit: [
      { name: 'owner', type: 'address' }, { name: 'spender', type: 'address' }, { name: 'value', type: 'uint256' },
      { name: 'nonce', type: 'uint256' }, { name: 'deadline', type: 'uint256' },
    ] },
    primaryType: 'Permit',
    message: { owner: p.owner, spender: p.spender, value: p.value, nonce, deadline },
  });
  const { v, r, s, yParity } = parseSignature(signature);
  return { deadline, v: Number(v ?? BigInt(27 + (yParity ?? 0))), r, s };
}
