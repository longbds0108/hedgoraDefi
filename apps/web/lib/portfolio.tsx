'use client';

/**
 * Live Hedgora state for the connected wallet, plus the transaction runner.
 * Reads come from lib/hedgora.ts at one block; writes go simulate → wallet signature → receipt.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { type Abi, type Address, type Hex } from 'viem';
import { getAccount, getWalletClient, switchChain } from 'wagmi/actions';
import { useApp } from './app-state';
import { wagmiConfig } from './wallet-config';
import { explainError, readActivity, readClient, readPortfolio, type ActivityResult, type Portfolio } from './hedgora';

export interface TxCall { address: Address; abi: Abi; functionName: string; args?: readonly unknown[] }
export interface TxStepDef { label: string; call: TxCall }
export type TxStepState = 'waiting' | 'simulating' | 'signing' | 'mining' | 'done' | 'failed';
export interface TxStep { label: string; state: TxStepState; hash?: Hex; error?: string }
export interface TxRun { id: number; title: string; steps: TxStep[]; done: boolean; ok: boolean }

interface PortfolioState {
  enabled: boolean;
  /** True on a read-only network (Arc Mainnet): every write is blocked and the UI says why. */
  readOnly: boolean;
  data: Portfolio | null;
  status: 'idle' | 'loading' | 'ok' | 'error';
  error?: string;
  reload: (minBlock?: bigint) => Promise<void>;
  activity: ActivityResult | null;
  activityStatus: 'idle' | 'loading' | 'ok' | 'error';
  activityError?: string;
  loadActivity: (force?: boolean) => Promise<void>;
  run: TxRun | null;
  busy: boolean;
  /** Runs the steps in order; stops at the first failure. Resolves true when every step is mined successfully. */
  send: (title: string, steps: TxStepDef[]) => Promise<boolean>;
  clearRun: () => void;
}

const Ctx = createContext<PortfolioState | null>(null);
export const usePortfolio = () => {
  const c = useContext(Ctx);
  if (!c) throw new Error('usePortfolio outside PortfolioProvider');
  return c;
};

