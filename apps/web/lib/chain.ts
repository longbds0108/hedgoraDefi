import { defineChain, type Address } from 'viem';

/**
 * Arc Testnet — values verified against https://docs.arc.io/integrate/connect-to-arc
 * and https://docs.arc.io/arc/references/contract-addresses on 2026-12-04.
 * Native gas USDC uses 18 decimals; the optional ERC-20 interface uses 6. Never mix them.
 */
export const ARC_TESTNET_ID = 5042002;
export const ARC_TESTNET_HEX = '0x4cef52';

export const arcTestnet = defineChain({
  id: ARC_TESTNET_ID,
  name: 'Arc Testnet',
  nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 },
  rpcUrls: { default: { http: [process.env.NEXT_PUBLIC_ARC_RPC_URL || 'https://rpc.testnet.arc.io'] } },
  blockExplorers: { default: { name: 'Arc Explorer', url: 'https://explorer.testnet.arc.io' } },
  testnet: true,
});

export const USDC_ERC20: { address: Address; decimals: number } = {
  address: '0x3600000000000000000000000000000000000000',
  decimals: 6,
};

/** Arc's native Circle stablecoins. EURC verified on-chain (symbol/decimals via eth_call) on 2026-12-04. */
export const EURC_ERC20: { address: Address; decimals: number } = {
  address: '0x89B50855Aa3bE2F677cD6303Cec089B5F319D72a',
  decimals: 6,
};
export const CIRBTC_ERC20: { address: Address; decimals: number } = {
  address: '0xf0C4a4CE82A5746AbAAd9425360Ab04fbBA432BF',
  decimals: 8,
};

export type Stable = 'USDC' | 'EURC';
export const STABLES: Stable[] = ['USDC', 'EURC'];
export const STABLE: Record<Stable, { address: Address; decimals: number; name: string; sign: string }> = {
  USDC: { ...USDC_ERC20, name: 'US dollar', sign: '$' },
  EURC: { ...EURC_ERC20, name: 'Euro', sign: '€' },
};
export const isStable = (s: string): s is Stable => s === 'USDC' || s === 'EURC';

/**
 * Circle infrastructure on Arc Testnet, from docs.arc.io contract references.
 * Each address was checked to hold bytecode on 2026-12-04. Hedgora does not integrate them yet.
 */
export const CCTP_DOMAIN_ARC = 26;
export const ARC_INFRA: { name: string; address: Address; use: string }[] = [
  { name: 'CCTP TokenMessengerV2', address: '0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA', use: 'Cross-chain USDC deposit into the reserve' },
  { name: 'CCTP MessageTransmitterV2', address: '0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275', use: 'Receives CCTP messages on Arc' },
  { name: 'Gateway Wallet', address: '0x0077777d7EBA4688BDeF3E311b846F25870A19B9', use: 'Unified USDC / EURC balance' },
  { name: 'Gateway Minter', address: '0x0022222ABE238Cc2C7Bb1f21003F0a260052475B', use: 'Mints Gateway balance on Arc' },
  { name: 'StableFX FxEscrow', address: '0xd68256f4D69C6BbEcB873D8588AE0Dc6B8E22E10', use: 'USDC ↔ EURC settlement (permissioned API)' },
  { name: 'Permit2', address: '0x000000000022D473030F116dDEE9F6B43aC78BA3', use: 'Signature-based exact allowances' },
  { name: 'Multicall3', address: '0xcA11bde05977b3631167028862bE2a173976CA11', use: 'Batched reads at one block' },
];

export const FAUCET_URL = 'https://faucet.circle.com';
export const EXPLORER = arcTestnet.blockExplorers.default.url;
export const explorerAddress = (a: string) => `${EXPLORER}/address/${a}`;
export const explorerTx = (h: string) => `${EXPLORER}/tx/${h}`;

/** Hedgora deployment registry. Empty until a verified deployment exists — never invent addresses. */
export const DEPLOYMENT = {
  protectionManager: (process.env.NEXT_PUBLIC_PROTECTION_MANAGER || '') as Address | '',
  reserveVault: (process.env.NEXT_PUBLIC_RESERVE_VAULT || '') as Address | '',
};
export const CONTRACTS_DEPLOYED = Boolean(DEPLOYMENT.protectionManager && DEPLOYMENT.reserveVault);
export const NOT_DEPLOYED_REASON =
  'Hedgora contracts are not deployed on Arc Testnet yet, so no transaction can be sent.';

export type IntegrationStatus = 'live' | 'testnet' | 'planned' | 'unknown';
export const ECOSYSTEM: { name: string; role: string; status: IntegrationStatus; note: string; logo: string; desc: string }[] = [
  { name: 'Arc Network', role: 'Settlement network', status: 'testnet', note: 'Chain 5042002 config verified', logo: '/eco/arc.png', desc: 'USDC as gas, ~0.5 s blocks, sub-second deterministic finality.' },
  { name: 'Aave V4', role: 'Lending adapter', status: 'planned', note: 'ABI & markets not yet verified', logo: '/eco/aave.png', desc: 'Loan, collateral and health factor data; debt repayment.' },
  { name: 'Chainlink', role: 'Oracle', status: 'unknown', note: 'Listed by Arc docs; feeds unverified', logo: '/eco/chainlink.png', desc: 'Price data. Listed oracle provider on Arc; feeds not yet verified.' },
  { name: 'Circle USDC', role: 'Reserve & gas asset', status: 'testnet', note: 'ERC-20 interface, 6 decimals', logo: '/eco/usdc.png', desc: 'USDC and EURC: borrowed asset, reserve liquidity and repayment.' },
  { name: 'Morpho', role: 'Lending adapter', status: 'planned', note: 'Separate risk model', logo: '/eco/morpho.png', desc: 'Extends protection to more lending markets.' },
];
