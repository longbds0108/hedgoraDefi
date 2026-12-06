'use client';

import { getDefaultConfig } from '@rainbow-me/rainbowkit';
import { http } from 'wagmi';
import type { Chain } from 'viem';
import { NETWORKS } from './chain';
import { SOURCES } from './cctp';

/**
 * RainbowKit + wagmi configuration for the two Arc networks.
 * WalletConnect (QR and mobile wallets) needs a public Project ID from cloud.walletconnect.com, set as
 * NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID. Browser wallets (MetaMask, Rabby, …) work without it.
 */
const projectId = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID || 'hedgora-no-walletconnect-id';

const testnet = NETWORKS.testnet.chain;
const mainnet = NETWORKS.mainnet.chain;
// Source chains for USDC top-ups (CCTP): the wallet must be able to switch to them as well.
const sources = Object.values(SOURCES);

export const wagmiConfig = getDefaultConfig({
  appName: 'Hedgora',
  projectId,
  chains: [testnet, mainnet, ...sources.map((s) => s.chain)] as [Chain, ...Chain[]],
  transports: {
    [testnet.id]: http(NETWORKS.testnet.rpc),
    [mainnet.id]: http(NETWORKS.mainnet.rpc),
    ...Object.fromEntries(sources.map((s) => [s.chain.id, http(s.rpc)])),
  },
  ssr: true,
});
