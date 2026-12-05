/**
 * Circle CCTP V2 (testnet) for topping up a Hedgora reserve on Arc Testnet with USDC from another testnet.
 * Same addresses and steps as contracts/script/cctp-topup.mjs, which made the transfer recorded in
 * docs/TESTNET_EVIDENCE.md. Sources: docs.arc.io (cctp-bridging, contract-addresses) and
 * developers.circle.com (supported domains, USDC addresses). See docs/SOURCES.md.
 */
import { createPublicClient, http, parseAbi, type Address, type Chain, type Hex } from 'viem';
import { arbitrumSepolia, avalancheFuji, baseSepolia, optimismSepolia, sepolia } from 'viem/chains';

export const TOKEN_MESSENGER_V2: Address = '0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA'; // same on every CCTP V2 testnet
export const MESSAGE_TRANSMITTER_V2: Address = '0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275';
export const ARC_DOMAIN = 26;
export const IRIS = 'https://iris-api-sandbox.circle.com';
export const FAST_THRESHOLD = 1000;
export const STANDARD_THRESHOLD = 2000;

export type SourceId = 'eth-sepolia' | 'base-sepolia' | 'arb-sepolia' | 'op-sepolia' | 'avax-fuji';
export interface CctpSource { id: SourceId; name: string; domain: number; chain: Chain; rpc: string; usdc: Address; explorer: string }

export const SOURCES: Record<SourceId, CctpSource> = {
  'eth-sepolia': { id: 'eth-sepolia', name: 'Ethereum Sepolia', domain: 0, chain: sepolia, rpc: 'https://ethereum-sepolia-rpc.publicnode.com', usdc: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238', explorer: 'https://sepolia.etherscan.io' },
  'base-sepolia': { id: 'base-sepolia', name: 'Base Sepolia', domain: 6, chain: baseSepolia, rpc: 'https://sepolia.base.org', usdc: '0x036CbD53842c5426634e7929541eC2318f3dCF7e', explorer: 'https://sepolia.basescan.org' },
  'arb-sepolia': { id: 'arb-sepolia', name: 'Arbitrum Sepolia', domain: 3, chain: arbitrumSepolia, rpc: 'https://sepolia-rollup.arbitrum.io/rpc', usdc: '0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d', explorer: 'https://sepolia.arbiscan.io' },
  'op-sepolia': { id: 'op-sepolia', name: 'OP Sepolia', domain: 2, chain: optimismSepolia, rpc: 'https://sepolia.optimism.io', usdc: '0x5fd84259d66Cd46123540766Be93DFE6D43130D7', explorer: 'https://sepolia-optimism.etherscan.io' },
  'avax-fuji': { id: 'avax-fuji', name: 'Avalanche Fuji', domain: 1, chain: avalancheFuji, rpc: 'https://api.avax-test.network/ext/bc/C/rpc', usdc: '0x5425890298aed601595a70AB815c96711a31Bc65', explorer: 'https://testnet.snowtrace.io' },
};

export const cctpAbi = parseAbi([
  'function approve(address,uint256) returns (bool)',
  'function allowance(address,address) view returns (uint256)',
  'function balanceOf(address) view returns (uint256)',
  'function depositForBurn(uint256 amount, uint32 destinationDomain, bytes32 mintRecipient, address burnToken, bytes32 destinationCaller, uint256 maxFee, uint32 minFinalityThreshold)',
  'function receiveMessage(bytes message, bytes attestation) returns (bool)',
  'function usedNonces(bytes32) view returns (uint256)',
  'event MintAndWithdraw(address indexed mintRecipient, uint256 amount, address indexed mintToken, uint256 feeCollected)',
]);

export const sourceClient = (s: CctpSource) => createPublicClient({ chain: s.chain, transport: http(s.rpc) });

/** Fast-transfer fee in USDC base units (rounded up, +1 unit of headroom) from Iris' published minimum, or null. */
export async function fastFee(srcDomain: number, amount: bigint): Promise<{ fee: bigint; bps: number } | null> {
  const r = await fetch(`${IRIS}/v2/burn/USDC/fees/${srcDomain}/${ARC_DOMAIN}`);
  if (!r.ok) throw new Error(`Circle fee API answered ${r.status}`);
  const rows = (await r.json()) as { finalityThreshold: number; minimumFee: number }[];
  const fast = rows.find((x) => x.finalityThreshold === FAST_THRESHOLD);
  if (!fast) return null;
  const bpsMicro = BigInt(Math.ceil(fast.minimumFee * 1e6));
  const unit = 10_000n * 1_000_000n;
  return { fee: (amount * bpsMicro + unit - 1n) / unit + 1n, bps: fast.minimumFee };
}

export interface IrisMessage {
  status: 'pending_confirmations' | 'complete' | string;
  message: Hex; attestation: Hex | 'PENDING'; eventNonce: Hex;
  destinationMintTxHash?: Hex | null;
  delayReason?: string | null;
  decodedMessage?: { decodedMessageBody?: { amount?: string; feeExecuted?: string; mintRecipient?: string } };
}

/** One Iris lookup for a burn. null while Circle has not indexed it yet. */
export async function irisMessage(srcDomain: number, txHash: Hex): Promise<IrisMessage | null> {
  const r = await fetch(`${IRIS}/v2/messages/${srcDomain}?transactionHash=${txHash}`);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`Circle attestation API answered ${r.status}`);
  const j = (await r.json()) as { messages?: IrisMessage[] };
  return j.messages?.[0] ?? null;
}

export const attested = (m: IrisMessage | null) => !!m && m.status === 'complete' && !!m.attestation && m.attestation !== 'PENDING';
