'use client';

import Link from 'next/link';
import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { PageHeader } from '@/components/app-shell';
import { ProtectionWizard } from '@/components/protection-wizard';
import { SourceGate } from '@/components/source-gate';
import { ConfirmDialog, DemoTag, EmptyState, HfValue, Metric, Notice, Pair, PolicyBadge } from '@/components/ui';
import { IClock, IPause, IPlay, IPlus, IShield, ITrash } from '@/components/icons';
import { useApp } from '@/lib/app-state';
import { reserveSummary, viewPosition } from '@/lib/derive';
import type { Policy } from '@/lib/demo';
import { fmtAmt, fmtHf, toNum } from '@/lib/risk';

export default function ProtectionPage() {
  return (
    <div className="page-container">
      <Suspense><ProtectionInner /></Suspense>
    </div>
  );
}

function ProtectionInner() {
  const params = useSearchParams();
  const router = useRouter();
  const { source } = useApp();
  const [wizard, setWizard] = useState<{ positionId?: string; editing?: Policy } | null>(null);
  useEffect(() => {
    const n = params.get('new');
    if (n && source === 'demo') setWizard({ positionId: n === '1' ? undefined : n });
  }, [params, source]);
  const close = () => { setWizard(null); router.replace('/protection', { scroll: false }); };

  return (
    <>
      <PageHeader title="Protection" sub="Create and manage bounded auto-repay policies. Every limit is enforced on-chain."
        actions={!wizard && <button className="btn btn-primary" onClick={() => source === 'demo' ? setWizard({}) : router.push('/protection')} disabled={source !== 'demo'}
          title={source !== 'demo' ? 'Requires a deployed Protection Manager' : undefined}><IPlus size={16} />Create policy</button>} />
      {source !== 'demo' && <p className="tiny muted" style={{ marginTop: -12 }}>Create policy is unavailable: no verified ArcShield deployment on Arc Testnet.</p>}
      <SourceGate what="your protection policies">
        {wizard ? <ProtectionWizard initialPositionId={wizard.positionId} editing={wizard.editing} onClose={close} />
          : <PolicyList onCreate={() => setWizard({})} onEdit={(p) => setWizard({ editing: p })} />}
      </SourceGate>
    </>
  );
}

