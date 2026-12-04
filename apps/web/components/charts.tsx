'use client';

import { useId, useMemo, useState } from 'react';

/* ---------- HF line chart: dashed trigger/target, event markers, tooltip, table fallback ---------- */
export interface Pt { x: string; y: number }
export interface ChartEvent { index: number; label: string }

export function HfLineChart({
  data, trigger, target, events = [], height = 260, yMin, yMax, unit = 'HF', caption, animate = true,
}: {
  data: Pt[]; trigger?: number; target?: number; events?: ChartEvent[]; height?: number;
  yMin?: number; yMax?: number; unit?: string; caption: string; animate?: boolean;
}) {
  const gid = useId().replace(/:/g, '');
  const [hover, setHover] = useState<number | null>(null);
  const W = 640, H = height, pl = 40, pr = 64, pt = 18, pb = 28;
  const ys = data.map((d) => d.y).concat(trigger ?? [], target ?? []);
  const lo = yMin ?? Math.floor((Math.min(...ys) - 0.1) * 10) / 10;
  const hi = yMax ?? Math.ceil((Math.max(...ys) + 0.1) * 10) / 10;
  const sx = (i: number) => pl + (i / Math.max(1, data.length - 1)) * (W - pl - pr);
  const sy = (v: number) => pt + (1 - (v - lo) / (hi - lo || 1)) * (H - pt - pb);
  const path = data.map((d, i) => `${i ? 'L' : 'M'}${sx(i).toFixed(1)},${sy(d.y).toFixed(1)}`).join(' ');
  const area = `${path} L${sx(data.length - 1)},${H - pb} L${sx(0)},${H - pb} Z`;
  const ticks = useMemo(() => { const n = 4; return Array.from({ length: n + 1 }, (_, i) => lo + ((hi - lo) * i) / n); }, [lo, hi]);
  const step = Math.ceil(data.length / 6);

  return (
    <figure style={{ margin: 0 }} className="stack-sm">
      <svg className="chart-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={caption}
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
          const x = ((e.clientX - r.left) / r.width) * W;
          const i = Math.round(((x - pl) / (W - pl - pr)) * (data.length - 1));
          setHover(Math.max(0, Math.min(data.length - 1, i)));
        }}>
        <defs>
          <linearGradient id={`g${gid}`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="var(--primary)" stopOpacity="0.12" />
            <stop offset="100%" stopColor="var(--primary)" stopOpacity="0" />
          </linearGradient>
        </defs>
        {ticks.map((t, i) => (
          <g key={i}>
            <line x1={pl} x2={W - pr} y1={sy(t)} y2={sy(t)} stroke="var(--border)" strokeWidth="1" />
            <text x={pl - 8} y={sy(t) + 4} textAnchor="end">{t.toFixed(unit === 'HF' ? 2 : 0)}</text>
          </g>
        ))}
        {data.map((d, i) => (i % step === 0 || i === data.length - 1) && (
          <text key={i} x={sx(i)} y={H - 8} textAnchor="middle">{d.x}</text>
        ))}
        {target !== undefined && <g>
          <line x1={pl} x2={W - pr} y1={sy(target)} y2={sy(target)} stroke="var(--success)" strokeDasharray="2 4" strokeWidth="1.2" />
          <text x={W - pr + 6} y={sy(target) + 4} style={{ fill: 'var(--success)' }}>target</text>
        </g>}
        {trigger !== undefined && <g>
          <line x1={pl} x2={W - pr} y1={sy(trigger)} y2={sy(trigger)} stroke="var(--warning)" strokeDasharray="6 5" strokeWidth="1.2" />
          <text x={W - pr + 6} y={sy(trigger) + 4} style={{ fill: 'var(--warning)' }}>trigger</text>
        </g>}
        <path d={area} fill={`url(#g${gid})`} />
        <path d={path} fill="none" stroke="var(--primary)" strokeWidth="1.6" strokeLinejoin="round"
          className={animate ? 'draw-line' : undefined} style={{ ['--len' as string]: 1400 }} pathLength={1400} />
        {events.map((ev) => (
          <g key={ev.index}>
            <line x1={sx(ev.index)} x2={sx(ev.index)} y1={pt} y2={H - pb} stroke="var(--accent)" strokeDasharray="3 3" />
            <rect x={sx(ev.index) - 5} y={sy(data[ev.index].y) - 5} width="10" height="10" fill="var(--bg)" stroke="var(--accent)" />
            <text x={sx(ev.index) + (sx(ev.index) > W * 0.6 ? -8 : 8)} y={pt + 10} textAnchor={sx(ev.index) > W * 0.6 ? 'end' : 'start'} style={{ fill: 'var(--accent)' }}>{ev.label}</text>
          </g>
        ))}
        {hover !== null && (
          <g pointerEvents="none">
            <line x1={sx(hover)} x2={sx(hover)} y1={pt} y2={H - pb} stroke="var(--border-strong)" />
            <circle cx={sx(hover)} cy={sy(data[hover].y)} r="4" fill="var(--primary)" />
            <g transform={`translate(${Math.min(sx(hover) + 10, W - 130)},${Math.max(sy(data[hover].y) - 44, 4)})`}>
              <rect width="118" height="38" fill="var(--background)" stroke="var(--border-strong)" />
              <text x="10" y="16">{data[hover].x}</text>
              <text x="10" y="30" style={{ fill: 'var(--text)' }}>{unit} {data[hover].y.toFixed(unit === 'HF' ? 2 : 0)}</text>
            </g>
          </g>
        )}
      </svg>
      <details className="tiny muted">
        <summary style={{ cursor: 'pointer' }}>View data table</summary>
        <table className="data-table" style={{ marginTop: 8 }}>
          <caption className="sr-only">{caption}</caption>
          <thead><tr><th>Point</th><th className="r">{unit}</th></tr></thead>
          <tbody>{data.map((d, i) => <tr key={i}><td>{d.x}</td><td className="r mono">{d.y.toFixed(2)}</td></tr>)}</tbody>
        </table>
      </details>
    </figure>
  );
}

