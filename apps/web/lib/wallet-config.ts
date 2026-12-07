'use client';

import { connectorsForWallets, getDefaultConfig } from '@rainbow-me/rainbowkit';
import { createConfig, http } from 'wagmi';
import { injected } from 'wagmi/connectors';
import type { Chain } from 'viem';
import { NETWORKS } from './chain';
import { SOURCES } from './cctp';

/**
 * RainbowKit + wagmi configuration for the two Arc networks.
 *
 * WalletConnect (QR code and mobile wallets) needs a real Project ID from cloud.walletconnect.com, set as
 * NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID. Without one, WalletConnect cannot load its remote config, and the
 * browser logs 403 and 400 errors on every page. So without a Project ID we offer browser wallets only:
 * the browser extension, or the wallet's own in-app browser on a phone. Both work without WalletConnect.
 */
const projectId = (process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID || '').trim();

const testnet = NETWORKS.testnet.chain;
const mainnet = NETWORKS.mainnet.chain;
// Source chains for USDC top-ups (CCTP): the wallet must be able to switch to them as well.
const sources = Object.values(SOURCES);
const chains = [testnet, mainnet, ...sources.map((s) => s.chain)] as [Chain, ...Chain[]];
const transports = {
  [testnet.id]: http(NETWORKS.testnet.rpc),
  [mainnet.id]: http(NETWORKS.mainnet.rpc),
  ...Object.fromEntries(sources.map((s) => [s.chain.id, http(s.rpc)])),
};

const BROWSER_ICON =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='28' height='28' viewBox='0 0 28 28'%3E%3Crect x='5' y='8' width='18' height='13' rx='2' fill='none' stroke='%23ffffff' stroke-width='1.6'/%3E%3Ccircle cx='19' cy='14.5' r='1.6' fill='%23ffffff'/%3E%3C/svg%3E";

/** Any browser wallet that injects window.ethereum (MetaMask, Rabby, Coinbase extension, in-app browsers). */
const browserWallet = () => ({
  id: 'browser',
  name: 'Browser wallet',
  iconUrl: BROWSER_ICON,
  iconBackground: '#0c2f78',
  installed: typeof window !== 'undefined' ? Boolean((window as any).ethereum) : undefined,
  createConnector: () => injected({ shimDisconnect: true }),
});

export const wagmiConfig = projectId
  ? getDefaultConfig({ appName: 'Hedgora', projectId, chains, transports, ssr: true })
  : createConfig({
      chains,
      transports,
      ssr: true,
      connectors: connectorsForWallets([{ groupName: 'Browser', wallets: [browserWallet] }], {
        appName: 'Hedgora',
        projectId: 'no-walletconnect',
      }),
    });
