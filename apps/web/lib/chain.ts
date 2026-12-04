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
  { name: 'Arc Network', role: 'Settlement network', status: 'testnet', note: 'Chain 5042002 config verified', logo: '/eco/arc.png', desc: 'Executes transactions, uses USDC as gas, fast finality.' },
  { name: 'Aave V4', role: 'Lending adapter', status: 'planned', note: 'ABI & markets not yet verified', logo: '/eco/aave.png', desc: 'Loan, collateral and health factor data; debt repayment.' },
  { name: 'Chainlink', role: 'Oracle / automation', status: 'unknown', note: 'Arc write support unverified', logo: '/eco/chainlink.png', desc: 'Price data and automation infrastructure.' },
  { name: 'Circle USDC', role: 'Reserve & gas asset', status: 'testnet', note: 'ERC-20 interface, 6 decimals', logo: '/eco/usdc.png', desc: 'Borrowed asset, reserve liquidity and repayment.' },
  { name: 'Morpho', role: 'Lending adapter', status: 'planned', note: 'Separate risk model', logo: '/eco/morpho.png', desc: 'Extends protection to more lending markets.' },
];