/* ---------- Risk curve: HF vs price before/after repay ---------- */
export function RiskCurve({ price, quantity, lt, debt, postDebt, trigger, target, sign = '$' }: {
  price: number; quantity: number; lt: number; debt: number; postDebt: number; trigger: number; target: number; sign?: string;
}) {
  const W = 640, H = 260, pl = 44, pr = 16, pt = 16, pb = 30;
  const pMin = price * 0.4, pMax = price * 1.4;
  const hf = (p: number, d: number) => (d > 0 ? (p * quantity * lt) / d : NaN);
  const yHi = Math.max(2.4, target + 0.4), yLo = 0.6;
  const sx = (p: number) => pl + ((p - pMin) / (pMax - pMin)) * (W - pl - pr);
  const sy = (v: number) => pt + (1 - (Math.min(yHi, Math.max(yLo, v)) - yLo) / (yHi - yLo)) * (H - pt - pb);
  const line = (d: number) => {
    if (!(d > 0)) return '';
    return Array.from({ length: 41 }, (_, i) => pMin + ((pMax - pMin) * i) / 40)
      .map((p, i) => `${i ? 'L' : 'M'}${sx(p).toFixed(1)},${sy(hf(p, d)).toFixed(1)}`).join(' ');
  };
  const yTicks = [1, 1.5, 2].filter((t) => t < yHi);
  const xTicks = [0.5, 0.75, 1, 1.25].map((k) => price * k);
  const valid = price > 0 && quantity > 0 && lt > 0;
  return (
    <figure style={{ margin: 0 }} className="stack-sm">
      <svg className="chart-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Health factor versus collateral price, before and after repayment">
        {yTicks.map((t) => <g key={t}><line x1={pl} x2={W - pr} y1={sy(t)} y2={sy(t)} stroke="var(--border)" /><text x={pl - 8} y={sy(t) + 4} textAnchor="end">{t.toFixed(2)}</text></g>)}
        {valid && xTicks.map((p) => <text key={p} x={sx(p)} y={H - 8} textAnchor="middle">{sign}{Math.round(p).toLocaleString('en-US')}</text>)}
        <rect x={pl} y={sy(1)} width={W - pl - pr} height={H - pb - sy(1)} fill="var(--danger-soft)" /><line x1={pl} x2={W - pr} y1={sy(1)} y2={sy(1)} stroke="var(--danger)" strokeOpacity=".6" />
        <text x={W - pr - 8} y={H - pb - 8} textAnchor="end" style={{ fill: 'var(--danger)' }}>liquidation zone · HF &lt; 1.00</text>
        <line x1={pl} x2={W - pr} y1={sy(trigger)} y2={sy(trigger)} stroke="var(--warning)" strokeDasharray="6 5" />
        <line x1={pl} x2={W - pr} y1={sy(target)} y2={sy(target)} stroke="var(--success)" strokeDasharray="2 4" />
        {valid && <>
          <path d={line(debt)} fill="none" stroke="var(--muted)" strokeWidth="1.2" strokeDasharray="3 4" />
          {postDebt !== debt && <path d={line(postDebt)} fill="none" stroke="var(--primary)" strokeWidth="1.6" />}
          <line x1={sx(price)} x2={sx(price)} y1={pt} y2={H - pb} stroke="var(--accent)" strokeDasharray="3 3" />
          <text x={sx(price) + (sx(price) > W * 0.7 ? -6 : 6)} y={pt + 10} textAnchor={sx(price) > W * 0.7 ? 'end' : 'start'} style={{ fill: 'var(--accent)' }}>scenario price</text>
        </>}
      </svg>
      <div className="chart-legend">
        <span style={{ color: 'var(--muted)' }}><i />Before repay</span>
        <span style={{ color: 'var(--primary)' }}><i />After repay</span>
        <span style={{ color: 'var(--warning)' }}><i className="dashed" />Trigger</span>
        <span style={{ color: 'var(--success)' }}><i className="dashed" />Target</span>
      </div>
    </figure>
  );
}

