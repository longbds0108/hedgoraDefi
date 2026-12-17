'use client';

/**
 * The hero simulation: BTC falls, the health factor reaches the trigger, the reserve repays, the loan recovers.
 * Every figure comes from examplePath() (the app's own risk formula) for one fixed example loan; it is labelled
 * Simulation. Plays while on screen, can be paused or scrubbed, and stays still under prefers-reduced-motion.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { EXAMPLE, examplePath } from './landing-example';
import { IArrowDown, ICheck, IPause, IPlay, IShield, ITrendDown, IVault } from './icons';
import { RangeInput } from './range-input';
import { TokenIcon } from './ui';

interface Frame { price: number; drop: number; bare: number; prot: number; debt: number; reserve: number; stage: 0 | 1 | 2 | 3 }
const END_DROP = 38, HOLD = 14, MS = 13_000, REST = 2_600;
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const usd = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;

/** One frame per 0.5 % of price, plus held frames at each repayment so the change can be seen. */
function buildFrames(): Frame[] {
  const path = examplePath(EXAMPLE.price).filter((p) => p.drop <= END_DROP);
  const out: Frame[] = [];
  let paid = false;
  path.forEach((p, i) => {
    const prev = path[i - 1];
    if (p.exec && prev) {
      // the health factor just before the repayment, at the same price
      const before = (prev.prot * p.price) / prev.price;
      for (let k = 0; k <= HOLD; k++) {
        const t = k < 4 ? 0 : (k - 3) / (HOLD - 3);
        out.push({ price: p.price, drop: p.drop, bare: p.bare, prot: mix(before, p.prot, t), debt: mix(prev.debt, p.debt, t), reserve: mix(prev.reserve, p.reserve, t), stage: k < 4 ? 1 : 2 });
      }
      paid = true;
    } else if (i % 2 === 0) out.push({ price: p.price, drop: p.drop, bare: p.bare, prot: p.prot, debt: p.debt, reserve: p.reserve, stage: paid ? 3 : 0 });
  });
  return out;
}

const STAGES = [
  { icon: <ITrendDown size={16} />, text: 'BTC falls' }, { icon: <IShield size={16} />, text: 'Trigger reached' },
  { icon: <IVault size={16} />, text: 'Reserve repays' }, { icon: <ICheck size={16} />, text: 'Loan recovers' },
];