function PolicyList({ onCreate, onEdit }: { onCreate: () => void; onEdit: (p: Policy) => void }) {
  const { policies, setPolicies, positions, reserve, activity, pushActivity } = useApp();
  const [confirm, setConfirm] = useState<{ p: Policy; action: 'pause' | 'resume' | 'revoke' } | null>(null);
  const res = reserveSummary(reserve, policies);
  const visible = policies.filter((p) => p.status !== 'revoked');
  const executions = activity.filter((e) => e.kind === 'repayment').length;

  const apply = (p: Policy, action: 'pause' | 'resume' | 'revoke') => {
    setPolicies((ps) => ps.map((x) => x.id !== p.id ? x : action === 'pause' ? { ...x, status: 'paused' } : action === 'resume' ? { ...x, status: 'active' } : { ...x, status: 'revoked', version: x.version + 1, allocation: 0n }));
    pushActivity({ id: `e${Date.now()}`, kind: 'policy', title: `Policy #${p.id} ${action === 'pause' ? 'paused' : action === 'resume' ? 'resumed' : 'revoked'}`, time: 'just now', positionId: p.positionId, policyId: p.id, status: 'simulated',
      detail: { trigger: action === 'revoke' ? `${fmtAmt(p.allocation)} USDC released to free balance. Old requests invalid.` : undefined } });
  };

  return (
    <>
      <div className="metric-grid">
        <Metric label="Active policies" value={policies.filter((p) => p.status === 'active').length} tag={<DemoTag>demo</DemoTag>} foot="Configuration state" />
        <Metric label="Paused" value={policies.filter((p) => p.status === 'paused').length} foot="Keeper will not execute" />
        <Metric label="Allocated reserve" value={fmtAmt(res.allocated)} foot={`USDC · ${fmtAmt(res.free)} free`} />
        <Metric label="Confirmed executions" value="0" foot={`On-chain. ${executions} simulated in demo`} />
      </div>

      <div className="notice">
        <span className="status-dot is-idle" style={{ marginTop: 6 }} />
        <div><strong>Monitoring: not running</strong> · No keeper heartbeat in demo mode. An active policy is a configuration; it is only protected while a keeper is monitoring.</div>
      </div>

      {visible.length === 0 ? (
        <div className="card"><EmptyState icon={<IShield />} title="No policies yet" body="Choose a position, set a trigger and target, cap the spending and allocate reserve." action={<button className="btn btn-primary" onClick={onCreate}><IPlus size={16} />Create policy</button>} /></div>
      ) : (
        <div className="grid-2">
          {visible.map((p) => {
            const pos = positions.find((x) => x.id === p.positionId)!;
            const v = viewPosition(pos, policies);
            const dailyLeft = p.dailyLimit - p.spentToday;
            const usedPct = toNum(p.dailyLimit) > 0 ? (toNum(p.spentToday) / toNum(p.dailyLimit)) * 100 : 0;
            return (
              <article key={p.id} className="card policy-card" style={p.status === 'active' ? { borderColor: 'color-mix(in srgb, var(--success) 45%, var(--border))' } : undefined}>
                <div className="between">
                  <div className="stack-sm" style={{ gap: 4 }}>
                    <span className="tiny muted mono">POLICY #{p.id} · v{p.version}</span>
                    <Pair c={pos.collateral} d={pos.debt} sub={`${pos.protocol} · ${pos.id}`} />
                  </div>
                  <PolicyBadge status={p.status} />
                </div>
                <div className="hf-row">
                  <div className="mini-stat"><span className="label">Current HF</span><span className="value"><HfValue hf={v.r.hf} trigger={p.trigger} /></span></div>
                  <div className="mini-stat"><span className="label">Trigger</span><span className="value t-warning">{fmtHf(p.trigger)}</span></div>
                  <div className="mini-stat"><span className="label">Target</span><span className="value t-success">{fmtHf(p.target)}</span></div>
                </div>
                <div className="stack-sm">
                  <div className="between small"><span className="muted">Daily limit used (UTC)</span><span className="mono">{fmtAmt(p.spentToday)} / {fmtAmt(p.dailyLimit)} USDC</span></div>
                  <div className="meter" role="img" aria-label={`${Math.round(usedPct)}% of daily limit used`}><span style={{ width: `${usedPct}%`, background: usedPct >= 100 ? 'var(--danger)' : 'var(--primary)' }} /></div>
                  <span className="tiny muted">{fmtAmt(dailyLeft)} USDC remaining today</span>
                </div>
                <dl className="kv small">
                  <div><dt>Reserve allocation</dt><dd>{fmtAmt(p.allocation)} USDC</dd></div>
                  <div><dt>Max per execution</dt><dd>{fmtAmt(p.maxPerExecution)} USDC</dd></div>
                  <div><dt>Cooldown</dt><dd>{p.cooldownMin >= 60 ? `${p.cooldownMin / 60} h` : `${p.cooldownMin} min`}</dd></div>
                  <div><dt>Expiry</dt><dd>{p.expiry}</dd></div>
                  <div><dt>Last execution</dt><dd>{p.lastExecution ? <>{p.lastExecution} <span className="t-warning">(demo)</span></> : 'Never'}</dd></div>
                </dl>
                {p.allocation < p.maxPerExecution && p.status === 'active' && (
                  <Notice tone="warning" title="Allocation below per-execution limit">The next execution can repay at most {fmtAmt(p.allocation)} USDC, so it may only partially protect the position.</Notice>
                )}
                <div className="row-wrap">
                  <button className="btn btn-secondary btn-sm" onClick={() => onEdit(p)}>Edit</button>
                  {p.status === 'active' && <button className="btn btn-secondary btn-sm" onClick={() => setConfirm({ p, action: 'pause' })}><IPause size={14} />Pause</button>}
                  {p.status === 'paused' && <button className="btn btn-secondary btn-sm" onClick={() => setConfirm({ p, action: 'resume' })}><IPlay size={14} />Resume</button>}
                  <Link className="btn btn-ghost btn-sm" href="/activity"><IClock size={14} />History</Link>
                  <button className="btn btn-danger-outline btn-sm" style={{ marginLeft: 'auto' }} onClick={() => setConfirm({ p, action: 'revoke' })}><ITrash size={14} />Revoke</button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {confirm && (
        <ConfirmDialog open onClose={() => setConfirm(null)} onConfirm={() => apply(confirm.p, confirm.action)}
          danger={confirm.action === 'revoke'}
          title={confirm.action === 'revoke' ? `Revoke policy #${confirm.p.id}?` : confirm.action === 'pause' ? `Pause policy #${confirm.p.id}?` : `Resume policy #${confirm.p.id}?`}
          confirmLabel={confirm.action === 'revoke' ? 'Revoke policy' : confirm.action === 'pause' ? 'Pause policy' : 'Resume policy'}>
          {confirm.action === 'revoke' && <ul className="small secondary" style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 6 }}>
            <li>The position will no longer be protected automatically.</li>
            <li>{fmtAmt(confirm.p.allocation)} USDC is released back to your free reserve balance.</li>
            <li>Pending keeper requests for this policy become invalid once the revoke confirms. A keeper transaction already ordered before it may still execute.</li>
            <li>This cannot be undone. You can create a new policy later.</li>
          </ul>}
          {confirm.action === 'pause' && <p className="small secondary">Automatic execution stops once the pause confirms. The allocation stays reserved for this policy until you revoke or edit it.</p>}
          {confirm.action === 'resume' && <p className="small secondary">The contract re-checks expiry, allocation, adapter and position before re-activating.</p>}
          <Notice tone="neutral">Demo mode: the change is applied in this browser only.</Notice>
        </ConfirmDialog>
      )}
    </>
  );
}
