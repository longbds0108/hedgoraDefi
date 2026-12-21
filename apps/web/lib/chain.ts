import { defineChain, type Address, type Chain } from 'viem';
import { INTEGRATIONS } from './integration-status.ts';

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
  /** `mintable`: a test token anyone can mint (mcirBTC). Circle's testnet cirBTC is not: it comes from the faucet. */
  collateral: { symbol: string; address: Address; decimals: number; mintable: boolean };
  /** True for a testnet-only Hedgora mock market (since v3: simple interest and liquidation below HF 1; v2: neither). */
  mock: boolean;
  /** Morpho Blue market id (bytes32). Required when `mock` is false: positions are read from Morpho through the adapter. */
  marketId?: `0x${string}`;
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
  /** True when no write action may be sent from the app on this network (Arc Mainnet). */
  readOnly: boolean;
}
/** Status wording used everywhere in the app and docs. Keep these identical to README, JUDGE.md and IMPLEMENTATION_STATUS.md. */
export const STATUS_TESTNET = 'Arc Testnet = live, unaudited';
export const STATUS_MAINNET = 'Arc Mainnet contracts are deployed for integration testing only; the app is read-only there.';
/** Shown wherever a write action is blocked on a read-only network. */
export const READ_ONLY_REASON = STATUS_MAINNET;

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
/** Testnet reads try the Circle endpoint first, then the three testnet endpoints listed in the Arc docs (checked 2026-12-21:
 *  each answers eth_chainId 0x4cef52). Backups are not used when NEXT_PUBLIC_ARC_RPC_URL names a single endpoint. Mainnet
 *  has one endpoint here: its backups are not checked yet. */
const TESTNET_RPC_BACKUPS = ['https://rpc.drpc.testnet.arc.io', 'https://rpc.blockdaemon.testnet.arc.io', 'https://rpc.quicknode.testnet.arc.io'];
export const TESTNET_RPCS: string[] = process.env.NEXT_PUBLIC_ARC_RPC_URL ? [TESTNET_RPC] : [TESTNET_RPC, ...TESTNET_RPC_BACKUPS];
/** Arc Testnet deployment v4 (2026-12-10), source-verified on Blockscout (contracts/deployments/arc-testnet.json). Unaudited.
 *  Core only: the v3 test markets, feeds and adapters are reused and were enabled in the v4 constructor. Env vars override. */
export const TESTNET_CORE = {
  protectionManager: '0x477f454357B245A74FBae66b62D9d4CC671F65b2',
  reserveVault: '0xfBf76f90a15229e6c1De55286067c7E5BA85C1db',
  repayExecutor: '0x8c82333fa9ACbC88131a1fa09E89ac7A50e2508d',
} as const;
/** The replaced v3 core (contracts/deployments/arc-testnet-v3.json). The app only reads it, so owners of live v3 policies
 *  can stop them and take their funds back (revokePolicy + withdraw). No new policy is created there. */
