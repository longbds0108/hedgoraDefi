import { defineChain, type Address, type Chain } from 'viem';

/**
 * Arc Mainnet and Testnet — values from docs.arc.io (connect-to-arc, rpc-endpoints, contract-addresses).
 * Every token below was read on-chain (symbol + decimals) and every infra address checked for bytecode
 * on both networks on 2026-12-04.
 * Native USDC (gas, msg.value) uses 18 decimals; the ERC-20 interface at 0x3600… uses 6.
 * They are ONE balance, never two amounts.
 */
export type NetworkId = 'testnet' | 'mainnet';
export const NETWORK_IDS: NetworkId[] = ['testnet', 'mainnet'];
export type Stable = 'USDC' | 'EURC';
export const STABLES: Stable[] = ['USDC', 'EURC'];
export const isStable = (s: string): s is Stable => s === 'USDC' || s === 'EURC';
export const STABLE_SIGN: Record<Stable, string> = { USDC: '$', EURC: '€' };

type Token = { address: Address; decimals: number };
/** A lending market Hedgora can protect, reached through a registered adapter. */
export interface MarketRef {
  key: string;                 // url-safe id, e.g. "mock-usdc"
  label: string;               // "Hedgora mock market"
  debt: Stable;
  market: Address;
  adapter: Address;
  feed: Address;
  collateral: { symbol: string; address: Address; decimals: number };
  /** True for the testnet-only mock market: no liquidations, no interest, test collateral anyone can mint. */
  mock: boolean;
}
export interface ArcNetwork {
  id: NetworkId;
  label: string;              // "Arc Testnet"
  short: string;              // "Testnet"
  chain: Chain;
  chainId: number;
  hex: `0x${string}`;
  rpc: string;
  explorer: string;
  /** Testnet faucet, or where to obtain real USDC on mainnet. */
  funding: { label: string; url: string };
  realFunds: boolean;
  tokens: { USDC: Token; EURC: Token; cirBTC: Token };
  infra: { name: string; address: Address; use: string }[];
  deployment: { protectionManager: Address | ''; reserveVault: Address | '' };
  deployed: boolean;
  /** First block of the Hedgora deployment, the lower bound for event queries. */
  deployBlock: bigint | null;
  /** Markets with a registered adapter. Empty when nothing is deployed. */
  markets: MarketRef[];
}

export const CCTP_DOMAIN_ARC = 26; // same domain on Mainnet and Testnet
const USDC_IFACE: Token = { address: '0x3600000000000000000000000000000000000000', decimals: 6 };
const PERMIT2: Address = '0x000000000022D473030F116dDEE9F6B43aC78BA3';
const MULTICALL3: Address = '0xcA11bde05977b3631167028862bE2a173976CA11';

const mkChain = (id: number, name: string, rpc: string, explorer: string, testnet: boolean) => defineChain({
  id, name, testnet,
  nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 },
  rpcUrls: { default: { http: [rpc] } },
  blockExplorers: { default: { name: 'Arc Explorer', url: explorer } },
  contracts: { multicall3: { address: MULTICALL3 } },
});

const infra = (a: { tm: Address; mt: Address; gw: Address; gm: Address; fx: Address }) => [
  { name: 'CCTP TokenMessengerV2', address: a.tm, use: 'Cross-chain USDC deposit into the reserve' },
  { name: 'CCTP MessageTransmitterV2', address: a.mt, use: 'Receives CCTP messages on Arc' },
  { name: 'Gateway Wallet', address: a.gw, use: 'Unified USDC / EURC balance' },
  { name: 'Gateway Minter', address: a.gm, use: 'Mints Gateway balance on Arc' },
  { name: 'StableFX FxEscrow', address: a.fx, use: 'USDC ↔ EURC settlement (permissioned API)' },
  { name: 'Permit2', address: PERMIT2, use: 'Signature-based exact allowances' },
  { name: 'Multicall3', address: MULTICALL3, use: 'Batched reads at one block' },
];

const deployment = (pm?: string, rv?: string) => ({ protectionManager: (pm || '') as Address | '', reserveVault: (rv || '') as Address | '' });

const TESTNET_RPC = process.env.NEXT_PUBLIC_ARC_RPC_URL || 'https://rpc.testnet.arc.io';
const MAINNET_RPC = process.env.NEXT_PUBLIC_ARC_MAINNET_RPC_URL || 'https://rpc.mainnet.arc.io';
/** Arc Testnet deployment, verified on-chain (contracts/deployments/arc-testnet.json). Unaudited. Env vars override. */
export const TESTNET_CORE = {
  protectionManager: '0x9E9E5594e93EB5DF6B1055aD0dca43180Bd1dCe8',
  reserveVault: '0x1fD0a4E126054C7dfeB3B53cAc9e1fe1F0bA1B16',
  repayExecutor: '0xdB553cb591eDF3cB2b8646B70d87609E4bFbA501',
} as const;
/** Testnet-only mocks deployed with the core (contracts/deployments/arc-testnet.json). Not a real lending protocol. */
export const TESTNET_MOCKS = {
  cirBTC: { symbol: 'mcirBTC', address: '0x6e87ae09173a0837c4882a0340436c19cccafba9', decimals: 8 },
  markets: [
    { key: 'mock-usdc', debt: 'USDC', market: '0xa571e6a78f48edc93465eb90f8dfa2d5d9053d48', adapter: '0x31ea6248d59407fbdcbaccb6c9cafa978ac0e700', feed: '0x2ef955273c4bd0466afe19c452126b1a4799a941' },
    { key: 'mock-eurc', debt: 'EURC', market: '0x71f6368842178803ae7e784d003f9c6f988ceb31', adapter: '0x7418ca1b42e4ea65afb35c03bf311704a24653d6', feed: '0x6dc75269fec4bef8e004432d8d69fee51097e58e' },
  ],
} as const;
const TESTNET_MARKETS: MarketRef[] = TESTNET_MOCKS.markets.map((m) => ({
  ...m, label: 'Hedgora mock market', mock: true,
  collateral: { ...TESTNET_MOCKS.cirBTC },
}));
const testnetDeployment = deployment(process.env.NEXT_PUBLIC_PROTECTION_MANAGER || TESTNET_CORE.protectionManager, process.env.NEXT_PUBLIC_RESERVE_VAULT || TESTNET_CORE.reserveVault);
/** The bundled mocks and deploy block belong to TESTNET_CORE only; a different manager from env gets neither. */
const bundledTestnet = testnetDeployment.protectionManager.toLowerCase() === TESTNET_CORE.protectionManager.toLowerCase();
const mainnetDeployment = deployment(process.env.NEXT_PUBLIC_MAINNET_PROTECTION_MANAGER, process.env.NEXT_PUBLIC_MAINNET_RESERVE_VAULT);

