'use client';

import { Fragment, useState } from 'react';
import { PageHeader } from '@/components/app-shell';
import { SourceGate } from '@/components/source-gate';
import { Kv, Notice } from '@/components/ui';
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
  const [open, setOpen] = useState<string | null>(null);
  const toggle = (id: string) => setOpen((o) => (o === id ? null : id));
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
              <tbody>{shown.map((e) => {
                const isOpen = open === e.id;
                return (
                  <Fragment key={e.id}>
                    <tr className="clickable" aria-expanded={isOpen} aria-controls={`rec-${e.id}`} onClick={() => toggle(e.id)} tabIndex={0}
                      onKeyDown={(k) => { if (k.key === 'Enter' || k.key === ' ') { k.preventDefault(); toggle(e.id); } }}>
                      <td><span className="row"><span className="expand-caret" aria-hidden>{isOpen ? '−' : '+'}</span><span style={{ fontWeight: 500 }}>{e.title}</span></span></td>
                      <td className="muted">{KIND[e.kind]}</td><td className="mono small">{e.time}</td>
                      <td className="mono small">{e.positionId ?? '—'}</td><td className="r mono">{e.amount ? `${fmtAmt(e.amount)} ${e.asset ?? 'USDC'}` : '—'}</td>
                      <td><StatusBadge e={e} /></td><td className="muted small">None</td>
                    </tr>
                    {isOpen && (
                      <tr className="expand-row" id={`rec-${e.id}`}>
                        <td colSpan={7}><Record e={e} /></td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}</tbody>
            </table>
          </div>
        )}
        <div className="between small">
          <span className="muted">{list.length} events · page {page + 1} of {pages}</span>
          <div className="row"><button className="btn btn-secondary btn-sm" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>Previous</button><button className="btn btn-secondary btn-sm" disabled={page >= pages - 1} onClick={() => setPage((p) => p + 1)}>Next</button></div>
        </div>
      </div>
    </>
  );
}

function Record({ e }: { e: ActivityEvent }) {
  return (
    <div className="record">
      <div className="stack">
        <span className="label">Execution record · {e.id}</span>
        <Kv items={[
          ['Position', e.positionId ?? '—'], ['Policy', e.policyId ? `#${e.policyId}` : '—'], ['Amount', e.amount ? `${fmtAmt(e.amount, 2)} ${e.asset ?? 'USDC'}` : '—'],
          ...(e.detail?.hfBefore !== undefined ? [['HF before → after', `${fmtHf(e.detail.hfBefore)}${e.detail.hfAfter ? ` → ${fmtHf(e.detail.hfAfter)}` : ''}`] as [string, string]] : []),
          ...(e.detail?.debtBefore !== undefined ? [['Debt before → after', `${fmtAmt(e.detail.debtBefore)} → ${fmtAmt(e.detail.debtAfter ?? 0n)} ${e.asset ?? 'USDC'}`] as [string, string]] : []),
          ...(e.detail?.oracle ? [['Oracle reference', e.detail.oracle] as [string, string]] : []),
          ['Transaction', e.status === 'skipped' ? 'None · keeper decided off-chain not to submit' : 'None · demo simulation'],
        ]} />
        {e.detail?.trigger && <p className="small secondary">{e.detail.trigger}</p>}
        {e.detail?.reason && <Notice tone={e.status === 'simulated-failure' ? 'danger' : 'neutral'}>{e.detail.reason}</Notice>}
      </div>
      {e.kind === 'repayment' ? (
        <ol className="term-log" aria-label="Execution timeline">
          <li><span>01</span>Keeper detected HF ≤ trigger <em>candidate · off-chain</em></li>
          <li><span>02</span>executeProtection simulated <em>id 1 · version 1 · deadline set</em></li>
          <li><span>03</span>Contract re-validated policy, oracle freshness, limits <em>on-chain checks</em></li>
          <li><span>04</span>Adapter repaid exact position <em>{e.amount ? `${fmtAmt(e.amount)} ${e.asset ?? 'USDC'} spent · debt −${fmtAmt(e.amount)}` : 'amount n/a'}</em></li>
          <li className="ok"><span>05</span>Post-conditions passed · ProtectionExecuted <em>simulated, no receipt</em></li>
        </ol>
      ) : (
        <ol className="term-log" aria-label="Event log">
          <li><span>01</span>{KIND[e.kind]} event recorded <em>{e.time}</em></li>
          <li className={e.status === 'simulated-failure' ? 'err' : ''}><span>02</span>{e.status === 'skipped' ? 'No transaction submitted' : e.status === 'simulated-failure' ? 'Rejected in simulation' : 'Applied in demo state only'} <em>no tx hash</em></li>
        </ol>
      )}
    </div>
  );
}
