'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useApp } from '@/lib/app-state';
import { CONTRACTS_DEPLOYED, EURC_ERC20, FAUCET_URL, NOT_DEPLOYED_REASON, USDC_ERC20, explorerAddress } from '@/lib/chain';
import { fmtAmt } from '@/lib/risk';
import { EmptyState, Kv, Modal, Notice } from './ui';
import { IAlert, ICheck, IFlask, ILayers, IRefresh, IWallet } from './icons';

/**
 * Decides what a page may show. Demo → children (labelled). Live → `live` slot or the honest
 * "not deployed" state. Never substitutes demo numbers for live data.
 */
export function SourceGate({ children, live, what = 'your positions' }: { children: ReactNode; live?: ReactNode; what?: string }) {
  const { source, connect, connecting, hasProvider, switchNetwork, setDemo } = useApp();
  if (source === 'demo') return <>{children}</>;
  if (source === 'disconnected') {
    return (
      <div className="card">
        <EmptyState icon={<IWallet />} title="Connect a wallet"
          body={<>Connect a wallet on Arc Testnet to load {what}. No balances are shown until real on-chain data is read.{!hasProvider && <><br />No browser wallet was detected.</>}</>}
          action={<>
            <button className="btn btn-primary" onClick={connect} disabled={connecting}>{connecting ? 'Connecting…' : 'Connect wallet'}</button>
            <button className="btn btn-secondary" onClick={() => setDemo(true)}>Explore with demo data</button>
          </>} />
      </div>
    );
  }
  if (source === 'wrong-network') {
    return (
      <div className="card">
        <EmptyState icon={<IAlert />} title="Wrong network" body="Hedgora runs on Arc Testnet (chain 5042002). Switch networks in your wallet to continue. Nothing is read from other chains."
          action={<><button className="btn btn-primary" onClick={switchNetwork}>Switch to Arc Testnet</button><button className="btn btn-secondary" onClick={() => setDemo(true)}>Explore demo</button></>} />
      </div>
    );
  }
  return <>{live ?? <NotDeployed what={what} />}</>;
}

export function LiveWalletCard() {
  const { live, refresh, address } = useApp();
  const stale = live.status === 'error';
  return (
    <div className="card">
      <div className="card-header">
        <div><div className="card-title">Wallet on Arc Testnet</div><div className="card-sub">Read directly from RPC at a fixed block</div></div>
        <button className="btn btn-secondary btn-sm" onClick={refresh} disabled={live.status === 'loading'}><IRefresh size={14} />{live.status === 'loading' ? 'Reading…' : 'Refresh'}</button>
      </div>
      {live.status === 'loading' && live.usdc === null ? (
        <div className="stack-sm"><div className="skeleton-loader" /><div className="skeleton-loader" /><div className="skeleton-loader" /></div>
      ) : (
        <Kv items={[
          ['USDC balance (ERC-20, 6 dp)', live.usdc !== null ? `${fmtAmt(live.usdc, 2)} USDC` : '—'],
          ['EURC balance (ERC-20, 6 dp)', live.eurc !== null ? `${fmtAmt(live.eurc, 2)} EURC` : '—'],
          ['Gas balance (native USDC, 18 dp)', live.gas !== null ? `${fmtAmt(live.gas, 4)} USDC` : '—'],
          ['Block', live.block?.toString() ?? '—'],
          ['Read at', live.at ? new Date(live.at).toLocaleTimeString() : '—'],
          ['Token contracts', <span key="u" className="row-wrap" style={{ gap: 12, justifyContent: 'flex-end' }}>
            <a className="link" href={explorerAddress(USDC_ERC20.address)} target="_blank" rel="noreferrer">USDC ↗</a>
            <a className="link" href={explorerAddress(EURC_ERC20.address)} target="_blank" rel="noreferrer">EURC ↗</a></span>],
        ]} />
      )}
      {stale && <div style={{ marginTop: 12 }}><Notice tone="warning" role="alert" title="RPC unavailable, showing last values as stale">{live.error}</Notice></div>}
      {address && (live.usdc === 0n || live.eurc === 0n) && <p className="tiny muted" style={{ marginTop: 12 }}>No testnet {live.usdc === 0n && live.eurc === 0n ? 'USDC or EURC' : live.usdc === 0n ? 'USDC' : 'EURC'} yet? The <a className="link" href={FAUCET_URL} target="_blank" rel="noreferrer">Circle faucet ↗</a> sends both on Arc Testnet.</p>}
    </div>
  );
}

