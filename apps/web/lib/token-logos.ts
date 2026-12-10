// Token logos for /markets, keyed by chain id + normalized contract address, never by symbol alone:
// anyone can deploy a token called "USDC", and the same symbol on another chain is another contract.
//
// Order: (1) local artwork listed below for that exact chain:address, (2) logo_uri from the token's own
// metadata at the market source, only from a host we trust, (3) none: the UI draws a neutral initial.
// Two tokens with the same symbol share artwork only when each address is listed here on its own.

export type LogoSource = 'local' | 'metadata' | 'none';
export interface LogoPick { src: string | null; source: LogoSource }

export const tokenKey = (chainId: number, address: string) => `${chainId}:${address.toLowerCase()}`;

/**
 * Local artwork, one entry per verified contract. Each address was checked on 2026-12-09 against the token's
 * on-chain symbol() and against Morpho's token metadata (/v0/tokens/{chainId}:{address}) for that chain.
 * `symbol` is what the source must also report; a mismatch drops the artwork.
 */
export const LOCAL_TOKEN_ART: Record<string, { symbol: string; src: string }> = {
  // Arc Mainnet (5042): the addresses Hedgora itself is configured with (lib/chain.ts).
  [tokenKey(5042, '0x3600000000000000000000000000000000000000')]: { symbol: 'USDC', src: '/tokens/usdc.png' },
  [tokenKey(5042, '0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1')]: { symbol: 'EURC', src: '/tokens/eurc.png' },
  // Arc Mainnet: the other Aave V4 Main Spoke underlyings, symbol() checked on chain 2026-12-10.
  [tokenKey(5042, '0x171A4217b86A807A64eB94757Db6849fb4bDbAA0')]: { symbol: 'cirBTC', src: '/tokens/cirbtc.svg' },
  [tokenKey(5042, '0x128cC466B61f542da60c70e3aA11c10e19B84EDB')]: { symbol: 'WETH', src: '/tokens/eth.png' },
  // Arc Testnet (5042002): Circle's tokens used by the Hedgora test markets, symbol() checked on chain 2026-12-10.
  // The mock mcirBTC has no artwork on purpose. cirBTC art is the logo Morpho's metadata gives for cirBTC.
  [tokenKey(5042002, '0x3600000000000000000000000000000000000000')]: { symbol: 'USDC', src: '/tokens/usdc.png' },
  [tokenKey(5042002, '0x89B50855Aa3bE2F677cD6303Cec089B5F319D72a')]: { symbol: 'EURC', src: '/tokens/eurc.png' },
  [tokenKey(5042002, '0xf0C4a4CE82A5746AbAAd9425360Ab04fbBA432BF')]: { symbol: 'cirBTC', src: '/tokens/cirbtc.svg' },
  // Ethereum (1): underlyings of the Aave V4 Main Spoke reserves.
  [tokenKey(1, '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2')]: { symbol: 'WETH', src: '/tokens/eth.png' },
  [tokenKey(1, '0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0')]: { symbol: 'wstETH', src: '/tokens/wsteth.png' },
  [tokenKey(1, '0xCd5fE23C85820F7B72D0926FC9b05b43E359b7ee')]: { symbol: 'weETH', src: '/tokens/weeth.png' },
  [tokenKey(1, '0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599')]: { symbol: 'WBTC', src: '/tokens/wbtc.png' },
  [tokenKey(1, '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf')]: { symbol: 'cbBTC', src: '/tokens/cbbtc.webp' },
  [tokenKey(1, '0x7Fc66500c84A76Ad7e9c93437bFc5Ac33E2DDaE9')]: { symbol: 'AAVE', src: '/tokens/aave-token.png' },
  [tokenKey(1, '0x514910771AF9Ca656af840dff83E8264EcF986CA')]: { symbol: 'LINK', src: '/tokens/link.png' },
  [tokenKey(1, '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48')]: { symbol: 'USDC', src: '/tokens/usdc.png' },
  [tokenKey(1, '0xdAC17F958D2ee523a2206206994597C13D831ec7')]: { symbol: 'USDT', src: '/tokens/usdt.png' },
  [tokenKey(1, '0x1aBaEA1f7C830bD89Acc67eC4af516284b1bC33c')]: { symbol: 'EURC', src: '/tokens/eurc.png' },
  [tokenKey(1, '0x8292Bb45bf1Ee4d140127049757C2E0fF06317eD')]: { symbol: 'RLUSD', src: '/tokens/rlusd.png' },
  [tokenKey(1, '0xe343167631d89B6Ffc58B88d6b7fB0228795491D')]: { symbol: 'USDG', src: '/tokens/usdg.png' },
  [tokenKey(1, '0xCAcd6fd266aF91b8AeD52aCCc382b4e165586E29')]: { symbol: 'frxUSD', src: '/tokens/frxusd.png' },
  [tokenKey(1, '0x40D16FC0246aD3160Ccc09B8D0D3A2cD28aE6C2f')]: { symbol: 'GHO', src: '/tokens/gho.png' },
};

/** Hosts whose logo_uri is accepted: the market source's own asset CDN. */
const TRUSTED_LOGO_PREFIXES = ['https://cdn.morpho.org/assets/logos/'];

export function pickTokenLogo(t: { chainId: number; address: string; symbol: string | null; logoUri?: string | null }): LogoPick {
  const local = LOCAL_TOKEN_ART[tokenKey(t.chainId, t.address)];
  if (local && local.symbol === t.symbol) return { src: local.src, source: 'local' };
  if (local) return { src: null, source: 'none' }; // listed address, but the source reports another symbol: do not guess
  if (t.logoUri && TRUSTED_LOGO_PREFIXES.some((p) => t.logoUri!.startsWith(p))) return { src: t.logoUri, source: 'metadata' };
  return { src: null, source: 'none' };
}

export const LOGO_SOURCE_LABEL: Record<LogoSource, string> = {
  local: 'Local artwork matched to this address',
  metadata: 'Token metadata logo (Morpho Read API)',
  none: 'No verified logo',
};

export const CHAIN_NAME: Record<number, string> = { 1: 'Ethereum', 5042: 'Arc Mainnet', 5042002: 'Arc Testnet' };
