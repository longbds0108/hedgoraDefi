'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPublicClient, erc20Abi, http, type Address } from 'viem';
import { ARC_TESTNET_HEX, ARC_TESTNET_ID, arcTestnet, EURC_ERC20, EXPLORER, USDC_ERC20, type Stable } from './chain';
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
  usdc: bigint | null;     // WAD-normalised from 6-decimal ERC-20 interface
  eurc: bigint | null;     // WAD-normalised from 6-decimal EURC ERC-20
  gas: bigint | null;      // native USDC, 18 decimals (already WAD)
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

const client = createPublicClient({ chain: arcTestnet, transport: http(undefined, { timeout: 12_000, retryCount: 2 }) });

export function AppProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [demo, setDemoState] = useState(false);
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
      await eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: ARC_TESTNET_HEX }] });
    } catch (e: any) {
      if (e?.code === 4902) {
        try {
          await eth.request({ method: 'wallet_addEthereumChain', params: [{
            chainId: ARC_TESTNET_HEX, chainName: 'Arc Testnet',
            nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 },
            rpcUrls: arcTestnet.rpcUrls.default.http, blockExplorerUrls: [EXPLORER],
          }] });
        } catch (e2: any) { setWalletError(e2?.message || 'Could not add Arc Testnet.'); }
      } else setWalletError(e?.code === 4001 ? 'Network switch was rejected.' : e?.message || 'Network switch failed.');
    }
  }, []);

  const source: DataSource = demo ? 'demo' : !address ? 'disconnected' : chainId !== ARC_TESTNET_ID ? 'wrong-network' : 'live';

  const refresh = useCallback(async () => {
    if (!address || chainId !== ARC_TESTNET_ID) return;
    const id = ++reqId.current;
    setLive((l) => ({ ...l, status: 'loading', error: undefined }));
    try {
      const block = await client.getBlockNumber();
      const [gas, usdc6, eurc6] = await Promise.all([
        client.getBalance({ address, blockNumber: block }),
        client.readContract({ address: USDC_ERC20.address, abi: erc20Abi, functionName: 'balanceOf', args: [address], blockNumber: block }),
        client.readContract({ address: EURC_ERC20.address, abi: erc20Abi, functionName: 'balanceOf', args: [address], blockNumber: block }),
      ]);
      if (id !== reqId.current) return;
      setLive({ status: 'ok', gas, block, at: Date.now(),
        usdc: usdc6 * 10n ** BigInt(18 - USDC_ERC20.decimals), eurc: eurc6 * 10n ** BigInt(18 - EURC_ERC20.decimals) });
    } catch (e: any) {
      if (id !== reqId.current) return;
      // keep the last good values but mark them stale — never substitute fake balances
      setLive((l) => ({ ...l, status: 'error', error: e?.shortMessage || e?.message || 'RPC request failed' }));
    }
  }, [address, chainId]);

  useEffect(() => {
    if (source !== 'live') return;
    refresh();
    const t = setInterval(refresh, 30_000);
    return () => clearInterval(t);
  }, [source, refresh]);

  const value = useMemo<AppState>(() => ({
    theme, toggleTheme, demo, setDemo, source, hasProvider, address, chainId, connecting, walletError,
    connect, disconnect, switchNetwork, live, refresh,
    positions: demoPositions, policies, setPolicies: (fn) => setPoliciesState(fn),
    reserves, setReserve: (asset, fn) => setReservesState((r) => ({ ...r, [asset]: fn(r[asset]) })),
    activity, pushActivity: (e) => setActivity((a) => [e, ...a]),
    explorer: EXPLORER,
  }), [theme, toggleTheme, demo, setDemo, source, hasProvider, address, chainId, connecting, walletError, connect, disconnect, switchNetwork, live, refresh, policies, reserves, activity]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const shortAddr = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