export function PortfolioProvider({ children }: { children: ReactNode }) {
  const { source, net, address, refresh: refreshWallet } = useApp();
  const enabled = source === 'live' && net.deployed && !!address;
  const readOnly = net.readOnly;
  const [data, setData] = useState<Portfolio | null>(null);
  const [status, setStatus] = useState<PortfolioState['status']>('idle');
  const [error, setError] = useState<string>();
  const [activity, setActivity] = useState<ActivityResult | null>(null);
  const [activityStatus, setActivityStatus] = useState<PortfolioState['activityStatus']>('idle');
  const [activityError, setActivityError] = useState<string>();
  const [run, setRun] = useState<TxRun | null>(null);
  const [busy, setBusy] = useState(false);
  const req = useRef(0);
  const actAt = useRef(0);
  const key = `${net.id}:${address ?? ''}`;

  // A different wallet or network invalidates everything already shown.
  useEffect(() => {
    req.current++;
    setData(null); setStatus('idle'); setError(undefined);
    setActivity(null); setActivityStatus('idle'); actAt.current = 0;
    setRun(null);
  }, [key]);

  /** `minBlock`: after a transaction, keep re-reading until the RPC has caught up with its receipt block. */
  const reload = useCallback(async (minBlock?: bigint) => {
    if (!enabled || !address) return;
    const id = ++req.current;
    setStatus('loading');
    try {
      let p = await readPortfolio(net, address);
      for (let i = 0; minBlock && p.block < minBlock && i < 5; i++) {
        await new Promise((r) => setTimeout(r, 1_000));
        p = await readPortfolio(net, address);
      }
      if (id !== req.current) return;
      setData(p); setStatus('ok'); setError(undefined);
    } catch (e: any) {
      if (id !== req.current) return;
      setStatus('error'); setError(e?.shortMessage || e?.message || 'Read failed');
    }
  }, [enabled, address, net]);

  useEffect(() => {
    if (!enabled) return;
    reload();
    const t = setInterval(() => { if (!document.hidden) reload(); }, 20_000);
    return () => clearInterval(t);
  }, [enabled, reload]);

  const dataRef = useRef(data);
  dataRef.current = data;
  const loadActivity = useCallback(async (force = false) => {
    if (!enabled || !address) return;
    // The explorer API is rate limited: reuse a result younger than 30 s unless forced by a new transaction.
    if (!force && Date.now() - actAt.current < 30_000) return;
    actAt.current = Date.now();
    const k = key;
    setActivityStatus('loading');
    try {
      const ids = dataRef.current?.policies.map((p) => p.id) ?? [];
      const r = await readActivity(net, address, ids);
      if (k !== `${net.id}:${address}`) return;
      setActivity(r); setActivityStatus('ok'); setActivityError(undefined);
    } catch (e: any) {
      setActivityStatus('error'); setActivityError(e?.shortMessage || e?.message || 'Could not read events');
    }
  }, [enabled, address, net, key]);

  const send = useCallback(async (title: string, defs: TxStepDef[]) => {
    if (typeof window === 'undefined' || !address || !enabled || readOnly) return false;
    const runId = Date.now();
    const steps: TxStep[] = defs.map((d) => ({ label: d.label, state: 'waiting' }));
    const update = (i: number, s: Partial<TxStep>) => {
      steps[i] = { ...steps[i], ...s };
      setRun((r) => (r && r.id === runId ? { ...r, steps: [...steps] } : r));
    };
    setRun({ id: runId, title, steps: [...steps], done: false, ok: false });
    setBusy(true);
    const pub = readClient(net);
    let ok = true;
    let lastBlock: bigint | undefined;
    for (let i = 0; i < defs.length; i++) {
      const { call } = defs[i];
      let sentHash: Hex | undefined;
      try {
        // The wallet may have changed account or network since the page loaded: check right before signing.
        const acct = getAccount(wagmiConfig);
        if (acct.chainId !== net.chainId) throw new Error(`Your wallet is on another network. Switch it to ${net.label} (chain ${net.chainId}) and try again. Nothing was sent.`);
        if (String(acct.address ?? '').toLowerCase() !== address.toLowerCase()) throw new Error('The wallet account changed. Reconnect with the account shown in Hedgora. Nothing was sent.');
        // wagmi's cached chain can be stale: mobile wallets often switch network without telling the page.
        // Ask the connector for the chain the wallet is really on, and switch it before signing if needed.
        const walletChain = acct.connector ? await acct.connector.getChainId() : acct.chainId;
        if (walletChain !== net.chainId) await switchChain(wagmiConfig, { chainId: net.chainId });
        update(i, { state: 'simulating' });
        // Simulation catches every revert before the wallet opens, with the decoded reason.
        const { request } = await pub.simulateContract({ account: address, ...(call as any) });
        update(i, { state: 'signing' });
        const wallet = await getWalletClient(wagmiConfig, { chainId: net.chainId });
        const hash = await wallet.writeContract(request as any);
        sentHash = hash;
        update(i, { state: 'mining', hash });
        const rcpt = await pub.waitForTransactionReceipt({ hash, timeout: 180_000, pollingInterval: 1_000 });
        lastBlock = rcpt.blockNumber;
        if (rcpt.status !== 'success') throw new Error('The transaction reverted on-chain.');
        update(i, { state: 'done' });
      } catch (e: any) {
        const timedOut = sentHash && /timed out|timeout/i.test(String(e?.name ?? '') + String(e?.shortMessage ?? e?.message ?? ''));
        update(i, { state: 'failed', error: timedOut
          ? 'Sent, but not confirmed after 3 minutes. It may still confirm: open the tx link and check before trying again, so it is not sent twice.'
          : explainError(e) });
        ok = false;
        break;
      }
    }
    setRun((r) => (r && r.id === runId ? { ...r, steps: [...steps], done: true, ok } : r));
    setBusy(false);
    await reload(lastBlock);
    refreshWallet();
    if (actAt.current) loadActivity(true);
    return ok;
  }, [address, enabled, net, readOnly, reload, refreshWallet, loadActivity]);

  const clearRun = useCallback(() => setRun(null), []);

  const value = useMemo<PortfolioState>(() => ({
    enabled, readOnly, data, status, error, reload, activity, activityStatus, activityError, loadActivity, run, busy, send, clearRun,
  }), [enabled, readOnly, data, status, error, reload, activity, activityStatus, activityError, loadActivity, run, busy, send, clearRun]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
