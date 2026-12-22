'use client';

import { formatUnits } from 'viem';
import { useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { assetName } from '@/lib/presets';
import { compute, fmtHf, fmtMoney, fmtPct, riskTier, toNum, toWad, w, type LimitReason, type RiskInputs, type RiskResult } from '@/lib/risk';
import { ChartCard } from './cards';
import { HealthChart } from './charts';
import { NumField, fmtTok } from './hedgora-ui';
import { IAlert, IArrowRight, ICheck, IInfo, IRefresh } from './icons';
import { RangeInput } from './range-input';
import { EXAMPLE, exampleDebt } from './landing-example';
import type { Position, Policy } from '@/lib/types';

type Form = Record<'quantity' | 'basePrice' | 'debt' | 'lt' | 'trigger' | 'target' | 'allocation' | 'maxPerExecution' | 'remainingDaily' | 'cooldownLeft', string>;

// The same example as the landing (components/landing-example.ts), so the two never show different positions.
// Debt is sized so the health factor starts at EXAMPLE.startHf (1.60) at the fallback price.
const DEFAULTS: Form = {
  quantity: '0.1', basePrice: String(EXAMPLE.price), debt: String(Math.round(toNum(exampleDebt(EXAMPLE.price)))), lt: '80', trigger: '1.30', target: '1.60',
  allocation: '1500', maxPerExecution: '1000', remainingDaily: '1500', cooldownLeft: '0',
};
const SHOCKS = [0, -10, -20, -30, -40];
const MIN_SHOCK = -60, MAX_SHOCK = 30;

// Exact decimal strings (formatUnits), never floats: the simulator re-parses them to WAD.
const ex = (x: bigint) => formatUnits(x, 18);
function fromPosition(p: Position, pol?: Policy): Form {
  return {
    quantity: ex(p.collateral.quantity), basePrice: ex(p.collateral.price - (p.collateral.price % w('0.01'))), debt: ex(p.debt.amount),
    lt: ex(p.lt * 100n), trigger: pol ? ex(pol.trigger) : '1.30', target: pol ? ex(pol.target) : '1.60',
    allocation: pol ? ex(pol.allocation) : '0', maxPerExecution: pol ? ex(pol.maxPerExecution) : '1000',
    remainingDaily: pol ? ex(pol.dailyLimit - pol.spentWindow) : '1500', cooldownLeft: '0',
  };
}

/** Token amounts are cut to the cent, like everywhere else in the app. */
const money2 = (x: bigint) => fmtTok(x, 18, 2);
/** The contract does not send a repayment under 2.00 unless it clears the loan (Skip.RepayTooSmall). */
const tooSmall = (r: RiskResult, debt: bigint) => r.actualRepay > 0n && r.actualRepay < w('2') && r.actualRepay < debt;

type Outcome = { title: string; tone: 'success' | 'warning' | 'danger' | 'neutral'; text: string };

/** Says in words what compute() returned; every figure comes from that result. */
function explain(r: RiskResult, i: RiskInputs, o: { coolingDown: boolean; cooldown: string; price: string; asset: string; sym: string }): Outcome {
  const amt = (x: bigint) => `${money2(x)} ${o.sym}`;
  const hf = fmtHf(r.hf), trigger = fmtHf(i.trigger), target = fmtHf(i.target);
  const limit: Record<LimitReason, string> = {
    target: '', debt: '',
    allocation: `only ${amt(i.allocation)} is set aside`,
    'per-execution': `one repayment may use at most ${amt(i.maxPerExecution)}`,
    daily: `only ${amt(i.remainingDaily)} is left of the 24-hour limit`,
  };
  const why = r.limitedBy ? limit[r.limitedBy] : '';
  if (r.state === 'no-debt') return { title: 'No debt', tone: 'neutral', text: 'There is no debt in this scenario, so there is nothing to repay or liquidate.' };
  if (r.state === 'healthy') return { title: 'No repayment required', tone: 'success', text: `With ${o.asset} at ${o.price} the health factor is ${hf}, above the ${trigger} trigger.` };
  if (o.coolingDown) return { title: 'Execution blocked', tone: 'warning', text: `The trigger is reached, but the last repayment was too recent. The next one can run in ${o.cooldown} min.` };
  if (tooSmall(r, i.debt)) return {
    title: r.state === 'liquidatable' ? 'Liquidation risk' : 'Execution blocked', tone: 'danger',
    text: `${r.state === 'liquidatable' ? `The health factor falls to ${hf}, below 1.00: the loan can be liquidated. ` : ''}The repayment would be ${amt(r.actualRepay)}, and the contract does not send one under 2.00 unless it clears the loan${why ? `; ${why}` : ''}.`,
  };
  if (r.state === 'liquidatable') return {
    title: 'Liquidation risk', tone: 'danger',
    text: `The health factor falls to ${hf}, below 1.00: the loan can be liquidated before a repayment lands.${r.actualRepay > 0n ? ` A repayment of ${amt(r.actualRepay)} would bring it to ${fmtHf(r.postHF)}${why ? `; ${why}` : ''}.` : ''}`,
  };
  if (r.state === 'insufficient') return r.limitedBy === 'allocation'
    ? { title: 'Insufficient reserve', tone: 'danger', text: `The trigger is reached, but nothing is set aside to repay with. Reaching ${target} would need ${amt(r.desiredRepay)}.` }
    : { title: 'Execution blocked', tone: 'danger', text: `The trigger is reached and ${amt(r.desiredRepay)} is needed, but ${why}.` };
  if (r.state === 'partial') return { title: 'Partial protection', tone: 'warning', text: `Reaching ${target} needs ${amt(r.desiredRepay)}, but ${why}. The repayment lifts the health factor from ${hf} to ${fmtHf(r.postHF)}.` };
  return { title: 'Target reached', tone: 'success', text: r.limitedBy === 'debt' ? `The reserve repays the whole debt, ${amt(r.actualRepay)}.` : `The reserve repays ${amt(r.actualRepay)} and the health factor goes from ${hf} to ${fmtHf(r.postHF)}.` };
}

const ICON = { success: <ICheck size={20} />, warning: <IAlert size={20} />, danger: <IAlert size={20} />, neutral: <IInfo size={20} /> };

export function RiskSimulator({ positions = [], policies = [], onchain = {} }: {
  positions?: Position[]; policies?: Policy[];
  /** On-chain quote() panel per position id, shown next to the estimate when that position is selected. */
  onchain?: Record<string, ReactNode>;
}) {
  const [form, setForm] = useState<Form>(DEFAULTS);
  const [drop, setDrop] = useState(-EXAMPLE.defaultDrop);
  const [advanced, setAdvanced] = useState(false);
  const [sourceId, setSourceId] = useState('hypothetical');
  const source = positions.find((p) => p.id === sourceId);
  const sym = source?.debt.symbol ?? 'USDC';
  const colSym = source?.collateral.symbol ?? 'cirBTC';
  const fiat = sym === 'EURC' ? 'EUR' : 'USD';
  const money = (x: bigint) => fmtMoney(x, sym);
  const choose = (id: string) => {
    const p = positions.find((x) => x.id === id);
    setSourceId(p ? id : 'hypothetical');
    setForm(p ? fromPosition(p, policies.find((q) => q.positionId === id && q.status === 'active')) : DEFAULTS);
    setDrop(0);
  };
  // Open on the wallet's own loan once it is read, unless something was already changed here.
  const touched = useRef(false);
  const own = positions.find((p) => p.supported && p.debt.amount > 0n)?.id;
  useEffect(() => { if (own && !touched.current) { touched.current = true; choose(own); } }, [own]); // eslint-disable-line react-hooks/exhaustive-deps
  const deferred = useDeferredValue({ form, drop });

  // The fee of the wallet's own policy, which comes out of the same funds.
  const tip = policies.find((q) => q.positionId === sourceId && q.status === 'active');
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
    const inputs = { quantity, debt, lt: ltPct / 100n, trigger, target, allocation, maxPerExecution, remainingDaily, tipBps: tip?.tipBps, tipMax: tip?.tipMax };
    return { errs, inputs, basePrice, cooldownLeft };
  }, [deferred, tip]);

  const hasErr = Object.keys(parsed.errs).length > 0;
  const priceAt = (d: number) => (parsed.basePrice * BigInt(100 + d)) / 100n;
  const at = (d: number) => compute({ ...parsed.inputs, price: priceAt(d) });
  const shock = deferred.drop;
  const inputs: RiskInputs = { ...parsed.inputs, price: priceAt(shock) };
  const base = at(0);
  const res = compute(inputs);
  const coolingDown = parsed.cooldownLeft > 0n && res.triggered;
  const held = coolingDown || tooSmall(res, inputs.debt); // nothing is sent
  const repay = held ? 0n : res.actualRepay;
  const postDebt = parsed.inputs.debt - repay;
  const postHf = held ? res.hf : res.postHF;
  // The liquidation price does not depend on the scenario price: it is debt ÷ (collateral × LT).
  const liqAfter = repay > 0n ? compute({ ...inputs, debt: postDebt }).liquidationPrice : res.liquidationPrice;
  const outcome: Outcome = hasErr ? { title: 'Check the inputs', tone: 'danger', text: Object.values(parsed.errs)[0]! }
    : explain(res, inputs, { coolingDown, cooldown: form.cooldownLeft, price: money(inputs.price), asset: assetName(colSym), sym });
  const dash = (x: ReactNode) => (hasErr ? '—' : x);
  const pctText = (d: number) => `${d > 0 ? '+' : d < 0 ? '−' : ''}${Math.abs(d)}%`;

  const field = (k: keyof Form, label: string, suffix?: string, hint?: ReactNode) => (
    <NumField key={k} label={label} value={form[k]} suffix={suffix} hint={hint} error={parsed.errs[k]} onChange={(v) => { touched.current = true; setForm((f) => ({ ...f, [k]: v })); }} />
  );

  const chart = useMemo(() => {
    if (hasErr || parsed.inputs.debt === 0n) return null;
    const i = parsed.inputs;
    const hfs = (d: number) => compute({ ...i, price: (parsed.basePrice * BigInt(Math.round((100 + d) * 100))) / 10_000n });
    const top = toNum(hfs(MAX_SHOCK).hf ?? 0n);
    return { hfs, yMax: Math.min(5, Math.max(2, top, toNum(i.target) + 0.3)) };
  }, [hasErr, parsed]);

  return (
    <div className="sim">
      <section className="card stack sim-panel" aria-label="Scenario inputs">
        <div className="between">
          <div className="segmented" role="group" aria-label="Simulator mode">
            <button type="button" aria-pressed={!advanced} onClick={() => setAdvanced(false)}>Simple</button>
            <button type="button" aria-pressed={advanced} onClick={() => setAdvanced(true)}>Advanced</button>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setForm(source ? fromPosition(source, policies.find((q) => q.positionId === sourceId && q.status === 'active')) : DEFAULTS); setDrop(source ? 0 : -EXAMPLE.defaultDrop); }}><IRefresh size={16} />Reset</button>
        </div>
        <div className="field">
          <label className="field-label" htmlFor="sim-source">Start from</label>
          <select id="sim-source" className="form-field" value={sourceId} onChange={(e) => { touched.current = true; choose(e.target.value); }}>
            <option value="hypothetical">Example loan</option>
            {positions.filter((p) => p.supported).map((p) => <option key={p.id} value={p.id}>{p.collateral.symbol} / {p.debt.symbol} · {p.protocol}</option>)}
          </select>
        </div>
        <div className="sim-shock">
          <div className="between"><span className="label">{assetName(colSym)} price change</span><output className="value-sm">{pctText(drop)}</output></div>
          <RangeInput label="Price change, percent" min={MIN_SHOCK} max={MAX_SHOCK} step={1} value={drop} valueText={`${drop} percent`} onChange={(v) => { touched.current = true; setDrop(v); }} />
          <div className="pct-row" role="group" aria-label="Price change presets">
            {SHOCKS.map((p) => <button key={p} type="button" aria-pressed={drop === p} onClick={() => { touched.current = true; setDrop(p); }}>{p === 0 ? 'Now' : pctText(p)}</button>)}
          </div>
        </div>
        <div className="grid-2 is-tight gap-4">
          {field('quantity', 'Collateral', colSym, hasErr ? undefined : `Worth ${money(base.collateralValue)}`)}
          {field('basePrice', 'Price now', fiat)}
          {field('debt', 'Debt', sym)}
          {field('allocation', 'Reserve set aside', sym)}
        </div>
        {advanced ? (
          <>
            <hr className="divider" />
            <div className="grid-2 is-tight gap-4">
              {field('lt', 'Liquidation threshold', '%')}
              {field('trigger', 'Trigger health factor', undefined, 'A repayment starts here')}
              {field('target', 'Target health factor', undefined, 'A repayment aims for this')}
              {field('maxPerExecution', 'Most per repayment', sym)}
              {field('remainingDaily', 'Left of the daily limit', sym)}
              {field('cooldownLeft', 'Cooldown left', 'min', 'Above 0 blocks a repayment')}
            </div>
          </>
        ) : (
          <p className="tiny muted">Trigger {form.trigger}, target {form.target}, at most {form.maxPerExecution} {sym} per repayment. <button type="button" className="link" onClick={() => setAdvanced(true)}>Change</button></p>
        )}
      </section>

      <div className="stack">
        <section className="card is-featured stack" aria-labelledby="sim-result-title">
          <div className="between"><h2 id="sim-result-title" className="card-title">Result</h2><span className="badge badge-estimate">Hypothetical scenario</span></div>
          <div className="sim-outcome" role="status" aria-live="polite">
            <span className={`icon-tile is-${outcome.tone}`} aria-hidden>{ICON[outcome.tone]}</span>
            <div><b>{outcome.title}</b><p className="secondary">{outcome.text}</p></div>
          </div>
          <div className="sim-hf">
            <div><span className="label">Health factor before</span><span className={`value ${hasErr ? '' : tierClass(res.hf, inputs.trigger)}`}>{dash(fmtHf(res.hf))}</span></div>
            <span className="sim-arrow" aria-hidden><IArrowRight size={20} /></span>
            <div><span className="label">After the repayment</span><span className={`value ${hasErr ? '' : tierClass(postHf, inputs.trigger)}`}>{dash(fmtHf(postHf))}</span></div>
          </div>
          <dl className="figures is-3">
            <div><dt>{assetName(colSym)} price</dt><dd>{dash(money(inputs.price))}<small>{pctText(shock)} from {money(parsed.basePrice)}</small></dd></div>
            <div><dt>Repaid from the reserve</dt><dd>{dash(`${money2(repay)} ${sym}`)}</dd></div>
            <div><dt>Remaining debt</dt><dd>{dash(`${money2(postDebt)} ${sym}`)}</dd></div>
            <div><dt>Remaining reserve</dt><dd>{dash(`${money2(parsed.inputs.allocation - repay - (held ? 0n : res.tip))} ${sym}`)}</dd></div>
            <div><dt>Liquidation price</dt><dd>{dash(liqAfter ? money(liqAfter) : '—')}{!hasErr && repay > 0n && res.liquidationPrice && <small>was {money(res.liquidationPrice)}</small>}</dd></div>
            <div><dt>Loan to value</dt><dd>{dash(fmtPct(res.ltv))}</dd></div>
          </dl>
          {onchain[sourceId] && drop === 0 && <div className="inset stack-sm">{onchain[sourceId]}</div>}
        </section>

        <ChartCard title="Health factor by price" sub="Press or drag on the chart to set the scenario.">
          {chart ? (
            <HealthChart from={MIN_SHOCK} to={MAX_SHOCK} step={1} marker={drop} yMax={chart.yMax} height={290} onPick={(x) => setDrop(Math.round(x))}
              xTicks={[-60, -40, -20, 0, 20]} fmtX={(x) => pctText(Math.round(x))} tipTitle={(x) => `${pctText(Math.round(x))} · ${money(priceAt(Math.round(x)))}`}
              series={[
                { key: 'before', label: 'Without a repayment', kind: 'ref', f: (x) => toNum(chart.hfs(x).hf ?? 0n) },
                { key: 'after', label: 'After the repayment', kind: '1', f: (x) => { const r = chart.hfs(x); const v = parsed.cooldownLeft > 0n || tooSmall(r, parsed.inputs.debt) ? r.hf : r.triggered ? r.postHF : r.hf; return v === null ? null : toNum(v); } },
              ]}
              rules={[{ value: 1, label: 'Liquidation', kind: 'liq' }, { value: toNum(inputs.trigger), label: 'Trigger', kind: 'trig' }, { value: toNum(inputs.target), label: 'Target', kind: 'tgt' }]}
              label={`Simulated health factor for price changes from −60% to +30%. At ${pctText(shock)}: ${fmtHf(res.hf)} before and ${fmtHf(postHf)} after the repayment.`} />
          ) : <p className="muted small">{hasErr ? 'Fix the highlighted field to draw the chart.' : 'No debt, so there is no health factor to draw.'}</p>}
        </ChartCard>

        <section className="card">
          <div className="card-header"><div><h2 className="card-title">Compare price falls</h2><div className="card-sub">Same loan and limits. Cooldown not applied.</div></div></div>
          <div className="data-table-wrapper">
            <table className="data-table stack-table">
              <thead><tr><th>Change</th><th className="r">Price</th><th className="r">Before</th><th className="r">Repaid</th><th className="r">After</th><th>Outcome</th></tr></thead>
              <tbody>{[-5, -10, -20, -30, -40].map((d) => {
                const r = at(d);
                const none = tooSmall(r, parsed.inputs.debt);
                const o = explain(r, { ...parsed.inputs, price: priceAt(d) }, { coolingDown: false, cooldown: '0', price: '', asset: '', sym });
                return (
                  <tr key={d}>
                    <td><b>{pctText(d)}</b></td><td data-label="Price" className="r">{dash(money(priceAt(d)))}</td><td data-label="Health factor before" className="r">{dash(fmtHf(r.hf))}</td><td data-label="Repaid" className="r">{dash(money2(none ? 0n : r.actualRepay))}</td><td data-label="Health factor after" className="r">{dash(fmtHf(none ? r.hf : r.postHF))}</td>
                    <td data-label="Outcome">{dash(<span className={`badge ${o.tone === 'neutral' ? '' : `badge-${o.tone}`}`}>{o.title}</span>)}</td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}

const tierClass = (hf: bigint | null, trigger: bigint) => ({ safe: 't-hf-safe', watch: 't-hf-watch', risk: 't-hf-trigger', critical: 't-hf-critical', none: '' })[riskTier(hf, trigger)];