export const TESTNET_PREVIOUS_CORE = {
  version: 3,
  protectionManager: '0xd21bc27Fce74BEc374F9454e4e79af1D522b2642',
  reserveVault: '0xfFE873cDaAF1755268FC130E8d61fc7d79c9B903',
  deployBlock: 76443788n,
} as const;
/** Circle's official Arc Testnet cirBTC (docs.arc.io contract-addresses), obtained from faucet.circle.com. */
const CIRCLE_CIRBTC = { symbol: 'cirBTC', address: '0xf0C4a4CE82A5746AbAAd9425360Ab04fbBA432BF', decimals: 8, mintable: false } as const;
/** Testnet-only mocks deployed with the core. The lending markets and price feeds are Hedgora mocks, not real protocols. */
export const TESTNET_MOCKS = {
  cirBTC: { symbol: 'mcirBTC', address: '0xFf5049a4D872E71E4C1B47e46b22A6D07d16D9E6', decimals: 8, mintable: true },
  feeds: { USD: '0x5B234eFa8e6A9A2De78C123B4db39c147711263C', EUR: '0x629B6C38b64Edf89b67A1AD23E4054Ca318028D5' },
  markets: [
    { key: 'cirbtc-usdc', debt: 'USDC', circle: true, market: '0x3C278e121A4115e62D855955f99ca390FD4ECa2E', adapter: '0xc8e46b19490712163f1F25F62902c3A79Fb49847', feed: '0x5B234eFa8e6A9A2De78C123B4db39c147711263C' },
    { key: 'cirbtc-eurc', debt: 'EURC', circle: true, market: '0xb7E3579dfc334cc1847CFDB698c05a056d998909', adapter: '0xBc533482d459D28076BC4BAed5aC75B3186EdE45', feed: '0x629B6C38b64Edf89b67A1AD23E4054Ca318028D5' },
    { key: 'mock-usdc', debt: 'USDC', circle: false, market: '0xC1b1240B831a01648aD767f5f74e1c4e8D945544', adapter: '0xca8C814E0F2e63331765CF16154F7a655AD2d4CC', feed: '0x5B234eFa8e6A9A2De78C123B4db39c147711263C' },
    { key: 'mock-eurc', debt: 'EURC', circle: false, market: '0x37a1850c36A7ea6383B720c6Ad2FfcCF530169cB', adapter: '0x8fEe8884068d0DECA3D937231Bf9b41EB428A7cC', feed: '0x629B6C38b64Edf89b67A1AD23E4054Ca318028D5' },
  ],
} as const;
const TESTNET_MARKETS: MarketRef[] = TESTNET_MOCKS.markets.map(({ circle, ...m }) => ({
  ...m, mock: true,
  label: circle ? 'Hedgora test market · Circle cirBTC' : 'Hedgora test market · mcirBTC test token',
  collateral: circle ? { ...CIRCLE_CIRBTC } : { ...TESTNET_MOCKS.cirBTC },
}));
const testnetDeployment = deployment(process.env.NEXT_PUBLIC_PROTECTION_MANAGER || TESTNET_CORE.protectionManager, process.env.NEXT_PUBLIC_RESERVE_VAULT || TESTNET_CORE.reserveVault);
/** The bundled mocks and deploy block belong to TESTNET_CORE only; a different manager from env gets neither. */
const bundledTestnet = testnetDeployment.protectionManager.toLowerCase() === TESTNET_CORE.protectionManager.toLowerCase();
/** Arc Mainnet v1 deployment (contracts/deployments/arc-mainnet.json): unaudited, single-key owner, paused by script
 *  once contracts/script/mainnet-pause.mjs has run. The app shows the live paused() state, read from the chain. */
export const MAINNET_CORE = {
  protectionManager: '0x2E44FC2C0ef6817c24Df7bB62d6CfbcD3f80c40f',
  reserveVault: '0x91cc26085cb1a0a9a0B0dc8694426dB582Da7bBa',
  repayExecutor: '0x0b9d49b04AF6aEeb375053A214883467c78E32d4',
  morphoAdapter: '0x981EB9ea7662d07dDC190b5709CF23BDA76F2498',
} as const;
const mainnetDeployment = deployment(process.env.NEXT_PUBLIC_MAINNET_PROTECTION_MANAGER || MAINNET_CORE.protectionManager, process.env.NEXT_PUBLIC_MAINNET_RESERVE_VAULT || MAINNET_CORE.reserveVault);
const bundledMainnet = mainnetDeployment.protectionManager.toLowerCase() === MAINNET_CORE.protectionManager.toLowerCase();
/** Morpho Blue's cirBTC / USDC market (86 % LLTV), read through the Hedgora adapter on Arc Mainnet. */
const MAINNET_MARKETS: MarketRef[] = bundledMainnet ? [{
  key: 'cirbtc-usdc-morpho', label: 'Morpho cirBTC / USDC · Arc Mainnet', debt: 'USDC',
  market: '0x34CD04070dD72b14E241112F6d83812Df5Af7fCD', adapter: MAINNET_CORE.morphoAdapter,
  feed: '0x7777547914e03BCbB04Ae034942765a0dbb26aE3',
  collateral: { symbol: 'cirBTC', address: '0x171A4217b86A807A64eB94757Db6849fb4bDbAA0', decimals: 8, mintable: false },
  mock: false,
  marketId: '0xc2db905f174e5defcce01d321b09f15f78856a36a21b90cc7e1abbc29225815d',
}] : [];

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
    deployBlock: bundledTestnet ? 76541139n : null,
    markets: bundledTestnet ? TESTNET_MARKETS : [],
    readOnly: false,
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
    deployBlock: bundledMainnet ? 35394445n : null,
    markets: MAINNET_MARKETS,
    readOnly: true,
  },
};

/** Read endpoints for a network, in the order they are tried. */
export const rpcUrlsOf = (id: NetworkId): string[] => (id === 'testnet' ? TESTNET_RPCS : [NETWORKS[id].rpc]);
export const networkByChainId = (id: number | null) => NETWORK_IDS.map((n) => NETWORKS[n]).find((n) => n.chainId === id) ?? null;
export const explorerAddress = (net: ArcNetwork, a: string) => `${net.explorer}/address/${a}`;
export const explorerTx = (net: ArcNetwork, h: string) => `${net.explorer}/tx/${h}`;
/** Where a market's "Market" link goes. Morpho markets open their detail drawer on /markets (rates, LLTV, oracle).
 *  Mock markets go to the explorer. The explorer address of a Morpho market is the Morpho Blue
 *  contract, shared by every market, so it does not show this one. */
