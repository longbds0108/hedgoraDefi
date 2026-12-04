'use client';

import { useEffect, useMemo, useState } from 'react';
import { useApp } from '@/lib/app-state';
import { policiesIn, reserveSummary, viewPosition } from '@/lib/derive';
import type { Policy } from '@/lib/demo';
import { compute, fmtAmt, fmtHf, fmtMoney, toNum, toWad, validatePolicy, w } from '@/lib/risk';
import { HfGauge } from './charts';
import { TxFlowModal } from './source-gate';
import { Notice, Pair, RiskBadge } from './ui';
import { IArrowRight, ICheck } from './icons';

const STEPS = ['Position', 'Trigger', 'Limits', 'Reserve', 'Review'] as const;
const COOLDOWNS = [[15, '15 min'], [60, '1 hour'], [240, '4 hours'], [1440, '24 hours']] as const;

export function ProtectionWizard({ initialPositionId, editing, onClose }: { initialPositionId?: string; editing?: Policy; onClose: () => void }) {
  const { positions, policies, setPolicies, reserves, pushActivity } = useApp();
  const [step, setStep] = useState(editing ? 1 : initialPositionId ? 1 : 0);
  const [positionId, setPositionId] = useState(editing?.positionId ?? initialPositionId ?? '');
  const [f, setF] = useState({
    trigger: editing ? toNum(editing.trigger).toFixed(2) : '1.30',
    target: editing ? toNum(editing.target).toFixed(2) : '1.60',
    maxPerExecution: editing ? String(toNum(editing.maxPerExecution)) : '1000',
    dailyLimit: editing ? String(toNum(editing.dailyLimit)) : '1500',
    cooldown: editing ? editing.cooldownMin : 60,
    expiry: editing?.expiry ?? new Date(Date.now() + 90 * 864e5).toISOString().slice(0, 10),
    allocation: editing ? String(toNum(editing.allocation)) : '1000',
  });
  const [tx, setTx] = useState(false);
  const [touched, setTouched] = useState(false);
  const [completed, setCompleted] = useState(false);

  const view = positions.find((p) => p.id === positionId);
  // A policy spends only the reserve of its position's debt asset (USDC → USDC, EURC → EURC).
  const sym = view?.debt.symbol ?? 'USDC';
  const res = reserveSummary(reserves[sym], policiesIn(sym, policies, positions));
  const freeForThis = res.free + (editing ? editing.allocation : 0n);
  // New policy: default the allocation to what this asset's reserve can actually fund.
  useEffect(() => {
    if (!editing && positionId) setF((s) => ({ ...s, allocation: String(Math.min(1000, toNum(res.free))) }));
  }, [positionId]); // eslint-disable-line react-hooks/exhaustive-deps
  const parsed = useMemo(() => {
    const g = (s: string) => toWad(s) ?? -1n;
    const v = { trigger: g(f.trigger), target: g(f.target), maxPerExecution: g(f.maxPerExecution), dailyLimit: g(f.dailyLimit), allocation: g(f.allocation), freeReserve: freeForThis };
    const errs: Record<string, string> = { ...validatePolicy(v) };
    for (const k of ['trigger', 'target', 'maxPerExecution', 'dailyLimit', 'allocation'] as const) if (v[k] < 0n) errs[k] = 'Enter a valid number';
    const today = new Date().toISOString().slice(0, 10);
    if (!f.expiry || f.expiry <= today) errs.expiry = 'Expiry must be a future date';
    return { v, errs };
  }, [f, freeForThis]);

  const stepErrors: Record<number, string[]> = {
    0: positionId ? [] : ['position'],
    1: ['trigger', 'target'].filter((k) => parsed.errs[k]),
    2: ['maxPerExecution', 'dailyLimit', 'expiry'].filter((k) => parsed.errs[k]),
    3: ['allocation'].filter((k) => parsed.errs[k]),
    4: [],
  };
  const canNext = stepErrors[step].length === 0;

  const preview = view ? compute({
    quantity: view.collateral.quantity, price: view.collateral.price, debt: view.debt.amount, lt: view.lt,
    trigger: parsed.v.trigger, target: parsed.v.target, allocation: parsed.v.allocation, maxPerExecution: parsed.v.maxPerExecution, remainingDaily: parsed.v.dailyLimit,
  }) : null;
  const shock = view ? compute({
    quantity: view.collateral.quantity, price: (view.collateral.price * 80n) / 100n, debt: view.debt.amount, lt: view.lt,
    trigger: parsed.v.trigger, target: parsed.v.target, allocation: parsed.v.allocation, maxPerExecution: parsed.v.maxPerExecution, remainingDaily: parsed.v.dailyLimit,
  }) : null;

  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF((s) => ({ ...s, [k]: k === 'cooldown' ? Number(e.target.value) : e.target.value }));
  const err = (k: string) => (touched || step > 0) && parsed.errs[k] ? <span className="field-error" id={`pw-${k}-err`}>{parsed.errs[k]}</span> : null;
  const input = (k: 'trigger' | 'target' | 'maxPerExecution' | 'dailyLimit' | 'allocation', label: string, suffix?: string, hint?: string) => (
    <div className="field">
      <label className="field-label" htmlFor={`pw-${k}`}>{label}</label>
      <div className="input-group" data-invalid={!!parsed.errs[k]}>
        <input id={`pw-${k}`} inputMode="decimal" value={f[k]} onChange={set(k)} onBlur={() => setTouched(true)} aria-invalid={!!parsed.errs[k]} aria-describedby={parsed.errs[k] ? `pw-${k}-err` : undefined} />
        {suffix && <span className="suffix">{suffix}</span>}
      </div>
      {err(k) ?? (hint && <span className="field-hint">{hint}</span>)}
    </div>
  );

  const finish = () => {
    if (editing) {
      setPolicies((ps) => ps.map((p) => p.id === editing.id ? { ...p, version: p.version + 1, trigger: parsed.v.trigger, target: parsed.v.target, maxPerExecution: parsed.v.maxPerExecution, dailyLimit: parsed.v.dailyLimit, cooldownMin: f.cooldown, expiry: f.expiry, allocation: parsed.v.allocation } : p));
      pushActivity({ id: `e${Date.now()}`, kind: 'policy', title: `Policy #${editing.id} updated (v${editing.version + 1})`, time: 'just now', positionId, policyId: editing.id, status: 'simulated', detail: { trigger: 'Version bumped. Pending keeper requests for the old version are rejected.' } });
    } else {
      const id = Math.max(0, ...policies.map((p) => p.id)) + 1;
      setPolicies((ps) => [...ps, { id, positionId, status: 'active', version: 1, trigger: parsed.v.trigger, target: parsed.v.target, maxPerExecution: parsed.v.maxPerExecution, dailyLimit: parsed.v.dailyLimit, spentToday: 0n, cooldownMin: f.cooldown, expiry: f.expiry, allocation: parsed.v.allocation }]);
      pushActivity({ id: `e${Date.now()}`, kind: 'policy', asset: sym, title: `Policy #${id} created`, time: 'just now', positionId, policyId: id, amount: parsed.v.allocation, status: 'simulated', detail: { trigger: `Trigger ${f.trigger} · Target ${f.target} · Max ${f.maxPerExecution} / exec · ${f.dailyLimit} / day` } });
    }
  };

  const eligible = positions.map((p) => viewPosition(p, policies));

  return (
    <div className="grid-2-1" style={{ alignItems: 'start' }}>
      <section className="card stack-lg" aria-labelledby="wizard-title">
        <div className="between">
          <div><h2 id="wizard-title" className="card-title" style={{ fontSize: 20 }}>{editing ? `Edit policy #${editing.id}` : 'Create protection policy'}</h2>
            <div className="card-sub">Step {step + 1} of 5 · {STEPS[step]}</div></div>
          <button className="btn btn-ghost btn-sm" onClick={onClose}>Cancel</button>
        </div>
        <ol className="wizard-steps" aria-label="Progress">
          {STEPS.map((s, i) => (
            <li key={s} data-state={i < step ? 'done' : i === step ? 'active' : 'todo'} aria-current={i === step ? 'step' : undefined}>
              <span className="bar" /><span><span className="idx">0{i + 1}</span> <span className="label">{s}</span></span>
            </li>
          ))}
        </ol>

        {step === 0 && (
          <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="field-label" style={{ marginBottom: 10 }}>Choose the position to protect</legend>
            {eligible.map(({ p, policy, r }) => {
              const reason = !p.supported ? p.unsupportedReason : policy && policy.status !== 'revoked' ? `Already has policy #${policy.id}. One active policy per position.` : null;
              return (
                <button key={p.id} className="option-card" aria-pressed={positionId === p.id} disabled={!!reason} onClick={() => setPositionId(p.id)} aria-describedby={reason ? `why-${p.id}` : undefined}>
                  <div className="between"><Pair c={p.collateral} d={p.debt} sub={`${p.protocol} · ${p.id}`} /><RiskBadge hf={r.hf} showHf /></div>
                  <div className="small muted mono">{fmtMoney(r.collateralValue, p.debt.symbol)} collateral · {fmtAmt(p.debt.amount)} {p.debt.symbol} debt</div>
                  {reason && <span id={`why-${p.id}`} className="tiny t-warning">{reason}</span>}
                </button>
              );
            })}
          </fieldset>
        )}

        {step === 1 && (
          <div className="stack">
            <div className="grid-2">{input('trigger', 'Trigger health factor', undefined, 'Protection runs when HF ≤ this value')}{input('target', 'Target health factor', undefined, 'Repay just enough to reach this value')}</div>
            <div className="chip-row" role="group" aria-label="Presets">
              {[['Conservative', '1.50', '1.90'], ['Balanced', '1.30', '1.60'], ['Lean', '1.15', '1.35']].map(([l, t, g]) => (
                <button key={l} className="chip" aria-pressed={f.trigger === t && f.target === g} onClick={() => setF((s) => ({ ...s, trigger: t, target: g }))}>{l} · {t} → {g}</button>
              ))}
            </div>
            <Notice tone="neutral">The mock market liquidates at HF &lt; 1.00. A trigger close to 1.00 leaves little time before liquidation; the contract cannot win a race against a fast price move.</Notice>
          </div>
        )}

        {step === 2 && (
          <div className="grid-2">
            {input('maxPerExecution', 'Max per execution', sym)}
            {input('dailyLimit', 'Daily limit', sym, 'Calendar day, UTC')}
            <div className="field">
              <label className="field-label" htmlFor="pw-cooldown">Cooldown between executions</label>
              <select id="pw-cooldown" className="form-field" value={f.cooldown} onChange={set('cooldown')}>
                {COOLDOWNS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="pw-expiry">Policy expiry</label>
              <input id="pw-expiry" type="date" className="form-field" value={f.expiry} onChange={set('expiry')} aria-invalid={!!parsed.errs.expiry} />
              {err('expiry')}
            </div>
            <p className="tiny muted" style={{ gridColumn: '1 / -1' }}>The UTC day boundary means two daily limits can be spent close together around midnight. This is disclosed by design.</p>
          </div>
        )}

        {step === 3 && (
          <div className="stack">
            <div className="kv">
              <div><dt>Free {sym} reserve</dt><dd>{fmtAmt(freeForThis, 2)} {sym}</dd></div>
              <div><dt>Already allocated elsewhere</dt><dd>{fmtAmt(res.allocated - (editing?.allocation ?? 0n), 2)} {sym}</dd></div>
            </div>
            <div className="field">
              <div className="field-label"><label htmlFor="pw-allocation">Allocate to this policy</label>
                <button className="link small" onClick={() => setF((s) => ({ ...s, allocation: String(toNum(freeForThis)) }))}>Max</button></div>
              <div className="input-group" data-invalid={!!parsed.errs.allocation}>
                <input id="pw-allocation" inputMode="decimal" value={f.allocation} onChange={set('allocation')} aria-invalid={!!parsed.errs.allocation} aria-describedby="pw-allocation-err" />
                <span className="suffix">{sym}</span>
              </div>
              {err('allocation')}
            </div>
            {freeForThis === 0n && <Notice tone="warning" title="No free reserve">Deposit {sym} in Reserve first, or reduce another {sym} policy’s allocation.</Notice>}
          </div>
        )}

        {step === 4 && view && (
          <div className="stack">
            <div className="inset" style={{ lineHeight: 1.7 }}>
              When <b>{view.collateral.symbol}/{view.debt.symbol}</b> ({view.id}) health factor is at or below <b className="mono">{f.trigger}</b>, repay up to
              {' '}<b className="mono">{f.maxPerExecution} {sym}</b> per execution from this policy’s <b className="mono">{f.allocation} {sym}</b> allocation, aiming for HF <b className="mono">{f.target}</b>.
              At most <b className="mono">{f.dailyLimit} {sym}</b> per UTC day, at least <b>{COOLDOWNS.find((c) => c[0] === f.cooldown)?.[1]}</b> apart, until <b className="mono">{f.expiry}</b>.
            </div>
            <div className="kv">
              <div><dt>Repayment recipient</dt><dd>Lending position {view.id} only</dd></div>
              <div><dt>Adapter</dt><dd>Mock lending (allowlisted)</dd></div>
              <div><dt>Debt · reserve asset</dt><dd>{sym} → {sym}, no FX conversion</dd></div>
              {editing && <div><dt>Version</dt><dd>v{editing.version} → v{editing.version + 1}</dd></div>}
            </div>
            <Notice tone="warning">Hedgora cannot guarantee you avoid liquidation. Fast price moves, keeper or oracle outages, or an insufficient reserve can all leave the position exposed.</Notice>
          </div>
        )}

        <div className="between" style={{ borderTop: '1px solid var(--border)', paddingTop: 18 }}>
          <button className="btn btn-secondary" onClick={() => setStep((s) => Math.max(0, s - 1))} disabled={step === 0 || (!!editing && step === 1)}>Back</button>
          {step < 4 ? (
            <button className="btn btn-primary" onClick={() => { setTouched(true); if (canNext) setStep((s) => s + 1); }} aria-disabled={!canNext}>
              Continue <IArrowRight size={16} />
            </button>
          ) : (
            <button className="btn btn-primary" onClick={() => setTx(true)}><ICheck size={16} />Review & sign</button>
          )}
        </div>
        {!canNext && touched && step !== 0 && <p className="field-error" role="alert">Fix the highlighted fields to continue.</p>}
      </section>

      <aside className="card stack" style={{ position: 'sticky', top: 88 }} aria-label="Live policy preview">
        <div className="between"><div className="card-title">Live preview</div><span className="badge badge-demo">Estimate</span></div>
        {view && preview ? (
          <>
            <div style={{ display: 'grid', justifyItems: 'center' }}>
              <HfGauge hf={preview.hf ? toNum(preview.hf) : null} trigger={Math.max(1.01, toNum(parsed.v.trigger))} target={Math.max(toNum(parsed.v.trigger) + 0.01, toNum(parsed.v.target))} />
              <div className="mono" style={{ fontSize: 28, marginTop: -6 }}>{fmtHf(preview.hf)}</div>
              <div className="tiny muted">current HF · {view.collateral.symbol} {fmtMoney(view.collateral.price, sym)}</div>
            </div>
            <div className="kv small">
              <div><dt>Triggers now?</dt><dd>{preview.triggered ? 'Yes' : 'No'}</dd></div>
              <div><dt>Trigger price (est.)</dt><dd>{parsed.v.trigger > 0n && preview.liquidationPrice ? fmtMoney((preview.liquidationPrice * parsed.v.trigger) / w('1'), sym) : '—'}</dd></div>
              <div><dt>At −20% price: HF</dt><dd>{shock ? fmtHf(shock.hf) : '—'}</dd></div>
              <div><dt>At −20%: repay</dt><dd>{shock ? `${fmtAmt(shock.actualRepay)} ${sym}` : '—'}</dd></div>
              <div><dt>At −20%: post HF</dt><dd>{shock ? fmtHf(shock.postHF) : '—'}</dd></div>
            </div>
            {shock?.state === 'partial' && <Notice tone="warning" title="Partial at −20%">Limits stop the repayment before the target is reached.</Notice>}
          </>
        ) : <p className="muted small">Select a position to see a deterministic preview.</p>}
      </aside>

      <TxFlowModal open={tx} onClose={() => { setTx(false); if (completed) onClose(); }} title={editing ? 'Update policy' : 'Create policy'} needsApproval={false}
        call={[
          ['Function', <span key="f" className="mono">{editing ? 'updatePolicy' : 'createPolicy'}</span>],
          ['Contract', 'ProtectionManager (not deployed)'],
          ['Position', positionId],
          ['Trigger → target', `${f.trigger} → ${f.target}`],
          ['Allocation', `${f.allocation} ${sym}`],
          ['Network fee', 'Estimated at simulation'],
        ]}
        onDemoDone={() => { finish(); setCompleted(true); }} />
    </div>
  );
}
