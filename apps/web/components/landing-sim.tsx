'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useLiveBtcUsd } from '@/lib/live-price';
import { toNum } from '@/lib/risk';
import { HealthChart } from './charts';
import { IArrowRight } from './icons';
import { EXAMPLE, MAX_DROP, STEPS_PER_PCT, examplePath } from './landing-example';
import { RangeInput } from './range-input';
import { TokenIcon } from './ui';

const usd = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
const num = (n: number) => Math.round(n).toLocaleString('en-US');

/** BTC slider over the example loan: the health factor with and without protection, from the app's own formula. */
export function LandingSimulator() {
  // The starting price is the testnet BTC feed when it can be read; otherwise the example price, labelled as such.
  const live = useLiveBtcUsd();
  const base = live.usd ?? EXAMPLE.price;
  const path = useMemo(() => examplePath(base), [base]);
  const [drop, setDrop] = useState<number>(EXAMPLE.defaultDrop);
  const point = (d: number) => path[Math.min(path.length - 1, Math.max(0, Math.round(d * STEPS_PER_PCT)))];
  const cur = point(drop);
  const trigger = toNum(EXAMPLE.trigger);
  const execs = path.filter((p) => p.exec);
  const liq = path.find((p) => p.bare <= 1.001) ?? null;
  // The last step before the protected health factor first drops below the trigger: the reserve holds it up to there.
  const breach = path.findIndex((p) => p.prot < trigger - 0.001);
  const holds = breach === -1 ? path[path.length - 1] : path[Math.max(0, breach - 1)];
  const pct = (d: number) => `${d === 0 ? '' : '−'}${Number(d.toFixed(2))}%`;
  return (
    <div className="card lsim">
      <div className="stack">
        <div className="row gap-4"><TokenIcon symbol="cirBTC" size={46} /><div><span className="label">BTC price</span><div className="value">{usd(cur.price)}</div></div><span className="badge badge-estimate ml-auto">Simulation</span></div>
        <div className="stack-sm">
          <div className="between"><span className="label">If BTC falls</span><output className="value-sm">{pct(drop)}</output></div>
          <RangeInput label="BTC price fall, percent" min={0} max={MAX_DROP} step={1 / STEPS_PER_PCT} value={drop} valueText={`${drop} percent`} onChange={setDrop} />
          <div className="pct-row" role="group" aria-label="Price fall presets">{[0, 10, 20, 30, 40].map((p) => <button key={p} type="button" aria-pressed={drop === p} onClick={() => setDrop(p)}>{pct(p)}</button>)}</div>
        </div>
        <div className="lsim-pair">
          <div><span className="label">Without protection</span><span className={`value ${cur.bare < 1 ? 't-danger' : cur.bare <= trigger ? 't-warning' : ''}`}>{cur.bare.toFixed(2)}</span><span className="tiny muted">{cur.bare < 1 ? 'Can be liquidated' : cur.bare <= trigger ? 'At risk' : 'Safe'}</span></div>
          <div className="is-on"><span className="label">With Hedgora</span><span className={`value ${cur.prot < trigger - 0.001 ? 't-warning' : 't-success'}`}>{cur.prot.toFixed(2)}</span><span className="tiny muted">{cur.spent > 0 ? `${num(cur.spent)} USDC repaid` : 'No repayment needed'}</span></div>
        </div>
        <dl className="figures"><div><dt>Debt left</dt><dd>{num(cur.debt)} USDC</dd></div><div><dt>Reserve left</dt><dd>{num(cur.reserve)} USDC</dd></div></dl>
        <Link prefetch={false} className="btn btn-secondary" href="/simulator">Use your own numbers<IArrowRight size={17} /></Link>
      </div>
      <div className="stack">
        <HealthChart from={0} to={MAX_DROP} step={0.25} marker={drop} yMax={1.8} yMin={0.8} height={320} onPick={setDrop} xTicks={[0, 10, 20, 30, 40]} fmtX={pct} tipTitle={(d) => `${usd(point(d).price)} (${pct(d)})`}
          series={[{ key: 'bare', label: 'Without protection', kind: 'ref', f: (d) => point(d).bare }, { key: 'prot', label: 'With Hedgora', kind: '1', f: (d) => point(d).prot }]}
          rules={[{ value: 1, label: 'Liquidation', kind: 'liq' }, { value: trigger, label: 'Trigger', kind: 'trig' }]} dots={execs.map((p) => ({ x: p.drop, y: p.prot, label: 'Repayment' }))}
          label={`Health factor for BTC falls up to 40%. At ${pct(drop)}: ${cur.bare.toFixed(2)} without protection, ${cur.prot.toFixed(2)} with it.`} />
        <p className="secondary">{liq ? <>Without protection this loan can be liquidated at {pct(liq.drop)}.</> : null} With it, the health factor stays at or above {trigger.toFixed(2)} down to {pct(holds.drop)}, using {num(holds.spent)} USDC of the reserve.</p>
        <p className="tiny muted">Example loan: 0.1 BTC, trigger {trigger.toFixed(2)}, target {toNum(EXAMPLE.target).toFixed(2)}. Starts at {usd(base)}, {live.usd !== null ? 'the testnet BTC feed price' : 'an example price'}. Not a backtest.</p>
      </div>
    </div>
  );
}
