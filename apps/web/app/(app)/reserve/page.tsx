'use client';

import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { PageHeader } from '@/components/app-shell';
import { AllocationBar } from '@/components/charts';
import { SourceGate, TxFlowModal } from '@/components/source-gate';
import { AnimatedNumber, DemoTag, Kv, Modal, Notice, PolicyBadge, TokenIcon } from '@/components/ui';
import { IArrowDown, IArrowUp } from '@/components/icons';
import { useApp } from '@/lib/app-state';
import { STABLES, type Stable } from '@/lib/chain';
import { policiesIn, reserveSummary } from '@/lib/derive';
import { fmtAmt, toNum, toWad } from '@/lib/risk';

export default function ReservePage() {
  return (
    <div className="page-container">
      <PageHeader title="Reserve vault" sub="USDC and EURC set aside for automatic repayments. One owner-scoped ledger per stablecoin: free plus allocated." />
      <SourceGate what="your reserve balance"><Suspense><DemoReserve /></Suspense></SourceGate>
    </div>
  );
}

function DemoReserve() {
  const { reserves, setReserve, policies, positions, activity, pushActivity, net } = useApp();
  const params = useSearchParams();
  const [asset, setAsset] = useState<Stable>(params.get('asset') === 'EURC' ? 'EURC' : 'USDC');
  const reserve = reserves[asset];
  const assetPolicies = policiesIn(asset, policies, positions);
  const res = reserveSummary(reserve, assetPolicies);
  const [mode, setMode] = useState<'deposit' | 'withdraw' | null>(null);
  const [amount, setAmount] = useState('');
  const [tx, setTx] = useState(false);
  useEffect(() => { if (params.get('deposit')) setMode('deposit'); }, [params]);

  const amt = toWad(amount);
  const max = mode === 'deposit' ? reserve.walletBalance : res.free;
  const error = amount === '' ? null : amt === null ? 'Enter a valid amount' : amt === 0n ? 'Amount must be greater than 0'
    : mode === 'deposit' && amt > reserve.walletBalance ? `Exceeds wallet ${asset} balance`
    : mode === 'withdraw' && amt > res.free ? 'Only free balance can be withdrawn. Reduce or revoke an allocation first.' : null;
  const valid = amt !== null && amt > 0n && !error;
  const allocations = assetPolicies.filter((p) => p.status === 'active' || p.status === 'paused');
  const history = activity.filter((e) => (e.asset ?? 'USDC') === asset && (e.kind === 'deposit' || e.kind === 'withdrawal' || (e.kind === 'failed' && e.title.includes('Deposit'))));

  const done = () => {
    if (!amt) return;
    if (mode === 'deposit') setReserve(asset, (r) => ({ ...r, totalDeposited: r.totalDeposited + amt, walletBalance: r.walletBalance - amt }));
    else setReserve(asset, (r) => ({ ...r, totalWithdrawn: r.totalWithdrawn + amt, walletBalance: r.walletBalance + amt }));
    pushActivity({ id: `e${Date.now()}`, kind: mode === 'deposit' ? 'deposit' : 'withdrawal', title: mode === 'deposit' ? 'Reserve deposit' : 'Reserve withdrawal', time: 'just now', amount: amt, asset, status: 'simulated' });
  };

  return (
    <>
      <div className="tabs asset-tabs" role="tablist" aria-label="Reserve asset">
        {STABLES.map((a) => (
          <button key={a} role="tab" aria-selected={asset === a} onClick={() => { setAsset(a); setMode(null); }}>
            <TokenIcon symbol={a} size={20} />{a}<span className="muted small">{fmtAmt(reserveSummary(reserves[a], policiesIn(a, policies, positions)).current)}</span>
          </button>
        ))}
      </div>
      <div className="grid-2-1">
        <div className="card stack-lg">
          <div className="between">
            <div className="stack-sm" style={{ gap: 4 }}>
              <span className="metric-label">Current reserve <DemoTag>demo</DemoTag></span>
              <span className="metric-value" style={{ fontSize: 'clamp(32px, 4vw, 48px)' }}>
                <AnimatedNumber value={toNum(res.current)} format={(n) => n.toLocaleString('en-US', { maximumFractionDigits: 2 })} /> <span className="muted" style={{ fontSize: 18 }}>{asset}</span>
              </span>
            </div>
            <div className="row-wrap">
              <button className="btn btn-secondary" onClick={() => { setMode('withdraw'); setAmount(''); }}><IArrowUp size={16} />Withdraw</button>
              <button className="btn btn-primary" onClick={() => { setMode('deposit'); setAmount(''); }}><IArrowDown size={16} />Deposit</button>
            </div>
          </div>
          <AllocationBar total={toNum(res.current)} unit={asset} segments={[
            ...allocations.map((p, i) => ({ label: `Policy #${p.id}`, value: toNum(p.allocation), color: i % 2 ? 'var(--accent)' : 'var(--primary)' })),
            { label: 'Free', value: toNum(res.free), color: 'var(--border-strong)' },
          ]} />
          <div className="grid-3" style={{ gap: 12 }}>
            <div className="inset"><div className="tiny muted">Free</div><div className="mono" style={{ fontSize: 20 }}>{fmtAmt(res.free, 2)}</div><div className="tiny muted">withdrawable</div></div>
            <div className="inset"><div className="tiny muted">Allocated</div><div className="mono" style={{ fontSize: 20 }}>{fmtAmt(res.allocated, 2)}</div><div className="tiny muted">reserved for policies</div></div>
            <div className="inset"><div className="tiny muted">Used for repayments</div><div className="mono" style={{ fontSize: 20 }}>{fmtAmt(reserve.usedForRepayments, 2)}</div><div className="tiny muted">cumulative, not current</div></div>
          </div>
        </div>
        <div className="card stack">
          <div className="card-title">Ledger</div>
          <Kv items={[
            ['Total deposited', `${fmtAmt(reserve.totalDeposited, 2)} ${asset}`],
            ['Total withdrawn', `${fmtAmt(reserve.totalWithdrawn, 2)} ${asset}`],
            ['Spent on repayments', `${fmtAmt(reserve.usedForRepayments, 2)} ${asset}`],
            ['Current = free + allocated', `${fmtAmt(res.current, 2)} ${asset}`],
          ]} />
          <p className="tiny muted">The reserve does not earn yield. {asset} here only repays {asset}-denominated debt; there is no currency conversion inside a repayment.</p>
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <div className="card-header"><div><div className="card-title">Allocation by policy</div><div className="card-sub">Usage limits per policy</div></div></div>
          {allocations.length === 0 ? <p className="muted small">No {asset} allocations. Your full {asset} reserve is free.</p> : (
            <div className="data-table-wrapper">
              <table className="data-table">
                <thead><tr><th>Policy</th><th>Position</th><th className="r">Allocated</th><th className="r">Per exec</th><th className="r">Daily left</th><th>Status</th></tr></thead>
                <tbody>{allocations.map((p) => {
                  const pos = positions.find((x) => x.id === p.positionId)!;
                  return (
                    <tr key={p.id}>
                      <td className="mono">#{p.id}</td><td>{pos.collateral.symbol}/{pos.debt.symbol}</td>
                      <td className="r mono">{fmtAmt(p.allocation)}</td><td className="r mono">{fmtAmt(p.maxPerExecution)}</td>
                      <td className="r mono">{fmtAmt(p.dailyLimit - p.spentToday)}</td><td><PolicyBadge status={p.status} /></td>
                    </tr>
                  );
                })}</tbody>
              </table>
            </div>
          )}
        </div>
        <div className="card">
          <div className="card-header"><div><div className="card-title">History</div><div className="card-sub">Deposits and withdrawals</div></div></div>
          <ol className="timeline">
            {history.map((e) => (
              <li key={e.id} data-tone={e.kind === 'failed' ? 'warning' : 'info'}>
                <span className="t-title">{e.title}{e.amount ? ` · ${fmtAmt(e.amount)} ${asset}` : ''}</span>
                <span className="t-meta">{e.time} · {e.status === 'simulated-failure' ? 'rejected (simulated)' : 'simulated, no tx hash'}</span>
              </li>
            ))}
          </ol>
        </div>
      </div>

      <Modal open={!!mode && !tx} onClose={() => setMode(null)} title={mode === 'deposit' ? `Deposit ${asset}` : `Withdraw ${asset}`}
        footer={<><button className="btn btn-secondary" onClick={() => setMode(null)}>Cancel</button><button className="btn btn-primary" disabled={!valid} onClick={() => setTx(true)}>Review</button></>}>
        <div className="field">
          <div className="field-label"><label htmlFor="amt">Amount</label><span className="muted">{mode === 'deposit' ? 'Wallet' : 'Free'}: <span className="mono">{fmtAmt(max, 2)}</span></span></div>
          <div className="input-group" data-invalid={!!error}>
            <input id="amt" inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} aria-invalid={!!error} aria-describedby="amt-err" autoFocus />
            <button className="btn btn-ghost btn-sm" onClick={() => setAmount(String(toNum(max)))}>Max</button>
            <span className="suffix">{asset}</span>
          </div>
          {error && <span className="field-error" id="amt-err" role="alert">{error}</span>}
        </div>
        <Kv items={[
          ['Token', `${asset} on ${net.label} · ${net.tokens[asset].address.slice(0, 6)}…${net.tokens[asset].address.slice(-4)} · ${net.tokens[asset].decimals} decimals`],
          ['Contract', 'ReserveVault (not deployed)'],
          ...(mode === 'deposit' ? [['Allowance needed', amt ? `${fmtAmt(amt, 2)} ${asset} (exact)` : '—'] as [string, string]] : []),
          ['Network fee', 'Paid in native USDC, estimated at simulation'],
        ]} />
        {mode === 'deposit' && <Notice tone="neutral">Approval and deposit are two separate signatures. Hedgora never requests an unlimited allowance.</Notice>}
        {mode === 'withdraw' && res.allocated > 0n && <Notice tone="warning">Allocated funds ({fmtAmt(res.allocated)} {asset}) stay locked for their policies. Withdrawing free balance does not reduce current protection, but leaves less room for new policies.</Notice>}
      </Modal>

      <TxFlowModal open={tx} onClose={() => { setTx(false); setMode(null); }} title={mode === 'deposit' ? `Deposit ${asset}` : `Withdraw ${asset}`}
        needsApproval={mode === 'deposit'}
        call={[['Function', <span key="f" className="mono">{mode === 'deposit' ? `deposit(${asset}, amount)` : `withdraw(${asset}, amount)`}</span>], ['Amount', amt ? `${fmtAmt(amt, 2)} ${asset}` : '—'], ['Contract', 'ReserveVault (not deployed)']]}
        onDemoDone={done} />
    </>
  );
}