export function HeroSim() {
  const frames = useMemo(buildFrames, []);
  const last = frames.length - 1;
  const [pos, setPos] = useState(() => Math.round(last * 0.62));
  const [play, setPlay] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const seen = useRef(true);

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    // Start after the page has settled, so the simulation never competes with loading it.
    const t = setTimeout(() => setPlay(true), 900);
    const io = new IntersectionObserver(([e]) => { seen.current = e.isIntersecting; });
    if (box.current) io.observe(box.current);
    return () => { clearTimeout(t); io.disconnect(); };
  }, []);
  useEffect(() => {
    if (!play) return;
    let raf = 0, prev = performance.now(), rest = 0, acc = 0;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const dt = now - prev;
      if (dt < 32) return;
      prev = now;
      if (!seen.current || document.hidden) return;
      if (rest > 0) { rest -= dt; if (rest <= 0) setPos(0); return; }
      acc = (Math.min(dt, 120) / MS) * last;
      setPos((p) => { const n = p + acc; if (n >= last) { rest = REST; return last; } return n; });
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [play, last]);

  const i = Math.floor(pos), k = pos - i;
  const a = frames[i], b = frames[Math.min(last, i + 1)];
  const f = { price: mix(a.price, b.price, k), drop: mix(a.drop, b.drop, k), bare: mix(a.bare, b.bare, k), prot: mix(a.prot, b.prot, k), debt: mix(a.debt, b.debt, k), reserve: mix(a.reserve, b.reserve, k) };
  const stage = a.stage;

  const W = 520, H = 210, lo = 0.88, hi = 1.72;
  const x = (n: number) => (n / last) * (W - 8) + 4;
  const y = (v: number) => 8 + (1 - (Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo)) * (H - 16);
  const paths = useMemo(() => {
    const line = (key: 'bare' | 'prot') => frames.map((p, n) => `${n ? 'L' : 'M'}${x(n).toFixed(1)},${y(p[key]).toFixed(1)}`).join('');
    return { bare: line('bare'), prot: line('prot') };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frames]);
  const trigger = 1.3;
  const liquidated = f.bare <= 1;

  return (
    <div className="sim-hero" ref={box}>
      <div className="sim-glow" aria-hidden />
      <div className="sim-float is-reserve" aria-hidden><TokenIcon symbol="USDC" size={34} /><span><small>Reserve</small><b>{Math.round(f.reserve).toLocaleString('en-US')} USDC</b></span>{stage === 2 && <i className="sim-spend"><IArrowDown size={14} /></i>}</div>
      <section className="card is-featured sim-card" aria-label="Simulation of a protected loan">
        <div className="sim-top">
          <div className="row gap-3"><TokenIcon symbol="cirBTC" size={38} /><div><span className="tiny muted">BTC price</span><div className="sim-price">{usd(f.price)} <small className="t-danger">−{f.drop.toFixed(0)}%</small></div></div></div>
          <div className="row gap-2"><span className="badge badge-estimate">Simulation</span>
            <button type="button" className="icon-btn" onClick={() => setPlay((p) => !p)} aria-label={play ? 'Pause the simulation' : 'Play the simulation'}>{play ? <IPause size={17} /> : <IPlay size={17} />}</button></div>
        </div>
        <div className="sim-hfs">
          <div><span className="tiny muted">With Hedgora</span><b className={f.prot <= trigger + 0.005 ? 't-warning' : 't-success'}>{f.prot.toFixed(2)}</b></div>
          <div><span className="tiny muted">Without protection</span><b className={liquidated ? 't-danger' : f.bare <= trigger ? 't-warning' : ''}>{f.bare.toFixed(2)}</b>{liquidated && <span className="badge badge-danger">Can be liquidated</span>}</div>
        </div>
        <svg className="sim-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Health factor while BTC falls 38%. With protection the loan is repaid twice and stays above 1.30. Without it, it falls below 1.00.">
          <defs><clipPath id="sim-past"><rect x="0" y="0" width={x(pos)} height={H} /></clipPath></defs>
          <rect className="chart-zone" x="0" y={y(1)} width={W} height={H - y(1)} rx="6" />
          <line className="chart-rule is-trig" x1="0" x2={W} y1={y(trigger)} y2={y(trigger)} />
          <line className="chart-rule is-liq" x1="0" x2={W} y1={y(1)} y2={y(1)} />
          <text x={W - 6} y={y(trigger) - 7} textAnchor="end">Trigger 1.30</text><text x="8" y={y(1) + 17}>Liquidation below 1.00</text>
          <path className="sim-ahead" d={paths.prot} />
          <g clipPath="url(#sim-past)"><path className="chart-line is-ref" d={paths.bare} /><path className="chart-line is-1" d={paths.prot} /></g>
          <circle className="chart-dot" cx={x(pos)} cy={y(f.bare)} r="5" fill="var(--text-muted)" /><circle className="chart-dot" cx={x(pos)} cy={y(f.prot)} r="7" fill="var(--series-1)" />
        </svg>
        <RangeInput label="Simulation progress" min={0} max={last} step={1} value={Math.round(pos)} valueText={`BTC down ${f.drop.toFixed(0)} percent, health factor ${f.prot.toFixed(2)}`} onChange={(n) => { setPlay(false); setPos(n); }} />
        <ol className="sim-stages">{STAGES.map((s, n) => <li key={s.text} data-on={n === stage}>{s.icon}<span>{s.text}</span></li>)}</ol>
      </section>
      <div className="sim-float is-debt" aria-hidden><span className="icon-tile is-sm is-success"><IArrowDown size={17} /></span><span><small>Debt</small><b>{Math.round(f.debt).toLocaleString('en-US')} USDC</b></span></div>
    </div>
  );
}