export const marketLink = (net: ArcNetwork, m: MarketRef) =>
  m.marketId && !m.mock ? `/markets?market=${m.marketId}` : explorerAddress(net, m.market);
/** Hedgora deployment state per network. Empty until a verified deployment exists — never invent addresses. */
export const notDeployedReason = (net: ArcNetwork) =>
  `Hedgora contracts are not deployed on ${net.label} yet, so no transaction can be sent.`;

export type IntegrationStatus = 'live' | 'testnet' | 'planned' | 'unknown';
/** Notes come from lib/integration-status.ts, the single source for what is integrated where. */
export const ECOSYSTEM: { name: string; role: string; status: IntegrationStatus; note: string; logo: string; desc: string }[] = [
  { name: 'Arc Network', role: 'Settlement network', status: 'live', note: 'Testnet 5042002: Hedgora v4 live · Mainnet 5042: read-only', logo: '/eco/arc.png', desc: 'USDC as gas. Blocks measured at about 0.5 s; finality per docs.arc.io.' },
  { name: 'Circle', role: 'Stablecoin issuer', status: 'live', note: 'Issuer of USDC and EURC; testnet cirBTC collateral', logo: '/eco/circle.png', desc: 'Issues the USDC and EURC used for debt and reserves, and the testnet cirBTC collateral.' },
  { name: 'Aave V4', role: 'Lending adapter', status: 'planned', note: `Adapter built, not deployed · ${INTEGRATIONS.aaveV4.short}`, logo: '/eco/aave.png', desc: 'Loan, collateral and health factor data; repays debt through an approved position manager.' },
  { name: 'Chainlink', role: 'Oracle', status: 'unknown', note: 'Data Feeds on Arc Mainnet; no testnet feed found', logo: '/eco/chainlink.png', desc: 'Price data behind health factors and triggers, where a feed exists.' },
  { name: 'Pyth Pro', role: 'Signed price feed', status: 'testnet', note: 'Relays own the Arc Testnet feeds · signatures checked on chain', logo: '/eco/pyth.png', desc: 'BTC/USD and EUR/USD updates signed by Pyth Pro, verified on Arc before the testnet feeds take them.' },
  { name: 'Circle USDC', role: 'Reserve & gas asset', status: 'live', note: 'Read on both networks', logo: '/eco/usdc.png', desc: 'USDC and EURC for debt, reserves and repayment.' },
  { name: 'Circle CCTP', role: 'USDC top-up', status: 'testnet', note: `Top-up page · ${INTEGRATIONS.cctp.short}`, logo: '/eco/usdc.png', desc: 'Moves testnet USDC from five chains to Arc, then into the reserve.' },
  { name: 'RainbowKit', role: 'Wallet connection', status: 'testnet', note: 'Wallet modal on Arc Testnet · WalletConnect needs a project ID', logo: '/eco/rainbow.png', desc: 'Connects the wallet through wagmi 2; switches the network before each transaction.' },
  { name: 'Morpho', role: 'Lending adapter', status: 'planned', note: `Adapter v1 · ${INTEGRATIONS.morpho.short}`, logo: '/eco/morpho.png', desc: 'Morpho Blue markets, with accrued debt and the oracle price.' },
  { name: 'Safe', role: 'Admin multisig', status: 'planned', note: 'Safe v1.4.1 on both Arc networks · handover script rehearsed on a fork', logo: '/eco/safe.png', desc: 'Takes over ProtectionManager ownership on a mainnet deployment; admin changes then need several signers.' },
  { name: 'Railway', role: 'Keeper & price relay', status: 'testnet', note: 'Keeper and feed refresher run 24/7 against Arc Testnet', logo: '/eco/railway.png', desc: 'Hosts the keeper that executes policies and the service that relays Pyth Pro prices.' },
  { name: 'Vercel', role: 'Web hosting', status: 'live', note: 'www.hedgora.xyz · redeploys on every push to main', logo: '/eco/vercel.png', desc: 'Serves this app and its server routes.' },
  { name: 'DeepSeek', role: 'AI assistant', status: 'live', note: 'Assistant page · on-chain context read on the server', logo: '/eco/deepseek.png', desc: 'Explains a position from on-chain data read on the server; the API key never reaches the browser.' },
];
