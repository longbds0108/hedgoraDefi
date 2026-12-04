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
import { policiesIn, reserveSummary, viewPosition } from '@/lib/derive';
import type { Policy } from '@/lib/demo';
import { RiskCurve } from '@/components/charts';
import { compute, divW, fmtAmt, fmtHf, fmtMoney, mulW, toNum, type LimitReason } from '@/lib/risk';

const LIMIT_TEXT: Record<LimitReason, string> = { target: 'Target reached', debt: 'Full debt repaid', allocation: 'Clamped by allocation', 'per-execution': 'Clamped by per-execution cap', daily: 'Clamped by daily limit' };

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
  const { source, net } = useApp();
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
      {source !== 'demo' && <p className="tiny muted" style={{ marginTop: -12 }}>Create policy is unavailable: no verified Hedgora deployment on {net.label}.</p>}
      <SourceGate what="your protection policies">
        {wizard ? <ProtectionWizard initialPositionId={wizard.positionId} editing={wizard.editing} onClose={close} />
          : <PolicyList onCreate={() => setWizard({})} onEdit={(p) => setWizard({ editing: p })} />}
      </SourceGate>
    </>
  );
}

function PolicyList({ onCreate, onEdit }: { onCreate: () => void; onEdit: (p: Policy) => void }) {
  const { policies, setPolicies, positions, reserves, activity, pushActivity } = useApp();
  const [confirm, setConfirm] = useState<{ p: Policy; action: 'pause' | 'resume' | 'revoke' } | null>(null);
  const res = reserveSummary(reserves.USDC, policiesIn('USDC', policies, positions));
  const resE = reserveSummary(reserves.EURC, policiesIn('EURC', policies, positions));
  const assetOf = (p: Policy) => positions.find((x) => x.id === p.positionId)?.debt.symbol ?? 'USDC';
  const visible = policies.filter((p) => p.status !== 'revoked');
  const executions = activity.filter((e) => e.kind === 'repayment').length;

  const apply = (p: Policy, action: 'pause' | 'resume' | 'revoke') => {
    setPolicies((ps) => ps.map((x) => x.id !== p.id ? x : action === 'pause' ? { ...x, status: 'paused' } : action === 'resume' ? { ...x, status: 'active' } : { ...x, status: 'revoked', version: x.version + 1, allocation: 0n }));
    pushActivity({ id: `e${Date.now()}`, kind: 'policy', asset: assetOf(p), title: `Policy #${p.id} ${action === 'pause' ? 'paused' : action === 'resume' ? 'resumed' : 'revoked'}`, time: 'just now', positionId: p.positionId, policyId: p.id, status: 'simulated',
      detail: { trigger: action === 'revoke' ? `${fmtAmt(p.allocation)} ${assetOf(p)} released to free balance. Old requests invalid.` : undefined } });
  };

  return (
    <>
      <div className="metric-grid">
        <Metric label="Active policies" value={policies.filter((p) => p.status === 'active').length} tag={<DemoTag>demo</DemoTag>} foot="Configuration state" />
        <Metric label="Paused" value={policies.filter((p) => p.status === 'paused').length} foot="Keeper will not execute" />
        <Metric label="Allocated reserve" value={fmtAmt(res.allocated)} foot={`USDC · plus ${fmtAmt(resE.allocated)} EURC`} />
        <Metric label="Confirmed executions" value="0" foot={`On-chain. ${executions} simulated in demo`} />
      </div>

      <div className="notice">
        <span className="status-dot is-idle" style={{ marginTop: 6 }} />
        <div><strong>Monitoring: not running</strong> · No keeper heartbeat in demo mode. An active policy is a configuration; it is only protected while a keeper is monitoring.</div>
      </div>

      {visible.length === 0 ? (
        <div className="card"><EmptyState icon={<IShield />} title="No policies yet" body="Choose a position, set a trigger and target, cap the spending and allocate reserve." action={<button className="btn btn-primary" onClick={onCreate}><IPlus size={16} />Create policy</button>} /></div>
      ) : (
        <div className="stack-lg">
          {visible.map((p) => {
            const pos = positions.find((x) => x.id === p.positionId)!;
            const sym = pos.debt.symbol;
            const v = viewPosition(pos, policies);
            const dailyLeft = p.dailyLimit - p.spentToday;
            const usedPct = toNum(p.dailyLimit) > 0 ? (toNum(p.spentToday) / toNum(p.dailyLimit)) * 100 : 0;
            // Execution preview: price at which HF reaches the trigger, p = trigger × debt / (qty × LT)
            const trigPrice = divW(mulW(p.trigger, pos.debt.amount), mulW(pos.collateral.quantity, pos.lt));
            const x = compute({ quantity: pos.collateral.quantity, price: trigPrice, debt: pos.debt.amount, lt: pos.lt, trigger: p.trigger, target: p.target,
              allocation: p.status === 'active' ? p.allocation : 0n, maxPerExecution: p.maxPerExecution, remainingDaily: dailyLeft });
            return (
              <article key={p.id} className={`policy-console${p.status === 'active' ? ' running-light-border' : ''}`}>
                <header className="policy-console-head">
                  <div className="row-wrap">
                    <span className="label">Policy #{p.id} · v{p.version}</span>
                    <Pair c={pos.collateral} d={pos.debt} sub={`${pos.protocol} · ${pos.id}`} />
                  </div>
                  <PolicyBadge status={p.status} />
                </header>
                <div className="grid-control">
                  <section className="pc-col" aria-label="Policy configuration">
                    <span className="label">01 · Configuration</span>
                    <div className="hf-row">
                      <div className="mini-stat"><span className="label">Current HF</span><span className="value"><HfValue hf={v.r.hf} trigger={p.trigger} /></span></div>
                      <div className="mini-stat"><span className="label">Trigger</span><span className="value t-warning">{fmtHf(p.trigger)}</span></div>
                      <div className="mini-stat"><span className="label">Target</span><span className="value t-success">{fmtHf(p.target)}</span></div>
                    </div>
                    <div className="stack-sm">
                      <div className="between small"><span className="muted">Daily limit used (UTC)</span><span className="mono">{fmtAmt(p.spentToday)} / {fmtAmt(p.dailyLimit)}</span></div>
                      <div className="meter" role="img" aria-label={`${Math.round(usedPct)}% of daily limit used`}><span style={{ width: `${usedPct}%`, background: usedPct >= 100 ? 'var(--danger)' : 'var(--primary)' }} /></div>
                    </div>
                    <dl className="kv small">
                      <div><dt>Reserve allocation</dt><dd>{fmtAmt(p.allocation)} {sym}</dd></div>
                      <div><dt>Max per execution</dt><dd>{fmtAmt(p.maxPerExecution)} {sym}</dd></div>
                      <div><dt>Cooldown</dt><dd>{p.cooldownMin >= 60 ? `${p.cooldownMin / 60} h` : `${p.cooldownMin} min`}</dd></div>
                      <div><dt>Expiry</dt><dd>{p.expiry}</dd></div>
                      <div><dt>Last execution</dt><dd>{p.lastExecution ? <>{p.lastExecution} <span className="t-warning">(demo)</span></> : 'Never'}</dd></div>
                    </dl>
                    <div className="row-wrap">
                      <button className="btn btn-secondary btn-sm" onClick={() => onEdit(p)}>Edit</button>
                      {p.status === 'active' && <button className="btn btn-secondary btn-sm" onClick={() => setConfirm({ p, action: 'pause' })}><IPause size={14} />Pause</button>}
                      {p.status === 'paused' && <button className="btn btn-secondary btn-sm" onClick={() => setConfirm({ p, action: 'resume' })}><IPlay size={14} />Resume</button>}
                      <Link className="btn btn-ghost btn-sm" href="/activity"><IClock size={14} />History</Link>
                      <button className="btn btn-danger-outline btn-sm" style={{ marginLeft: 'auto' }} onClick={() => setConfirm({ p, action: 'revoke' })}><ITrash size={14} />Revoke</button>
                    </div>
                  </section>
                  <section className="pc-col" aria-label="Risk visualization">
                    <span className="label">02 · Risk visualization</span>
                    <RiskCurve sign={sym === 'EURC' ? '€' : '$'} price={toNum(trigPrice)} quantity={toNum(pos.collateral.quantity)} lt={toNum(pos.lt)} debt={toNum(pos.debt.amount)}
                      postDebt={toNum(x.postDebt)} trigger={toNum(p.trigger)} target={toNum(p.target)} />
                    <p className="tiny muted">Dashed line marks the trigger price for this position. Current price {fmtMoney(pos.collateral.price, sym)} ({pos.collateral.symbol}/{sym === 'EURC' ? 'EUR' : 'USD'}, mock oracle).</p>
                  </section>
                  <section className="pc-col" aria-label="Execution preview">
                    <span className="label">03 · Execution preview</span>
                    <div className="stack-sm">
                      <span className="label">Trigger price</span>
                      <span className="ed-num">{fmtMoney(trigPrice, sym)}</span>
                    </div>
                    <div className="preview-grid">
                      <div><span className="label">Repay</span><span className="ed-num">{fmtAmt(x.actualRepay)}</span><p>of {fmtAmt(x.desiredRepay)} {sym} needed</p></div>
                      <div><span className="label">HF after</span><span className={`ed-num ${x.state === 'partial' ? 't-warning' : x.state === 'insufficient' ? 't-danger' : ''}`}>{fmtHf(x.postHF)}</span><p>{x.limitedBy ? LIMIT_TEXT[x.limitedBy] : p.status === 'paused' ? 'Paused, will not execute' : '—'}</p></div>
                    </div>
                    {p.allocation < p.maxPerExecution && p.status === 'active' && (
                      <Notice tone="warning" title="Allocation below per-execution limit">The next execution can repay at most {fmtAmt(p.allocation)} {sym}, so it may only partially protect the position.</Notice>
                    )}
                    <p className="tiny muted">Estimate from the deterministic risk engine. The contract re-computes at execution time.</p>
                  </section>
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
            <li>{fmtAmt(confirm.p.allocation)} {assetOf(confirm.p)} is released back to your free reserve balance.</li>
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
