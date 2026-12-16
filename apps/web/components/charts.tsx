'use client';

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
    <figure className="stack-sm m-0">
      <svg className="chart-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Health factor versus collateral price, before and after repayment">
        {yTicks.map((t) => <g key={t}><line x1={pl} x2={W - pr} y1={sy(t)} y2={sy(t)} stroke="var(--border)" /><text x={pl - 8} y={sy(t) + 4} textAnchor="end">{t.toFixed(2)}</text></g>)}
        {valid && xTicks.map((p) => <text key={p} x={sx(p)} y={H - 8} textAnchor="middle">{sign}{Math.round(p).toLocaleString('en-US')}</text>)}
        <rect x={pl} y={sy(1)} width={W - pl - pr} height={H - pb - sy(1)} fill="var(--danger-soft)" /><line x1={pl} x2={W - pr} y1={sy(1)} y2={sy(1)} stroke="var(--danger)" strokeOpacity=".6" />
        <text className="f-danger" x={W - pr - 8} y={H - pb - 8} textAnchor="end">liquidation zone · HF &lt; 1.00</text>
        <line x1={pl} x2={W - pr} y1={sy(trigger)} y2={sy(trigger)} stroke="var(--warning)" strokeDasharray="6 5" />
        <line x1={pl} x2={W - pr} y1={sy(target)} y2={sy(target)} stroke="var(--success)" strokeDasharray="2 4" />
        {valid && <>
          <path d={line(debt)} fill="none" stroke="var(--muted)" strokeWidth="1.2" strokeDasharray="3 4" />
          {postDebt !== debt && <path d={line(postDebt)} fill="none" stroke="var(--primary)" strokeWidth="1.6" />}
          <line x1={sx(price)} x2={sx(price)} y1={pt} y2={H - pb} stroke="var(--accent)" strokeDasharray="3 3" />
          <text className="f-accent" x={sx(price) + (sx(price) > W * 0.7 ? -6 : 6)} y={pt + 10} textAnchor={sx(price) > W * 0.7 ? 'end' : 'start'}>scenario price</text>
        </>}
      </svg>
      <div className="chart-legend">
        <span className="c-muted"><i />Before repay</span>
        <span className="c-accent"><i />After repay</span>
        <span className="c-warning"><i className="dashed" />Trigger</span>
        <span className="c-success"><i className="dashed" />Target</span>
      </div>
    </figure>
  );
}
