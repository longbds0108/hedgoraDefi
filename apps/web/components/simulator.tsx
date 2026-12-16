'use client';

import { formatUnits } from 'viem';
import { useDeferredValue, useMemo, useState, type ReactNode } from 'react';
import { compute, fmtAmt, fmtHf, fmtMoney, fmtPct, toNum, toWad, w, type LimitReason, type RiskInputs } from '@/lib/risk';
import { RiskCurve } from './charts';
import { EXAMPLE, exampleDebt } from './landing-example';
import type { Position, Policy } from '@/lib/types';

type Form = Record<'quantity' | 'basePrice' | 'debt' | 'lt' | 'trigger' | 'target' | 'allocation' | 'maxPerExecution' | 'remainingDaily' | 'cooldownLeft', string>;

// The same example as the landing (components/landing-example.ts), so the two never show different positions.
// Debt is sized so the health factor starts at EXAMPLE.startHf (1.60) at the fallback price.
const DEFAULTS: Form = {
  quantity: '0.1', basePrice: String(EXAMPLE.price), debt: String(Math.round(toNum(exampleDebt(EXAMPLE.price)))), lt: '80', trigger: '1.30', target: '1.60',
  allocation: '1500', maxPerExecution: '1000', remainingDaily: '1500', cooldownLeft: '0',
};
const PRESETS = [0, -5, -10, -20, -25, -30];

const LIMIT_TEXT: Record<LimitReason, string> = {
  target: 'Reaches target HF',
  debt: 'Repays the full debt',
  allocation: 'Clamped by reserve allocation',
  'per-execution': 'Clamped by per-execution limit',
  daily: 'Clamped by remaining daily limit',
};

// Exact decimal strings (formatUnits), never floats: the simulator re-parses them to WAD.
const ex = (x: bigint) => formatUnits(x, 18);
function fromPosition(p: Position, pol?: Policy): Form {
  return {
    quantity: ex(p.collateral.quantity), basePrice: ex(p.collateral.price), debt: ex(p.debt.amount),
    lt: ex(p.lt * 100n), trigger: pol ? ex(pol.trigger) : '1.30', target: pol ? ex(pol.target) : '1.60',
    allocation: pol ? ex(pol.allocation) : '0', maxPerExecution: pol ? ex(pol.maxPerExecution) : '1000',
    remainingDaily: pol ? ex(pol.dailyLimit - pol.spentToday) : '1500', cooldownLeft: '0',
  };
}