export function NotDeployed({ what }: { what: string }) {
  const { setDemo } = useApp();
  return (
    <div className="grid-2-1">
      <div className="card">
        <EmptyState icon={<ILayers />} title="No Hedgora deployment found"
          body={<>{NOT_DEPLOYED_REASON} Without a verified Protection Manager, Reserve Vault and lending adapter, {what} cannot be read. Nothing is shown in their place.</>}
          action={<><button className="btn btn-primary" onClick={() => setDemo(true)}>Explore with demo data</button><Link className="btn btn-secondary" href="/simulator">Open simulator</Link></>} />
      </div>
      <LiveWalletCard />
    </div>
  );
}

/* ---------- Transaction lifecycle (Blueprint §6) ---------- */
export type TxStepKey = 'approve' | 'validate' | 'simulate' | 'sign' | 'submit' | 'confirm';
const LABELS: Record<TxStepKey, string> = {
  approve: 'Approve exact token allowance', validate: 'Validate inputs & chain', simulate: 'Simulate contract call',
  sign: 'Awaiting wallet signature', submit: 'Submitted, waiting for receipt', confirm: 'Confirmed',
};

export function TxFlowModal({ open, onClose, title, call, needsApproval, onDemoDone }: {
  open: boolean; onClose: () => void; title: string; call: [string, ReactNode][]; needsApproval?: boolean; onDemoDone: () => void;
}) {
  const { source } = useApp();
  const steps: TxStepKey[] = [...(needsApproval ? ['approve' as const] : []), 'validate', 'simulate', 'sign', 'submit', 'confirm'];
  const [i, setI] = useState(-1);
  const [done, setDone] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => { if (open) { setI(-1); setDone(false); } return () => clearTimeout(timer.current); }, [open]);
  const isDemo = source === 'demo';
  const blocked = !isDemo && !CONTRACTS_DEPLOYED;

  const run = () => {
    if (!isDemo) return;
    let k = 0; setI(0);
    const next = () => {
      k += 1;
      if (k >= steps.length) { setDone(true); onDemoDone(); return; }
      setI(k); timer.current = setTimeout(next, 520);
    };
    timer.current = setTimeout(next, 520);
  };

  const stateOf = (idx: number) => {
    if (blocked) return steps[idx] === 'validate' ? 'done' : steps[idx] === 'simulate' ? 'blocked' : 'todo';
    if (done || idx < i) return 'done';
    if (idx === i) return 'active';
    return 'todo';
  };

  return (
    <Modal open={open} onClose={onClose} title={title} footer={
      done ? <button className="btn btn-primary" onClick={onClose}>Close</button> : <>
        <button className="btn btn-secondary" onClick={onClose}>Cancel</button>
        {blocked ? <button className="btn btn-primary" disabled aria-describedby="tx-blocked">Sign transaction</button>
          : <button className="btn btn-primary" onClick={run} disabled={i >= 0}>{isDemo ? 'Run demo flow' : 'Sign transaction'}</button>}
      </>}>
      <div className="stack-sm">
        <span className="tiny muted">Contract call preview</span>
        <Kv items={call} />
      </div>
      <ol className="tx-steps" aria-label="Transaction progress">
        {steps.map((s, idx) => {
          const st = stateOf(idx);
          const label = !isDemo ? LABELS[s] : s === 'confirm' ? 'Demo record created (not on-chain)' : s === 'sign' ? 'Signature (simulated in demo)' : s === 'submit' ? 'Broadcast (skipped in demo)' : s === 'approve' ? 'Approve exact allowance (simulated)' : LABELS[s];
          return (
            <li key={s} data-state={st}>
              <span className="bullet">{st === 'done' ? <ICheck size={12} /> : st === 'blocked' ? '!' : idx + 1}</span>
              <span>{label}</span>
              <span className="tiny muted">{st === 'active' ? '…' : ''}</span>
            </li>
          );
        })}
      </ol>
      <div aria-live="polite">
        {blocked && <span id="tx-blocked"><Notice tone="warning" title="Simulation blocked">{NOT_DEPLOYED_REASON}</Notice></span>}
        {isDemo && !done && <Notice tone="neutral" title="Demo mode">Steps are simulated locally. No wallet prompt appears and no transaction is broadcast.</Notice>}
        {isDemo && done && <Notice tone="info" title="Demo complete">Recorded in this browser session only. It has no transaction hash and nothing changed on-chain.</Notice>}
      </div>
    </Modal>
  );
}

export function ComingSoonIcon() { return <IFlask />; }
