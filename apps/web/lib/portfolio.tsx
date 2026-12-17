'use client';

/**
 * Live Hedgora state for the connected wallet, plus the transaction runner.
 * Reads come from lib/hedgora.ts at one block; writes go simulate → wallet signature → receipt.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { type Abi, type Address, type Hex, type WalletClient } from 'viem';
import { getAccount, getWalletClient, switchChain } from 'wagmi/actions';
import { useApp } from './app-state';
import { wagmiConfig } from './wallet-config';
import { withPolicyTokens } from './policy-token';
import { explainError, readActivity, readClient, readPortfolio, type ActivityResult, type Portfolio } from './hedgora';

export interface TxCall { address: Address; abi: Abi; functionName: string; args?: readonly unknown[] }
/**
 * One wallet interaction. `call` sends a transaction (simulated first). `sign` asks for an off-chain signature
 * (an EIP-2612 permit, no gas): it runs instead of a transaction. `call` may be a function, built when the step
 * starts, so it can use what an earlier `sign` step produced.
 */
/** call may be a function, run right before its step: it can use a signature or a read made after earlier steps. */
export interface TxStepDef { label: string; call?: TxCall | (() => TxCall | Promise<TxCall>); sign?: (wallet: WalletClient) => Promise<void> }
export type TxStepState = 'waiting' | 'simulating' | 'signing' | 'mining' | 'done' | 'failed';
/** `to`: the contract called, linked on the explorer when a step fails before it has a hash. */
export interface TxStep { label: string; state: TxStepState; hash?: Hex; error?: string; to?: Address }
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
  loadActivity: (force?: boolean, minBlock?: bigint) => Promise<void>;
  run: TxRun | null;
  busy: boolean;
  /** Runs the steps in order; stops at the first failure. Resolves true when every step is mined successfully. */
  send: (title: string, steps: TxStepDef[]) => Promise<boolean>;
  /**
   * Transactions only (no `sign` steps). One wallet prompt through EIP-5792 wallet_sendCalls when the wallet says it
   * can run the calls atomically on this chain; otherwise the same steps one by one through `send`.
   */
  sendBatch: (title: string, steps: TxStepDef[]) => Promise<boolean>;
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

  const loadActivity = useCallback(async (force = false, minBlock?: bigint) => {
    if (!enabled || !address) return;
    // The explorer API is rate limited: reuse a result younger than 30 s unless forced by a new transaction.
    if (!force && Date.now() - actAt.current < 30_000) return;
    actAt.current = Date.now();
    const k = key;
    setActivityStatus('loading');
    try {
      const r = await readActivity(net, address, minBlock);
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
      const def = defs[i];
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
        const wallet = await getWalletClient(wagmiConfig, { chainId: net.chainId });
        if (def.sign) {
          update(i, { state: 'signing' });
          await def.sign(wallet);
          update(i, { state: 'done' });
          continue;
        }
        update(i, { state: 'simulating' });
        const call = typeof def.call === 'function' ? await def.call() : def.call;
        if (!call) throw new Error('Nothing to send.');
        update(i, { state: 'simulating', to: call.address });
        // Simulation catches every revert before the wallet opens, with the decoded reason.
        const { request } = await pub.simulateContract({ account: address, ...(call as any) });
        // Our own gas limit with a 20 % margin: a wallet's tight estimate can run a nonReentrant call out of gas
        // (seen on createPolicyWithDepositPermit: estimate 542,369, used 540,905). Unused gas is not charged.
        const est = await pub.estimateContractGas({ account: address, ...(call as any) }).catch(() => null);
        update(i, { state: 'signing' });
        const hash = await wallet.writeContract({ ...(request as any), ...(est ? { gas: (est * 12n) / 10n } : {}) });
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
    if (actAt.current) loadActivity(true, lastBlock);
    return ok;
  }, [address, enabled, net, readOnly, reload, refreshWallet, loadActivity]);

  const sendBatch = useCallback(async (title: string, defs: TxStepDef[]) => {
    if (typeof window === 'undefined' || !address || !enabled || readOnly) return false;
    // A step whose call is computed at run time (it reads chain state left by an earlier step) cannot go in one batch.
    if (defs.some((d) => typeof d.call === 'function' && d.call.constructor.name === 'AsyncFunction')) return send(title, defs);
    const calls = defs.map((d) => (typeof d.call === 'function' ? d.call() : d.call)).filter((c) => c && !(c instanceof Promise)) as TxCall[];
    let atomic = false;
    let wallet: WalletClient | undefined;
    try {
      const acct = getAccount(wagmiConfig);
      if (defs.length > 1 && calls.length === defs.length && acct.chainId === net.chainId) {
        wallet = await getWalletClient(wagmiConfig, { chainId: net.chainId });
        const caps: any = await wallet.getCapabilities({ account: address, chainId: net.chainId });
        atomic = ['supported', 'ready'].includes(caps?.atomic?.status);
      }
    } catch { atomic = false; }
    if (!atomic || !wallet) return send(title, defs);

    const runId = Date.now();
    const steps: TxStep[] = defs.map((d) => ({ label: d.label, state: 'waiting' }));
    const all = (s: Partial<TxStep>) => { for (let i = 0; i < steps.length; i++) steps[i] = { ...steps[i], ...s }; setRun((r) => (r && r.id === runId ? { ...r, steps: [...steps] } : r)); };
    setRun({ id: runId, title: `${title} (one wallet prompt)`, steps: [...steps], done: false, ok: false });
    setBusy(true);
    const pub = readClient(net);
    let ok = true;
    let lastBlock: bigint | undefined;
    try {
      all({ state: 'simulating' });
      // Later calls depend on earlier ones (approve, then deposit), so only the first can be simulated alone.
      await pub.simulateContract({ account: address, ...(calls[0] as any) });
      all({ state: 'signing' });
      const { id } = await wallet.sendCalls({ account: address, chain: net.chain, forceAtomic: true, calls: calls.map((c) => ({ to: c.address, abi: c.abi, functionName: c.functionName, args: c.args ?? [] })) as any });
      all({ state: 'mining' });
      const res = await wallet.waitForCallsStatus({ id, timeout: 180_000, pollingInterval: 1_000 });
      const rcpts = res.receipts ?? [];
      lastBlock = rcpts.length ? rcpts[rcpts.length - 1].blockNumber : undefined;
      if (res.status !== 'success' || rcpts.some((r) => r.status !== 'success')) throw new Error('The batch reverted on-chain.');
      const hash = rcpts.length ? rcpts[rcpts.length - 1].transactionHash : undefined;
      all({ state: 'done', hash });
    } catch (e: any) {
      all({ state: 'failed', error: explainError(e) });
      ok = false;
    }
    setRun((r) => (r && r.id === runId ? { ...r, steps: [...steps], done: true, ok } : r));
    setBusy(false);
    await reload(lastBlock);
    refreshWallet();
    if (actAt.current) loadActivity(true, lastBlock);
    return ok;
  }, [address, enabled, net, readOnly, reload, refreshWallet, loadActivity, send]);

  const clearRun = useCallback(() => setRun(null), []);
  const named = useMemo(() => (activity ? { ...activity, items: withPolicyTokens(activity.items, data?.policies) } : null), [activity, data?.policies]);

  const value = useMemo<PortfolioState>(() => ({
    enabled, readOnly, data, status, error, reload, activity: named, activityStatus, activityError, loadActivity, run, busy, send, sendBatch, clearRun,
  }), [enabled, readOnly, data, status, error, reload, named, activityStatus, activityError, loadActivity, run, busy, send, sendBatch, clearRun]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