/* ---------- Allocation bar ---------- */
export function AllocationBar({ segments, total, unit = 'USDC' }: { segments: { label: string; value: number; color: string }[]; total: number; unit?: string }) {
  return (
    <div className="stack-sm">
      <div className="meter" style={{ height: 10 }} role="img" aria-label={segments.map((s) => `${s.label} ${s.value.toLocaleString('en-US')} ${unit}`).join(', ')}>
        {segments.map((s) => <span key={s.label} style={{ width: `${total > 0 ? (s.value / total) * 100 : 0}%`, background: s.color }} />)}
      </div>
      <div className="chart-legend">
        {segments.map((s) => (
          <span key={s.label}><i style={{ background: s.color, height: 8, width: 8, borderRadius: 2 }} />{s.label} <b className="mono" style={{ color: 'var(--text)', fontWeight: 500 }}>{s.value.toLocaleString('en-US')}</b></span>
        ))}
      </div>
    </div>
  );
}

/* ---------- Health factor gauge ---------- */
export function HfGauge({ hf, trigger, target, size = 200 }: { hf: number | null; trigger: number; target: number; size?: number }) {
  const lo = 0.8, hi = 2.4;
  const ang = (v: number) => Math.PI * (1 - (Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo));
  const R = 80, cx = 100, cy = 96;
  const pt = (v: number, r = R) => [cx + r * Math.cos(ang(v)), cy - r * Math.sin(ang(v))];
  const arc = (a: number, b: number) => { const [x1, y1] = pt(a), [x2, y2] = pt(b); return `M${x1},${y1} A${R},${R} 0 0 1 ${x2},${y2}`; };
  const v = hf ?? hi;
  const [nx, ny] = pt(v, R - 14);
  return (
    <svg viewBox="0 0 200 116" width={size} role="img" aria-label={`Health factor ${hf === null ? 'not applicable' : hf.toFixed(2)}`}>
      <path d={arc(lo, 1)} stroke="var(--danger)" strokeWidth="3" fill="none" />
      <path d={arc(1, trigger)} stroke="var(--warning)" strokeWidth="3" fill="none" />
      <path d={arc(trigger, target)} stroke="var(--primary)" strokeWidth="3" fill="none" />
      <path d={arc(target, hi)} stroke="var(--success)" strokeWidth="3" fill="none" />
      <line x1={cx} y1={cy} x2={nx} y2={ny} stroke="var(--text)" strokeWidth="1.2" style={{ transition: 'all 240ms' }} />
      <rect x={cx - 4} y={cy - 4} width="8" height="8" fill="var(--accent)" transform={`rotate(45 ${cx} ${cy})`} />
    </svg>
  );
}