export function RiskSimulator({ variant = 'full', positions = [], policies = [], onchain = {} }: {
  variant?: 'landing' | 'full'; positions?: Position[]; policies?: Policy[];
  /** On-chain quote() panel per position id, shown next to the estimate when that position is selected. */
  onchain?: Record<string, ReactNode>;
}) {
  const [form, setForm] = useState<Form>(DEFAULTS);
  const [drop, setDrop] = useState(-EXAMPLE.defaultDrop);
  const [customDrop, setCustomDrop] = useState('');
  const [sourceId, setSourceId] = useState('hypothetical');
  const sym = positions.find((p) => p.id === sourceId)?.debt.symbol ?? 'USDC';
  const colSym = positions.find((p) => p.id === sourceId)?.collateral.symbol ?? 'cirBTC';
  const fiat = sym === 'EURC' ? 'EUR' : 'USD';
  const money = (x: bigint) => fmtMoney(x, sym);
  const deferred = useDeferredValue({ form, drop });

  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const parsed = useMemo(() => {
    const f = deferred.form;
    const errs: Partial<Record<keyof Form, string>> = {};
    const val = (k: keyof Form) => { const v = toWad(f[k]); if (v === null) errs[k] = 'Enter a valid non-negative number'; return v ?? 0n; };
    const quantity = val('quantity'), basePrice = val('basePrice'), debt = val('debt'), ltPct = val('lt');
    const trigger = val('trigger'), target = val('target'), allocation = val('allocation');
    const maxPerExecution = val('maxPerExecution'), remainingDaily = val('remainingDaily'), cooldownLeft = val('cooldownLeft');
    if (!errs.lt && (ltPct <= 0n || ltPct >= w('100'))) errs.lt = 'Must be between 0 and 100%';
    if (!errs.trigger && trigger <= w('1')) errs.trigger = 'Trigger must be above 1.00';
    if (!errs.target && target <= trigger) errs.target = 'Target must exceed trigger';
    if (!errs.basePrice && basePrice === 0n) errs.basePrice = 'Price must be above 0';
    const price = (basePrice * BigInt(100 + deferred.drop)) / 100n;
    const inputs: RiskInputs = { quantity, price, debt, lt: ltPct / 100n, trigger, target, allocation, maxPerExecution, remainingDaily };
    return { errs, inputs, basePrice, cooldownLeft };
  }, [deferred]);

  const hasErr = Object.keys(parsed.errs).length > 0;
  const base = compute({ ...parsed.inputs, price: parsed.basePrice });
  const res = compute(parsed.inputs);
  const coolingDown = parsed.cooldownLeft > 0n && res.triggered;
  const effRepay = coolingDown ? 0n : res.actualRepay;
  const effPostDebt = parsed.inputs.debt - effRepay;
  const effPostHf = coolingDown ? res.hf : res.postHF;

  const stateLabel = hasErr ? { t: 'Invalid input', cls: 'badge-danger' }
    : res.state === 'no-debt' ? { t: 'No debt', cls: '' }
    : coolingDown ? { t: 'Cooldown — not eligible', cls: 'badge-warning' }
    : res.state === 'healthy' ? { t: 'Above trigger — no action', cls: 'badge-success' }
    : res.state === 'full' ? { t: 'Protected — target reached', cls: 'badge-success' }
    : res.state === 'partial' ? { t: 'Partial protection', cls: 'badge-warning' }
    : res.state === 'insufficient' ? { t: 'Insufficient reserve', cls: 'badge-danger' }
    : { t: 'Liquidatable before repay', cls: 'badge-danger' };

  const field = ({ k, label, suffix, hint }: { k: keyof Form; label: string; suffix?: string; hint?: string }) => (
    <div className="field" key={k}>
      <label className="field-label" htmlFor={`sim-${variant}-${k}`}>{label}</label>
      <div className="input-group" data-invalid={!!parsed.errs[k]}>
        <input id={`sim-${variant}-${k}`} inputMode="decimal" value={form[k]} onChange={set(k)} aria-invalid={!!parsed.errs[k]}
          aria-describedby={parsed.errs[k] ? `sim-${variant}-${k}-err` : undefined} />
        {suffix && <span className="suffix">{suffix}</span>}
      </div>
      {parsed.errs[k] ? <span className="field-error" id={`sim-${variant}-${k}-err`}>{parsed.errs[k]}</span> : hint ? <span className="field-hint">{hint}</span> : null}
    </div>
  );

  const presetRow = (
    <div className="field">
      <span className="field-label">Collateral price shock</span>
      <div className="row-wrap">
        <div className="segmented" role="group" aria-label="Price shock presets">
          {PRESETS.map((p) => <button key={p} aria-pressed={drop === p && !customDrop} onClick={() => { setDrop(p); setCustomDrop(''); }}>{p === 0 ? 'Now' : `${p}%`}</button>)}
        </div>
        {variant === 'full' && (
          <div className="input-group input-w-sm">
            <input aria-label="Custom price change percent" placeholder="Custom" value={customDrop} inputMode="numeric"
              onChange={(e) => { const v = e.target.value; setCustomDrop(v); const n = parseInt(v, 10); if (!isNaN(n) && n > -100 && n <= 200) setDrop(n); }} />
            <span className="suffix">%</span>
          </div>
        )}
      </div>
      <input type="range" min={-60} max={30} step={1} value={Math.max(-60, Math.min(30, drop))} aria-label="Price shock, percent"
        onChange={(e) => { setDrop(Number(e.target.value)); setCustomDrop(''); }} />
      <span className="field-hint mono">Scenario price {money(parsed.inputs.price)} ({drop > 0 ? '+' : ''}{drop}%)</span>
    </div>
  );

  const outputs = (
    <div className="stack">
      <div className="between">
        <span className={`badge ${stateLabel.cls}`} role="status" aria-live="polite">{stateLabel.t}</span>
        <span className="badge badge-estimate">Estimate</span>
      </div>
      <div className="grid-2 gap-3">
        <div className="inset"><div className="label">Before · HF at scenario</div><div className="ed-num mt-2 mb-1">{hasErr ? '—' : fmtHf(res.hf)}</div><div className="tiny muted mono">now {fmtHf(base.hf)}</div></div>
        <div className="inset b-accent"><div className="label c-accent">After auto-repay</div><div className="ed-num t-primary mt-2 mb-1">{hasErr ? '—' : fmtHf(effPostHf)}</div><div className="tiny muted mono">target {form.target}</div></div>
      </div>
      <dl className="kv">
        <div><dt>Trigger hit</dt><dd>{hasErr ? '—' : res.triggered ? 'Yes' : 'No'}</dd></div>
        <div><dt>Needed to reach target</dt><dd>{fmtAmt(res.desiredRepay, 2)} {sym}</dd></div>
        <div><dt>Allowed repayment</dt><dd className="t-primary">{fmtAmt(effRepay, 2)} {sym}</dd></div>
        <div><dt>Remaining debt</dt><dd>{fmtAmt(effPostDebt, 2)} {sym}</dd></div>
        <div><dt>Remaining allocation</dt><dd>{fmtAmt(parsed.inputs.allocation - effRepay, 2)} {sym}</dd></div>
        {variant === 'full' && <div><dt>LTV at scenario</dt><dd>{fmtPct(res.ltv)}</dd></div>}
        {variant === 'full' && <div><dt>Est. liquidation price</dt><dd>{res.liquidationPrice ? money(res.liquidationPrice) : '—'}</dd></div>}
      </dl>
      {!hasErr && res.limitedBy && !coolingDown && res.triggered && <p className="tiny muted">{LIMIT_TEXT[res.limitedBy]}.</p>}
      {onchain[sourceId] && drop === 0 && <div className="inset stack-sm">{onchain[sourceId]}</div>}
    </div>
  );

  if (variant === 'landing') {
    return (
      <div className="grid-2 gap-6 items-start">
        <div className="card stack">
          {presetRow}
          <div className="grid-3 gap-3">
            {field({ k: 'quantity', label: 'Collateral', suffix: 'cirBTC' })}
            {field({ k: 'basePrice', label: 'Price now', suffix: 'USD' })}
            {field({ k: 'debt', label: 'Debt', suffix: 'USDC' })}
            {field({ k: 'lt', label: 'Liq. threshold', suffix: '%' })}
            {field({ k: 'trigger', label: 'Trigger HF' })}
            {field({ k: 'target', label: 'Target HF' })}
            {field({ k: 'allocation', label: 'Reserve', suffix: 'USDC' })}
            {field({ k: 'maxPerExecution', label: 'Max / execution', suffix: 'USDC' })}
            {field({ k: 'remainingDaily', label: 'Daily remaining', suffix: 'USDC' })}
          </div>
        </div>
        <div className="card">{outputs}</div>
      </div>
    );
  }

  const scenarios = [-5, -10, -20, -30].map((d) => {
    const r = compute({ ...parsed.inputs, price: (parsed.basePrice * BigInt(100 + d)) / 100n });
    return { d, r };
  });

  // Headline result, read from the same `res` / `effRepay` / `effPostHf` as the detailed card, so it follows every change.
  // Liquidation price does not depend on the scenario price: it is debt / (collateral × LT), so both lines use the same formula.
  const unLiq = hasErr ? null : res.liquidationPrice;
  const protLiq = hasErr || !res.triggered || effRepay === 0n ? unLiq : compute({ ...parsed.inputs, debt: effPostDebt }).liquidationPrice;
  const conclusion = hasErr ? '—' : unLiq === null
    ? 'No debt in this scenario, so nothing is liquidated.'
    : `Unprotected liquidated at ${money(unLiq)} · Protected ${protLiq !== null && protLiq !== unLiq ? `survives down to ${money(protLiq)}` : 'stays at the same level: no repayment at this price'}`;
  const summary = (
    <section className="card stack" aria-labelledby="sim-result-title">
      <div className="between flex-wrap">
        <div className="row-wrap gap-3">
          <h2 id="sim-result-title" className="card-title">Example result</h2>
          <span className="badge badge-estimate">Hypothetical scenario</span>
        </div>
        <span className={`badge ${stateLabel.cls}`}>{stateLabel.t}</span>
      </div>
      <p className="sim-conclusion" role="status" aria-live="polite">{conclusion}</p>
      <div className="grid-3 gap-3">
        <div className="inset">
          <div className="label">{drop > 0 ? 'Price rise' : 'Price drop'}</div>
          <div className="ed-num mt-2 mb-1">{drop > 0 ? '+' : ''}{drop}%</div>
          <div className="tiny muted mono">{colSym} at {money(parsed.inputs.price)}</div>
        </div>
        <div className="inset">
          <div className="label">Health factor</div>
          <div className="ed-num mt-2 mb-1">{hasErr ? '—' : <>{fmtHf(res.hf)} <span className="muted" aria-hidden>→</span><span className="sr-only"> to </span> <span className="t-primary">{fmtHf(effPostHf)}</span></>}</div>
          <div className="tiny muted mono">before → after auto-repay · trigger {form.trigger}</div>
        </div>
        <div className="inset b-accent">
          <div className="label c-accent">Repaid from reserve</div>
          <div className="ed-num t-primary mt-2 mb-1">{hasErr ? '—' : `${fmtAmt(effRepay, 2)} ${sym}`}</div>
          <div className="tiny muted mono">debt {fmtAmt(parsed.inputs.debt, 2)} → {fmtAmt(effPostDebt, 2)} {sym}</div>
        </div>
      </div>
      {presetRow}
    </section>
  );

  return (
    <div className="stack-lg">
      {summary}
      <div className="grid-sim">
        <div className="card stack">
          <div className="card-header mb-0"><div><div className="card-title">Advanced parameters</div><div className="card-sub">Position and policy behind the result. Nothing here sends a transaction.</div></div></div>
          <div className="field">
            <label className="field-label" htmlFor="sim-source">Start from</label>
            <select id="sim-source" className="form-field" value={sourceId} onChange={(e) => {
              const id = e.target.value; setSourceId(id);
              const p = positions.find((x) => x.id === id);
              setForm(p ? fromPosition(p, policies.find((q) => q.positionId === id && q.status === 'active')) : DEFAULTS);
              setDrop(0); setCustomDrop('');
            }}>
              <option value="hypothetical">Hypothetical scenario</option>
              {positions.filter((p) => p.supported).map((p) => <option key={p.id} value={p.id}>{p.collateral.symbol}/{p.debt.symbol} · {p.protocol}</option>)}
            </select>
          </div>
          <div className="grid-2 gap-3">
            {field({ k: 'quantity', label: 'Collateral quantity' })}
            {field({ k: 'basePrice', label: 'Current price', suffix: fiat })}
            {field({ k: 'debt', label: 'Outstanding debt', suffix: sym })}
            {field({ k: 'lt', label: 'Liquidation threshold', suffix: '%' })}
          </div>
          <hr className="divider" />
          <div className="grid-2 gap-3">
            {field({ k: 'trigger', label: 'Trigger HF', hint: 'Repay when HF ≤ this' })}
            {field({ k: 'target', label: 'Target HF', hint: 'Repay up to this' })}
            {field({ k: 'allocation', label: 'Reserve allocation', suffix: sym })}
            {field({ k: 'maxPerExecution', label: 'Max per execution', suffix: sym })}
            {field({ k: 'remainingDaily', label: 'Daily limit remaining', suffix: sym })}
            {field({ k: 'cooldownLeft', label: 'Cooldown remaining', suffix: 'min', hint: '> 0 blocks execution' })}
          </div>
        </div>
        <div className="stack">
          <div className="card">{outputs}</div>
          <div className="chart-panel">
            <div className="card-header"><div><div className="card-title">HF versus collateral price</div><div className="card-sub">Estimated curve, before and after the allowed repayment</div></div></div>
            <RiskCurve price={toNum(parsed.inputs.price)} quantity={toNum(parsed.inputs.quantity)} lt={toNum(parsed.inputs.lt)}
              debt={toNum(parsed.inputs.debt)} postDebt={toNum(effPostDebt)} trigger={toNum(parsed.inputs.trigger)} target={toNum(parsed.inputs.target)} />
          </div>
        </div>
      </div>
      <div className="card">
        <div className="card-header"><div><div className="card-title">Scenario comparison</div><div className="card-sub">Same policy, different price shocks. Cooldown not applied.</div></div></div>
        <div className="data-table-wrapper">
          <table className="data-table">
            <thead><tr><th>Price change</th><th className="r">Price</th><th className="r">HF</th><th>Trigger</th><th className="r">Repay</th><th className="r">Post HF</th><th>Outcome</th></tr></thead>
            <tbody>{scenarios.map(({ d, r }) => (
              <tr key={d}>
                <td className="mono">{d}%</td>
                <td className="r mono">{money((parsed.basePrice * BigInt(100 + d)) / 100n)}</td>
                <td className="r mono">{fmtHf(r.hf)}</td>
                <td>{r.triggered ? 'Hit' : '—'}</td>
                <td className="r mono">{fmtAmt(r.actualRepay, 2)}</td>
                <td className="r mono">{fmtHf(r.postHF)}</td>
                <td>{r.state === 'healthy' ? 'No action' : r.state === 'full' ? 'Target reached' : r.state === 'partial' ? 'Partial' : r.state === 'insufficient' ? 'Insufficient' : r.state === 'liquidatable' ? 'Liquidation risk' : 'No debt'}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
