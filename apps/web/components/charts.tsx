'use client';

import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import { fmtHf, riskTier, toNum } from '@/lib/risk';

/* Charts draw numbers the caller computed; they hold no formula of their own beyond scales. */

export interface Series { key: string; label: string; kind: '1' | '2' | 'ref'; /** y at x; null leaves a gap. */ f: (x: number) => number | null }
export interface Rule { value: number; label: string; kind: 'liq' | 'trig' | 'tgt' }
const SERIES_COLOR = { '1': 'var(--series-1)', '2': 'var(--series-2)', ref: 'var(--text-muted)' } as const;
const RULE_COLOR = { liq: 'var(--danger)', trig: 'var(--warning)', tgt: 'var(--success)' } as const;

function useWidth(initial: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(initial);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(240, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

/**
 * Health factor over a price axis: one axis, up to three series, the liquidation, trigger and target levels, a marker
 * for the current scenario, and a crosshair with the values under the pointer. `from` may be greater than `to` (a fall
 * drawn left to right). With `onPick`, pressing or dragging on the plot sets the scenario.
 */
export function HealthChart({ from, to, step, series, rules, marker, yMax, yMin = 0.6, height = 280, xTicks, fmtX, tipTitle, label, onPick, note, dots = [] }: {
  from: number; to: number; step: number; series: Series[]; rules: Rule[]; marker?: number; yMax: number; yMin?: number; height?: number;
  xTicks: number[]; fmtX: (x: number) => string; tipTitle?: (x: number) => string; label: string; onPick?: (x: number) => void; note?: ReactNode;
  /** Events on the plot, for example a repayment. */
  dots?: { x: number; y: number; label: string }[];
}) {
  const [box, W] = useWidth(640);
  const [hover, setHover] = useState<number | null>(null);
  const H = height, pl = 38, pr = 12, pt = 14, pb = 28;
  const sx = (x: number) => pl + ((x - from) / (to - from)) * (W - pl - pr);
  const sy = (v: number) => pt + (1 - (Math.min(yMax, Math.max(yMin, v)) - yMin) / (yMax - yMin)) * (H - pt - pb);
  const n = Math.max(1, Math.round(Math.abs(to - from) / step));
  const xs = Array.from({ length: n + 1 }, (_, i) => from + ((to - from) * i) / n);
  const path = (f: Series['f']) => {
    let d = '', pen = false;
    for (const x of xs) {
      const y = f(x);
      if (y === null || !Number.isFinite(y)) { pen = false; continue; }
      d += `${pen ? 'L' : 'M'}${sx(x).toFixed(1)},${sy(y).toFixed(1)}`;
      pen = true;
    }
    return d;
  };
  const at = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const t = Math.min(1, Math.max(0, ((e.clientX - r.left) * (W / r.width) - pl) / (W - pl - pr)));
    return from + Math.round(t * n) * ((to - from) / n);
  };
  const yTicks = [1, 1.5, 2, 2.5, 3, 4, 5].filter((t) => t <= yMax && t >= yMin);
  const near = (x: number) => sx(x) / W;
  const order = [...rules].sort((a, b) => a.value - b.value);
  return (
    <figure className="chart">
      <div className="chart-plot" ref={box}>
        <svg className="chart-svg" viewBox={`0 0 ${W} ${H}`} style={{ height: H }} role="img" aria-label={label} preserveAspectRatio="none"
          onPointerMove={(e) => { const x = at(e); setHover(x); if (onPick && e.buttons === 1) onPick(x); }}
          onPointerDown={(e) => { const x = at(e); setHover(x); onPick?.(x); }}
          onPointerLeave={() => setHover(null)}>
          <rect className="chart-zone" x={pl} y={sy(1)} width={W - pl - pr} height={Math.max(0, H - pb - sy(1))} rx={4} />
          {yTicks.map((t) => <g key={t}><line className="chart-grid" x1={pl} x2={W - pr} y1={sy(t)} y2={sy(t)} /><text x={pl - 8} y={sy(t) + 4} textAnchor="end">{t.toFixed(1)}</text></g>)}
          {xTicks.map((x, i) => <text key={x} x={sx(x)} y={H - 8} textAnchor={i === 0 && near(x) < 0.15 ? 'start' : i === xTicks.length - 1 && near(x) > 0.9 ? 'end' : 'middle'}>{fmtX(x)}</text>)}
          {rules.map((r) => <line key={r.kind} className={`chart-rule is-${r.kind}`} x1={pl} x2={W - pr} y1={sy(r.value)} y2={sy(r.value)} />)}
          {marker !== undefined && <line className="chart-rule is-cross" x1={sx(marker)} x2={sx(marker)} y1={pt} y2={H - pb} />}
          {series.map((s) => <path key={s.key} className={`chart-line is-${s.kind}`} d={path(s.f)} />)}
          {dots.map((d) => <circle key={`${d.x}`} className="chart-dot" cx={sx(d.x)} cy={sy(d.y)} r={5.5} fill="var(--series-2)"><title>{d.label}</title></circle>)}
          {marker !== undefined && series.map((s) => { const y = s.f(marker); return y === null || !Number.isFinite(y) ? null : <circle key={s.key} className="chart-dot" cx={sx(marker)} cy={sy(y)} r={s.kind === 'ref' ? 5 : 6.5} fill={SERIES_COLOR[s.kind]} />; })}
          {hover !== null && <line className="chart-rule is-cross" x1={sx(hover)} x2={sx(hover)} y1={pt} y2={H - pb} strokeDasharray="3 3" />}
        </svg>
        {hover !== null && (
          <div className="chart-tip" style={{ '--x': `${(near(hover) * 100).toFixed(1)}%`, '--tx': near(hover) < 0.3 ? '8px' : near(hover) > 0.7 ? 'calc(-100% - 8px)' : '-50%' } as CSSProperties}>
            <strong>{(tipTitle ?? fmtX)(hover)}</strong>
            {series.map((s) => { const y = s.f(hover); return y === null ? null : <div key={s.key}><span>{s.label}</span><b>{y >= 100 ? '>99' : y.toFixed(2)}</b></div>; })}
          </div>
        )}
      </div>
      <figcaption className="chart-legend">
        {series.map((s) => <span key={s.key}><i className={s.kind === 'ref' ? 'is-dash' : undefined} style={{ '--c': SERIES_COLOR[s.kind] } as CSSProperties} />{s.label}</span>)}
        {order.map((r) => <span key={r.kind}><i className={r.kind === 'liq' ? undefined : 'is-dash'} style={{ '--c': RULE_COLOR[r.kind] } as CSSProperties} />{r.label} {r.value.toFixed(2)}</span>)}
        {note}
      </figcaption>
    </figure>
  );
}

const GAUGE_TIER = { safe: ['t-hf-safe', 'Safe'], watch: ['t-hf-watch', 'Watch'], risk: ['t-hf-trigger', 'Trigger reached'], critical: ['t-hf-critical', 'Near liquidation'], none: ['muted', 'No debt'] } as const;
/** Health factor on a half circle from 0.80 to 2.60, with the number and its tier in words. */
export function HealthGauge({ hf, trigger, size = 200 }: { hf: bigint | null; trigger?: bigint; size?: number }) {
  const tier = riskTier(hf, trigger);
  const cls = GAUGE_TIER[tier][0];
  const word = tier === 'watch' && trigger !== undefined ? 'Near the trigger' : GAUGE_TIER[tier][1];
  const share = (v: number) => Math.min(1, Math.max(0.02, (v - 0.8) / 1.8));
  const L = Math.PI * 80;
  const v = hf === null ? 0 : share(toNum(hf));
  const mark = (x: number, color: string) => {
    const a = Math.PI * (1 - share(x));
    return <line x1={100 + 68 * Math.cos(a)} y1={98 - 68 * Math.sin(a)} x2={100 + 92 * Math.cos(a)} y2={98 - 92 * Math.sin(a)} stroke={color} strokeWidth={3} strokeLinecap="round" />;
  };
  return (
    <div className={`gauge ${cls}`} style={{ '--gauge': `${size}px` } as CSSProperties} role="img" aria-label={hf === null ? 'No debt, no health factor' : `Health factor ${fmtHf(hf)}, ${word.toLowerCase()}`}>
      <svg viewBox="0 0 200 110" aria-hidden>
        <path className="gauge-track" d="M20 98 A80 80 0 0 1 180 98" strokeWidth={13} />
        {hf !== null && <path className="gauge-arc" d="M20 98 A80 80 0 0 1 180 98" strokeWidth={13} strokeDasharray={L} strokeDashoffset={L * (1 - v)} />}
        {mark(1, 'var(--danger)')}{trigger !== undefined && mark(toNum(trigger), 'var(--warning)')}
      </svg>
      <div className="gauge-read"><b>{hf === null ? '—' : fmtHf(hf)}</b><span className="tiny fw-600">{word}</span></div>
    </div>
  );
}

/** Two or three parts of one whole, with the amounts written next to it. */
export function Donut({ parts, center, label }: { parts: { label: string; value: number; text: string; color: string }[]; center: ReactNode; label: string }) {
  const total = parts.reduce((s, p) => s + p.value, 0);
  const R = 44, C = 2 * Math.PI * R;
  const shown = parts.filter((p) => p.value > 0);
  const gap = shown.length > 1 ? 4 : 0;
  let acc = 0;
  return (
    <div className="donut">
      <div className="donut-fig" role="img" aria-label={label}>
        <svg viewBox="0 0 108 108" aria-hidden>
          <circle cx={54} cy={54} r={R} stroke="var(--surface-hover)" />
          {total > 0 && shown.map((p) => {
            const len = (p.value / total) * C;
            const el = <circle key={p.label} cx={54} cy={54} r={R} stroke={p.color} strokeDasharray={`${Math.max(0, len - gap)} ${C}`} strokeDashoffset={-acc} />;
            acc += len;
            return el;
          })}
        </svg>
        <figcaption aria-hidden>{center}</figcaption>
      </div>
      <ul className="donut-legend">
        {parts.map((p) => <li key={p.label}><i style={{ '--c': p.color } as CSSProperties} /><span>{p.label}</span><b>{p.text}</b></li>)}
      </ul>
    </div>
  );
}
