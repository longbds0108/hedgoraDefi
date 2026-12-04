'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { erc20Abi, type Address } from 'viem';
import { NETWORKS, networkByChainId, type ArcNetwork, type NetworkId, type Stable } from './chain';
import { publicClient, setSelectedNetwork, useSelectedNetwork } from './network';
import { demoActivity, demoPolicies, demoPositions, demoReserves, type ActivityEvent, type Policy, type Position, type ReserveLedger } from './demo';

type Eip1193 = {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
  on?: (ev: string, fn: (...a: any[]) => void) => void;
  removeListener?: (ev: string, fn: (...a: any[]) => void) => void;
};
declare global { interface Window { ethereum?: Eip1193 } }

export type DataSource = 'demo' | 'disconnected' | 'wrong-network' | 'live';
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
  demo: boolean;
  setDemo: (v: boolean) => void;
  source: DataSource;
  /** Network selected in Hedgora (Mainnet or Testnet). */
  network: NetworkId;
  net: ArcNetwork;
  setNetwork: (id: NetworkId) => void;
  /** The Arc network the wallet is on, if it is one (may differ from `net`). */
  walletNetwork: ArcNetwork | null;
  hasProvider: boolean;
  address: Address | null;
  chainId: number | null;
  connecting: boolean;
  walletError: string | null;
  connect: () => Promise<void>;
  disconnect: () => void;
  switchNetwork: () => Promise<void>;
  live: LiveReads;
  refresh: () => void;
  // demo-only mutable state (never written to chain)
  positions: Position[];
  policies: Policy[];
  setPolicies: (fn: (p: Policy[]) => Policy[]) => void;
  reserves: Record<Stable, ReserveLedger>;
  setReserve: (asset: Stable, fn: (r: ReserveLedger) => ReserveLedger) => void;
  activity: ActivityEvent[];
  pushActivity: (e: ActivityEvent) => void;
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
  const [demo, setDemoState] = useState(false);
  const network = useSelectedNetwork();
  const net = NETWORKS[network];
  const [hasProvider, setHasProvider] = useState(false);
  const [address, setAddress] = useState<Address | null>(null);
  const [chainId, setChainId] = useState<number | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [live, setLive] = useState<LiveReads>({ status: 'idle', usdc: null, eurc: null, gas: null, block: null, at: null });
  const [policies, setPoliciesState] = useState<Policy[]>(demoPolicies);
  const [reserves, setReservesState] = useState(demoReserves);
  const [activity, setActivity] = useState<ActivityEvent[]>(demoActivity);
  const reqId = useRef(0);

  useEffect(() => {
    const t = (localStorage.getItem('hedgora:theme') as 'dark' | 'light') || 'dark';
    setTheme(t);
    setDemoState(localStorage.getItem('hedgora:demo') === '1');
    setHasProvider(typeof window !== 'undefined' && !!window.ethereum);
  }, []);
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((t) => { const n = t === 'dark' ? 'light' : 'dark'; localStorage.setItem('hedgora:theme', n); return n; });
  }, []);
  const setDemo = useCallback((v: boolean) => { localStorage.setItem('hedgora:demo', v ? '1' : '0'); setDemoState(v); }, []);

  // Wallet events
  useEffect(() => {
    const eth = window.ethereum;
    if (!eth?.on) return;
    const onAccounts = (a: string[]) => setAddress((a[0] as Address) ?? null);
    const onChain = (c: string) => setChainId(parseInt(c, 16));
    eth.on('accountsChanged', onAccounts);
    eth.on('chainChanged', onChain);
    // silent reconnect if already authorised
    eth.request({ method: 'eth_accounts' }).then((a) => {
      const list = a as string[];
      if (list?.[0] && localStorage.getItem('hedgora:connected') === '1') {
        setAddress(list[0] as Address);
        eth.request({ method: 'eth_chainId' }).then((c) => setChainId(parseInt(c as string, 16)));
      }
    }).catch(() => {});
    return () => { eth.removeListener?.('accountsChanged', onAccounts); eth.removeListener?.('chainChanged', onChain); };
  }, [hasProvider]);

  const connect = useCallback(async () => {
    const eth = window.ethereum;
    if (!eth) { setWalletError('No browser wallet detected. Install an EVM wallet such as MetaMask or Rabby.'); return; }
    setConnecting(true); setWalletError(null);
    try {
      const accts = (await eth.request({ method: 'eth_requestAccounts' })) as string[];
      setAddress((accts[0] as Address) ?? null);
      setChainId(parseInt((await eth.request({ method: 'eth_chainId' })) as string, 16));
      localStorage.setItem('hedgora:connected', '1');
    } catch (e: any) {
      setWalletError(e?.code === 4001 ? 'Connection request was rejected in the wallet.' : e?.message || 'Wallet connection failed.');
    } finally { setConnecting(false); }
  }, []);

  const disconnect = useCallback(() => {
    localStorage.removeItem('hedgora:connected');
    setAddress(null); setChainId(null);
    setLive({ status: 'idle', usdc: null, eurc: null, gas: null, block: null, at: null });
  }, []);

  const switchNetwork = useCallback(async () => {
    const eth = window.ethereum;
    if (!eth) return;
    setWalletError(null);
    try {
      await eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: net.hex }] });
    } catch (e: any) {
      if (e?.code === 4902) {
        try {
          await eth.request({ method: 'wallet_addEthereumChain', params: [{
            chainId: net.hex, chainName: net.label,
            nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 },
            rpcUrls: [net.rpc], blockExplorerUrls: [net.explorer],
          }] });
        } catch (e2: any) { setWalletError(e2?.message || `Could not add ${net.label}.`); }
      } else setWalletError(e?.code === 4001 ? 'Network switch was rejected.' : e?.message || 'Network switch failed.');
    }
  }, [net]);

  const source: DataSource = demo ? 'demo' : !address ? 'disconnected' : chainId !== net.chainId ? 'wrong-network' : 'live';
  const walletNetwork = networkByChainId(chainId);
  const setNetwork = useCallback((id: NetworkId) => setSelectedNetwork(id), []);

  // Switching network invalidates every live read: never show one network's balance under the other's name.
  useEffect(() => { reqId.current++; setLive({ status: 'idle', usdc: null, eurc: null, gas: null, block: null, at: null }); }, [network]);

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
    theme, toggleTheme, demo, setDemo, source, network, net, setNetwork, walletNetwork, hasProvider, address, chainId, connecting, walletError,
    connect, disconnect, switchNetwork, live, refresh,
    positions: demoPositions, policies, setPolicies: (fn) => setPoliciesState(fn),
    reserves, setReserve: (asset, fn) => setReservesState((r) => ({ ...r, [asset]: fn(r[asset]) })),
    activity, pushActivity: (e) => setActivity((a) => [e, ...a]),
    explorer: net.explorer,
  }), [theme, toggleTheme, demo, setDemo, source, network, net, setNetwork, walletNetwork, hasProvider, address, chainId, connecting, walletError, connect, disconnect, switchNetwork, live, refresh, policies, reserves, activity]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const shortAddr = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
