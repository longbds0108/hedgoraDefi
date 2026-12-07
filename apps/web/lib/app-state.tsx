'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { erc20Abi, type Address } from 'viem';
import { useAccount, useDisconnect, useSwitchChain } from 'wagmi';
import { useConnectModal } from '@rainbow-me/rainbowkit';
import { NETWORKS, networkByChainId, type ArcNetwork, type NetworkId } from './chain';
import { publicClient, setSelectedNetwork, useSelectedNetwork } from './network';

/** EIP-1193 provider as exposed by a wagmi connector. */
type Eip1193Provider = { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> };

export type DataSource = 'disconnected' | 'wrong-network' | 'live';
export type ReadStatus = 'idle' | 'loading' | 'ok' | 'error';

interface LiveReads {
  status: ReadStatus;
  usdc: bigint | null;     // WAD-normalised from 6-decimal ERC-20 interface — SAME balance as `gas`, never add them
  eurc: bigint | null;     // WAD-normalised from 6-decimal EURC ERC-20
  gas: bigint | null;      // native USDC, 18 decimals (already WAD); the precise view of the one USDC balance
  block: bigint | null;
  at: number | null;
  error?: string;
}

interface AppState {
  theme: 'dark' | 'light';
  toggleTheme: () => void;
  source: DataSource;
  /** Network selected in Hedgora (Mainnet or Testnet). */
  network: NetworkId;
  net: ArcNetwork;
  setNetwork: (id: NetworkId) => void;
  /** The Arc network the wallet is on, if it is one (may differ from `net`). */
  walletNetwork: ArcNetwork | null;
  /** Always true now that connections go through RainbowKit, which offers browser wallets and WalletConnect. */
  hasProvider: boolean;
  address: Address | null;
  chainId: number | null;
  connecting: boolean;
  walletError: string | null;
  /** Opens the RainbowKit wallet modal. */
  connect: () => void;
  disconnect: () => void;
  switchNetwork: () => Promise<void>;
  live: LiveReads;
  refresh: () => void;
  explorer: string;
}

const Ctx = createContext<AppState | null>(null);
export const useApp = () => {
  const c = useContext(Ctx);
  if (!c) throw new Error('useApp outside provider');
  return c;
};