export const NETWORKS: Record<NetworkId, ArcNetwork> = {
  testnet: {
    id: 'testnet', label: 'Arc Testnet', short: 'Testnet',
    chain: mkChain(5042002, 'Arc Testnet', TESTNET_RPC, 'https://explorer.testnet.arc.io', true),
    chainId: 5042002, hex: '0x4cef52', rpc: TESTNET_RPC, explorer: 'https://explorer.testnet.arc.io',
    funding: { label: 'Circle faucet', url: 'https://faucet.circle.com' }, realFunds: false,
    tokens: {
      USDC: USDC_IFACE,
      EURC: { address: '0x89B50855Aa3bE2F677cD6303Cec089B5F319D72a', decimals: 6 },
      cirBTC: { address: '0xf0C4a4CE82A5746AbAAd9425360Ab04fbBA432BF', decimals: 8 },
    },
    infra: infra({ tm: '0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA', mt: '0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275', gw: '0x0077777d7EBA4688BDeF3E311b846F25870A19B9', gm: '0x0022222ABE238Cc2C7Bb1f21003F0a260052475B', fx: '0xd68256f4D69C6BbEcB873D8588AE0Dc6B8E22E10' }),
    deployment: testnetDeployment, deployed: Boolean(testnetDeployment.protectionManager && testnetDeployment.reserveVault),
    deployBlock: bundledTestnet ? 75668023n : null,
    markets: bundledTestnet ? TESTNET_MARKETS : [],
  },
  mainnet: {
    id: 'mainnet', label: 'Arc Mainnet', short: 'Mainnet',
    chain: mkChain(5042, 'Arc Mainnet', MAINNET_RPC, 'https://explorer.arc.io', false),
    chainId: 5042, hex: '0x13b2', rpc: MAINNET_RPC, explorer: 'https://explorer.arc.io',
    funding: { label: 'USDC providers', url: 'https://www.usdc.com/providers' }, realFunds: true,
    tokens: {
      USDC: USDC_IFACE,
      EURC: { address: '0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1', decimals: 6 },
      cirBTC: { address: '0x171A4217b86A807A64eB94757Db6849fb4bDbAA0', decimals: 8 },
    },
    infra: infra({ tm: '0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d', mt: '0x81D40F21F12A8F0E3252Bccb954D722d4c464B64', gw: '0x77777777Dcc4d5A8B6E418Fd04D8997ef11000eE', gm: '0x2222222d7164433c4C09B0b0D809a9b52C04C205', fx: '0xe2E5F173576B513d994073CCbDaCBE027d43DFe6' }),
    deployment: mainnetDeployment, deployed: Boolean(mainnetDeployment.protectionManager && mainnetDeployment.reserveVault),
    deployBlock: null,
    markets: [],
  },
};

export const networkByChainId = (id: number | null) => NETWORK_IDS.map((n) => NETWORKS[n]).find((n) => n.chainId === id) ?? null;
export const explorerAddress = (net: ArcNetwork, a: string) => `${net.explorer}/address/${a}`;
export const explorerTx = (net: ArcNetwork, h: string) => `${net.explorer}/tx/${h}`;
/** Hedgora deployment state per network. Empty until a verified deployment exists — never invent addresses. */
export const notDeployedReason = (net: ArcNetwork) =>
  `Hedgora contracts are not deployed on ${net.label} yet, so no transaction can be sent.`;

export type IntegrationStatus = 'live' | 'testnet' | 'planned' | 'unknown';
export const ECOSYSTEM: { name: string; role: string; status: IntegrationStatus; note: string; logo: string; desc: string }[] = [
  { name: 'Arc Network', role: 'Settlement network', status: 'live', note: 'Mainnet 5042 · Testnet 5042002 verified', logo: '/eco/arc.png', desc: 'USDC as gas, ~0.5 s blocks and deterministic finality.' },
  { name: 'Aave V4', role: 'Lending adapter', status: 'planned', note: 'ABI & markets unverified', logo: '/eco/aave.png', desc: 'Loan, collateral and health factor data; repays debt.' },
  { name: 'Chainlink', role: 'Oracle', status: 'unknown', note: 'Arc-listed · feeds unverified', logo: '/eco/chainlink.png', desc: 'Price data behind health factors and triggers.' },
  { name: 'Circle USDC', role: 'Reserve & gas asset', status: 'live', note: 'Read on both networks', logo: '/eco/usdc.png', desc: 'USDC and EURC for debt, reserves and repayment.' },
  { name: 'Morpho', role: 'Lending adapter', status: 'planned', note: 'Separate risk model', logo: '/eco/morpho.png', desc: 'Extends protection to more lending markets.' },
];
