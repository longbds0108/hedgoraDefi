'use client';

import { useState } from 'react';
import { PageHeader } from '@/components/app-shell';
import { SourceGate } from '@/components/source-gate';
import { Drawer, Kv, Notice } from '@/components/ui';
import { useApp } from '@/lib/app-state';
import type { ActivityEvent, EventKind } from '@/lib/demo';
import { fmtAmt, fmtHf } from '@/lib/risk';

const FILTERS: [string, (e: ActivityEvent) => boolean][] = [
  ['All', () => true], ['Repayments', (e) => e.kind === 'repayment'], ['Deposits', (e) => e.kind === 'deposit'], ['Withdrawals', (e) => e.kind === 'withdrawal'],
  ['Policies', (e) => e.kind === 'policy'], ['Failed', (e) => e.kind === 'failed'], ['Monitoring', (e) => e.kind === 'monitoring'],
];
const KIND: Record<EventKind, string> = { repayment: 'Repayment', deposit: 'Deposit', withdrawal: 'Withdrawal', policy: 'Policy', failed: 'Failed', monitoring: 'Monitoring' };
const PAGE = 8;

function StatusBadge({ e }: { e: ActivityEvent }) {
  if (e.status === 'skipped') return <span className="badge">Off-chain skip</span>;
  if (e.status === 'simulated-failure') return <span className="badge badge-danger">Failed · simulated</span>;
  return <span className="badge badge-demo">Simulated</span>;
}

export default function ActivityPage() {
  return (
    <div className="page-container">
      <PageHeader title="Activity" sub="Proof of protection. Confirmed transactions, failed receipts, keeper skips and simulations are always labelled apart." />
      <SourceGate what="your protection history"><DemoActivity /></SourceGate>
    </div>
  );
}

function DemoActivity() {
  const { activity } = useApp();
  const [f, setF] = useState(0);
  const [page, setPage] = useState(0);
  const [sel, setSel] = useState<ActivityEvent | null>(null);
  const list = activity.filter(FILTERS[f][1]);
  const pages = Math.max(1, Math.ceil(list.length / PAGE));
  const shown = list.slice(page * PAGE, page * PAGE + PAGE);

  return (
    <>
      <Notice tone="warning" title="No on-chain evidence yet">Every row below is simulated demo data and has no transaction hash. Confirmed executions will link to the Arc Testnet explorer once contracts are deployed.</Notice>
      <div className="card stack">
        <div className="tabs" role="tablist" aria-label="Filter activity">
          {FILTERS.map(([l], i) => <button key={l} role="tab" aria-selected={f === i} onClick={() => { setF(i); setPage(0); }}>{l}</button>)}
        </div>
        {shown.length === 0 ? <p className="muted small" style={{ padding: '32px 0', textAlign: 'center' }}>No events in this category.</p> : (
          <div className="data-table-wrapper">
            <table className="data-table">
              <thead><tr><th>Event</th><th>Type</th><th>Time</th><th>Position</th><th className="r">Amount</th><th>Status</th><th>Tx hash</th></tr></thead>
              <tbody>{shown.map((e) => (
                <tr key={e.id} className="clickable" onClick={() => setSel(e)} tabIndex={0} onKeyDown={(k) => k.key === 'Enter' && setSel(e)}>
                  <td style={{ fontWeight: 500 }}>{e.title}</td><td className="muted">{KIND[e.kind]}</td><td className="mono small">{e.time}</td>
                  <td className="mono small">{e.positionId ?? '—'}</td><td className="r mono">{e.amount ? `${fmtAmt(e.amount)} USDC` : '—'}</td>
                  <td><StatusBadge e={e} /></td><td className="muted small">None</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
        <div className="between small">
          <span className="muted">{list.length} events · page {page + 1} of {pages}</span>
          <div className="row"><button className="btn btn-secondary btn-sm" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>Previous</button><button className="btn btn-secondary btn-sm" disabled={page >= pages - 1} onClick={() => setPage((p) => p + 1)}>Next</button></div>
        </div>
      </div>
      <Drawer open={!!sel} onClose={() => setSel(null)} title={sel?.title ?? ''} sub={sel ? `${KIND[sel.kind]} · ${sel.time}` : undefined}>
        {sel && <>
          <div className="row-wrap"><StatusBadge e={sel} /><span className="tiny muted">No transaction hash: {sel.status === 'skipped' ? 'keeper decided off-chain not to submit' : 'demo simulation'}</span></div>
          <Kv items={[
            ['Position', sel.positionId ?? '—'], ['Policy', sel.policyId ? `#${sel.policyId}` : '—'], ['Amount', sel.amount ? `${fmtAmt(sel.amount, 2)} USDC` : '—'],
            ...(sel.detail?.hfBefore !== undefined ? [['HF before → after', `${fmtHf(sel.detail.hfBefore)}${sel.detail.hfAfter ? ` → ${fmtHf(sel.detail.hfAfter)}` : ''}`] as [string, string]] : []),
            ...(sel.detail?.debtBefore !== undefined ? [['Debt before → after', `${fmtAmt(sel.detail.debtBefore)} → ${fmtAmt(sel.detail.debtAfter ?? 0n)} USDC`] as [string, string]] : []),
            ...(sel.detail?.oracle ? [['Oracle reference', sel.detail.oracle] as [string, string]] : []),
          ]} />
          {sel.detail?.trigger && <div className="inset small">{sel.detail.trigger}</div>}
          {sel.detail?.reason && <Notice tone={sel.status === 'simulated-failure' ? 'danger' : 'neutral'}>{sel.detail.reason}</Notice>}
          {sel.kind === 'repayment' && (
            <section className="stack-sm">
              <h3 className="card-title">Execution timeline</h3>
              <ol className="timeline">
                <li data-tone="info"><span className="t-title">Keeper detected HF ≤ trigger</span><span className="t-meta">candidate · off-chain</span></li>
                <li data-tone="info"><span className="t-title">executeProtection simulated</span><span className="t-meta">id 1 · version 1 · deadline set</span></li>
                <li data-tone="info"><span className="t-title">Contract re-validated policy, oracle freshness, limits</span><span className="t-meta">on-chain checks</span></li>
                <li data-tone="success"><span className="t-title">Adapter repaid exact position</span><span className="t-meta">1,000 USDC spent · debt −1,000</span></li>
                <li data-tone="success"><span className="t-title">Post-conditions passed · ProtectionExecuted</span><span className="t-meta">simulated, no receipt</span></li>
              </ol>
            </section>
          )}
        </>}
      </Drawer>
    </>
  );
}