export function AppProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const network = useSelectedNetwork();
  const net = NETWORKS[network];
  const [walletError, setWalletError] = useState<string | null>(null);
  const [live, setLive] = useState<LiveReads>({ status: 'idle', usdc: null, eurc: null, gas: null, block: null, at: null });
  const reqId = useRef(0);

  // Wallet state comes from wagmi (reconnects on load, follows account and chain changes).
  const account = useAccount();
  const address = (account.address ?? null) as Address | null;
  const chainId = account.chainId ?? null;
  const connector = account.connector;
  const connecting = account.status === 'connecting' || account.status === 'reconnecting';
  const { openConnectModal } = useConnectModal();
  const { disconnect: disconnectWallet } = useDisconnect();
  const { switchChainAsync } = useSwitchChain();

  useEffect(() => {
    const t = (localStorage.getItem('hedgora:theme') as 'dark' | 'light') || 'dark';
    setTheme(t);
    localStorage.removeItem('hedgora:demo'); // demo mode was removed; drop the old flag
  }, []);
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((t) => { const n = t === 'dark' ? 'light' : 'dark'; localStorage.setItem('hedgora:theme', n); return n; });
  }, []);

  const connect = useCallback(() => {
    setWalletError(null);
    openConnectModal?.();
  }, [openConnectModal]);

  const disconnect = useCallback(() => {
    disconnectWallet();
    setLive({ status: 'idle', usdc: null, eurc: null, gas: null, block: null, at: null });
  }, [disconnectWallet]);

  const switchNetwork = useCallback(async () => {
    setWalletError(null);
    const rejected = (e: any) => e?.code === 4001 || e?.name === 'UserRejectedRequestError';
    const unknownChain = (e: any) => e?.code === 4902 || e?.cause?.code === 4902 || e?.data?.originalError?.code === 4902;
    try {
      await switchChainAsync({ chainId: net.chainId });
      return;
    } catch (e: any) {
      if (rejected(e)) { setWalletError('Network switch was rejected.'); return; }
      if (!unknownChain(e)) { setWalletError(e?.shortMessage || e?.message || 'Network switch failed.'); return; }
    }
    // The wallet does not have this chain yet (4902). wagmi may already have added it while handling that error,
    // so try the switch once more before asking the wallet to add the chain again (a second add prompt is confusing).
    try {
      await switchChainAsync({ chainId: net.chainId });
      return;
    } catch (e: any) {
      if (rejected(e)) { setWalletError('Network switch was rejected.'); return; }
      if (!unknownChain(e)) { setWalletError(e?.shortMessage || e?.message || 'Network switch failed.'); return; }
    }
    // Add Arc with the network details shown on the Settings page, then switch.
    try {
      const provider = (await connector?.getProvider()) as Eip1193Provider | undefined;
      if (!provider) throw new Error(`This wallet cannot add networks. Add ${net.label} manually: chain ID ${net.chainId}, RPC ${net.rpc}.`);
      await provider.request({
        method: 'wallet_addEthereumChain',
        params: [{
          chainId: net.hex,
          chainName: net.label,
          nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 },
          rpcUrls: [net.rpc],
          blockExplorerUrls: [net.explorer],
        }],
      });
      await switchChainAsync({ chainId: net.chainId });
    } catch (e: any) {
      if (rejected(e)) setWalletError('Network was not added. The request was rejected in the wallet.');
      else setWalletError(e?.shortMessage || e?.message || `Could not add ${net.label} to the wallet.`);
    }
  }, [net, connector, switchChainAsync]);

  const source: DataSource = !address ? 'disconnected' : chainId !== net.chainId ? 'wrong-network' : 'live';
  const walletNetwork = networkByChainId(chainId);
  const setNetwork = useCallback((id: NetworkId) => setSelectedNetwork(id), []);

  // Switching network, account or wallet chain invalidates every live read: never show one wallet's or one
  // network's balance under another's name, not even while the new read is in flight.
  useEffect(() => { reqId.current++; setLive({ status: 'idle', usdc: null, eurc: null, gas: null, block: null, at: null }); }, [network, address, chainId]);

  const refresh = useCallback(async () => {
    if (!address || chainId !== net.chainId) return;
    const client = publicClient(net.id);
    const { USDC, EURC } = net.tokens;
    const id = ++reqId.current;
    setLive((l) => ({ ...l, status: 'loading', error: undefined }));
    try {
      const block = await client.getBlockNumber();
      const [gas, usdc6, eurc6] = await Promise.all([
        client.getBalance({ address, blockNumber: block }),
        client.readContract({ address: USDC.address, abi: erc20Abi, functionName: 'balanceOf', args: [address], blockNumber: block }),
        client.readContract({ address: EURC.address, abi: erc20Abi, functionName: 'balanceOf', args: [address], blockNumber: block }),
      ]);
      if (id !== reqId.current) return;
      setLive({ status: 'ok', gas, block, at: Date.now(),
        usdc: usdc6 * 10n ** BigInt(18 - USDC.decimals), eurc: eurc6 * 10n ** BigInt(18 - EURC.decimals) });
    } catch (e: any) {
      if (id !== reqId.current) return;
      // keep the last good values but mark them stale — never substitute fake balances
      setLive((l) => ({ ...l, status: 'error', error: e?.shortMessage || e?.message || 'RPC request failed' }));
    }
  }, [address, chainId, net]);

  useEffect(() => {
    if (source !== 'live') return;
    refresh();
    const t = setInterval(refresh, 30_000);
    return () => clearInterval(t);
  }, [source, refresh]);

  const value = useMemo<AppState>(() => ({
    theme, toggleTheme, source, network, net, setNetwork, walletNetwork, hasProvider: true, address, chainId, connecting, walletError,
    connect, disconnect, switchNetwork, live, refresh,
    explorer: net.explorer,
  }), [theme, toggleTheme, source, network, net, setNetwork, walletNetwork, address, chainId, connecting, walletError, connect, disconnect, switchNetwork, live, refresh]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const shortAddr = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
