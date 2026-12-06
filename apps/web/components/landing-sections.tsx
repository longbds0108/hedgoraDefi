'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { TokenIcon } from './ui';
import { useLiveBtcUsd } from '@/lib/live-price';
import { compute, fmtAmt, fmtHf, fmtUsd, toNum, validatePolicy, w, type LimitReason } from '@/lib/risk';

/* Example position: 0.1 BTC collateral, 2,500 USDC debt, 80% liquidation threshold. */
const EX = { quantity: w('0.1'), base: 80000, debt: w('2500'), lt: w('0.8') };
const LIMIT_TEXT: Record<LimitReason, string> = {
  target: 'Target reached', debt: 'Full debt repaid', allocation: 'Allocation cap', 'per-execution': 'Per-execution cap', daily: 'Daily cap',
};

/* ---------------- 01 / THE RISK ---------------- */

interface PathPoint { drop: number; bare: number; prot: number; spent: number; exec: boolean }

/** Walks the price down in 0.25 % steps and lets the policy act whenever HF ≤ trigger, using the same compute() as the app. */
function buildPath(base: number): PathPoint[] {
  const out: PathPoint[] = [];
  let debt = EX.debt, allocation = w('1500'), daily = w('1500'), spent = 0n;
  for (let i = 0; i <= 160; i++) {
    const drop = i / 4;
    const price = w(String(Math.round(base * (1 - drop / 100))));
    const bare = compute({ ...EX, price, debt: EX.debt, trigger: 0n, target: 0n, allocation: 0n, maxPerExecution: 0n, remainingDaily: 0n }).hf!;
    const r = compute({ ...EX, price, debt, trigger: w('1.3'), target: w('1.6'), allocation, maxPerExecution: w('1000'), remainingDaily: daily });
    let exec = false;
    if (r.actualRepay > 0n) { debt = r.postDebt; allocation -= r.actualRepay; daily -= r.actualRepay; spent += r.actualRepay; exec = true; }
    out.push({ drop, bare: toNum(bare), prot: toNum(r.actualRepay > 0n ? r.postHF! : r.hf!), spent: toNum(spent), exec });
  }
  return out;
}

export function RiskStudy() {
  // The starting price is the live USD feed when it can be read; otherwise the example price, labelled as such.
  const live = useLiveBtcUsd();
  const base = live.usd ?? EX.base;
  const path = useMemo(() => buildPath(base), [base]);
  const priceAt = (d: number) => Math.round(base * (1 - d / 100));
  const [drop, setDrop] = useState(25);
  const cur = path[Math.round(drop * 4)];
  const W = 720, H = 360, pl = 44, pr = 72, pt = 20, pb = 34;
  const lo = 0.8, hi = 1.8;
  const sx = (d: number) => pl + (d / 40) * (W - pl - pr);
  const sy = (v: number) => pt + (1 - (Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo)) * (H - pt - pb);
  const line = (k: 'bare' | 'prot') => path.map((p, i) => `${i ? 'L' : 'M'}${sx(p.drop).toFixed(1)},${sy(p[k]).toFixed(1)}`).join(' ');
  const execs = path.filter((p) => p.exec);
  // HF 1.00 at 2,500 debt / (0.1 × 0.8) = 31,250 USD per BTC: the drop from the starting price where the unprotected position is liquidatable.
  const liqDrop = Math.max(0, (1 - 31250 / base) * 100);

  return (
    <div className="lh-terminal lh-bracket">
    <div className="ed-risk">
      <div className="stack-lg">
        <div className="loan-visual" aria-label="Example position: 0.1 cirBTC collateral, 2,500 USDC debt">
          <div className="coin coin-lg">
            <span className="coin-halo" aria-hidden />
            <TokenIcon symbol="cirBTC" size={76} />
            <span className="coin-meta"><span className="label">Collateral</span><b>0.1 cirBTC</b><span className="mono small" style={{ color: cur.bare <= 1.3 ? 'var(--warning)' : 'var(--secondary)' }}>${priceAt(drop).toLocaleString('en-US')}</span></span>
          </div>
          <span className="loan-link" aria-hidden><i /></span>
          <div className="coin">
            <TokenIcon symbol="USDC" size={48} />
            <span className="coin-meta"><span className="label">Debt</span><b>2,500 USDC</b></span>
          </div>
        </div>
        <div>
          <span className="label">BTC price move</span>
          <div className="ed-giant" aria-live="polite">−{drop.toFixed(drop % 1 ? 2 : 0)}<span className="unit">%</span></div>
        </div>
        <div className="lh-presets" role="group" aria-label="Scenario presets">
          {[10, 20, 30].map((p) => <button key={p} type="button" aria-pressed={drop === p} onClick={() => setDrop(p)}>−{p}%</button>)}
        </div>
        <label className="range-row" style={{ borderTop: '1px solid var(--border)' }}>
          <span className="between"><span className="label">BTC price</span><output>${priceAt(drop).toLocaleString('en-US')}</output></span>
          <input type="range" min={0} max={40} step={0.25} value={drop} onChange={(e) => setDrop(Number(e.target.value))} aria-label="BTC price drop, percent" />
        </label>
      </div>

      <figure className="frame" style={{ margin: 0 }}>
        <svg className="chart-svg" viewBox={`0 0 ${W} ${H}`} role="img"
          aria-label={`Illustrative model. At a ${drop}% BTC drop the unprotected health factor is ${cur.bare.toFixed(2)} and the protected one is ${cur.prot.toFixed(2)}.`}>
          <defs>
            <pattern id="liq-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" stroke="var(--danger)" strokeOpacity=".35" /></pattern>
          </defs>
          {[0.8, 1.0, 1.2, 1.4, 1.6, 1.8].map((t) => (
            <g key={t}><line x1={pl} x2={W - pr} y1={sy(t)} y2={sy(t)} stroke="var(--border)" /><text x={pl - 8} y={sy(t) + 4} textAnchor="end">{t.toFixed(2)}</text></g>
          ))}
          {[0, 10, 20, 30, 40].map((d) => <text key={d} x={sx(d)} y={H - 10} textAnchor="middle">{d ? `−${d}` : 0}%</text>)}
          <rect x={pl} y={sy(1.0)} width={W - pl - pr} height={sy(lo) - sy(1.0)} fill="url(#liq-hatch)" />
          <line x1={pl} x2={W - pr} y1={sy(1.0)} y2={sy(1.0)} stroke="var(--danger)" strokeOpacity=".7" />
          <text x={W - pr + 8} y={sy(1.0) + 4} style={{ fill: 'var(--danger)' }}>LIQ 1.00</text>
          <line x1={pl} x2={W - pr} y1={sy(1.3)} y2={sy(1.3)} stroke="var(--warning)" strokeDasharray="6 5" />
          <text x={W - pr + 8} y={sy(1.3) + 4} style={{ fill: 'var(--warning)' }}>TRIG 1.30</text>
          <line x1={pl} x2={W - pr} y1={sy(1.6)} y2={sy(1.6)} stroke="var(--success)" strokeDasharray="2 4" />
          <text x={W - pr + 8} y={sy(1.6) + 4} style={{ fill: 'var(--success)' }}>TGT 1.60</text>
          <path d={line('bare')} fill="none" stroke="var(--muted)" strokeDasharray="3 4" />
          <path d={line('prot')} fill="none" stroke="var(--accent)" strokeWidth="1.6" style={{ filter: 'drop-shadow(0 0 6px rgba(180,223,255,.45))' }} />
          {execs.map((p) => (
            <g key={p.drop}>
              <rect x={sx(p.drop) - 5} y={sy(p.prot) - 5} width="10" height="10" fill="none" stroke="var(--accent)" />
              <text x={sx(p.drop) + 9} y={sy(p.prot) - 9} style={{ fill: 'var(--accent)' }}>REPAY</text>
            </g>
          ))}
          <line x1={sx(liqDrop)} x2={sx(liqDrop)} y1={sy(1.0) - 6} y2={sy(1.0) + 6} stroke="var(--danger)" />
          <line x1={sx(drop)} x2={sx(drop)} y1={pt} y2={H - pb} stroke="var(--border-strong)" />
          <circle cx={sx(drop)} cy={sy(cur.bare)} r="3" fill="var(--muted)" />
          <circle cx={sx(drop)} cy={sy(cur.prot)} r="3.5" fill="var(--accent)" />
        </svg>
        <figcaption className="chart-legend" style={{ marginTop: 12 }}>
          <span style={{ color: 'var(--accent)' }}><i />With policy</span>
          <span><i className="dashed" />Unprotected</span>
          <span className="illustrative-tag">Illustrative</span>
        </figcaption>
        <p className="tiny muted" style={{ marginTop: 10 }}>
          Illustrative policy: 0.1 cirBTC at ${Math.round(base).toLocaleString('en-US')}
          {live.state === 'live' && live.updatedAt
            ? ` (USD feed on Arc Testnet, read on page load, last update ${Math.max(0, Math.round((Date.now() / 1000 - live.updatedAt) / 60))} min ago)`
            : live.state === 'loading' ? ' (reading the live feed…)' : ' (live feed unavailable, example price)'}
          , 2,500 USDC debt, LT 80%. Trigger 1.30, target 1.60, at most 1,000 USDC per run, allocation and daily limit 1,500 USDC. Price falls in 0.25 % steps; not a backtest.
        </p>
      </figure>
    </div>
    <div className="ed-facts lh-strip" aria-label="Simulation results">
      <div><span className="label">Unprotected HF</span><span className={`ed-num ${cur.bare < 1 ? 't-danger' : cur.bare <= 1.3 ? 't-warning' : ''}`}>{cur.bare.toFixed(2)}</span></div>
      <div className="lh-protected lh-bracket"><span className="label">With policy</span><span className="ed-num">{cur.prot.toFixed(2)}</span></div>
      <div><span className="label">Reserve used · USDC</span><span className="ed-num">{cur.spent.toLocaleString('en-US', { maximumFractionDigits: 0 })}</span></div>
    </div>
    </div>
  );
}

/* ---------------- 03 / THE POLICY ---------------- */

const PARAM_IDS = ['TRIGGER', 'TARGET', 'EXECUTION_LIMIT', 'DAILY_LIMIT', 'RESERVE_ALLOCATION'];

export function PolicyLab() {
  const [trigger, setTrigger] = useState(1.3);
  const [target, setTarget] = useState(1.6);
  const [perExec, setPerExec] = useState(1000);
  const [daily, setDaily] = useState(1500);
  const [alloc, setAlloc] = useState(1500);
  const FREE = 2500; // example free reserve

  const limits = { trigger: w(trigger.toFixed(2)), target: w(target.toFixed(2)), maxPerExecution: w(perExec), dailyLimit: w(daily), allocation: w(alloc), freeReserve: w(FREE) };
  const errors = validatePolicy(limits);
  const errList = Object.values(errors);
  // Price at which HF reaches the trigger: p = trigger × debt / (qty × LT)
  const trigPrice = (trigger * 2500) / (0.1 * 0.8);
  const r = compute({ ...EX, price: w(String(Math.round(trigPrice))), trigger: limits.trigger, target: limits.target, allocation: limits.allocation, maxPerExecution: limits.maxPerExecution, remainingDaily: limits.dailyLimit });

  const rows: [string, number, number, number, number, (n: number) => void, (n: number) => string][] = [
    ['Trigger health factor', trigger, 1.05, 1.8, 0.05, setTrigger, (n) => n.toFixed(2)],
    ['Target health factor', target, 1.2, 2.5, 0.05, setTarget, (n) => n.toFixed(2)],
    ['Max per execution', perExec, 100, 3000, 50, setPerExec, (n) => n.toLocaleString('en-US')],
    ['Daily limit', daily, 100, 5000, 50, setDaily, (n) => n.toLocaleString('en-US')],
    ['Reserve allocation', alloc, 0, 3000, 50, setAlloc, (n) => n.toLocaleString('en-US')],
  ];

  return (
    <div className="policy-lab">
      <div>
        <p className="policy-sentence">
          At HF <b>{trigger.toFixed(2)}</b>, repay up to <b>{perExec.toLocaleString('en-US')} USDC</b> to restore <b>{target.toFixed(2)}</b>.
        </p>
        <div style={{ marginTop: 32 }}>
          {rows.map(([label, v, min, max, step, set, fmt], i) => (
            <label key={label} className="range-row">
              <span className="between"><span className="label"><span className="lh-id" aria-hidden>{`0${i + 1} / ${PARAM_IDS[i]}`}</span>{label}</span><output>{fmt(v)}</output></span>
              <input type="range" min={min} max={max} step={step} value={v} onChange={(e) => set(Number(e.target.value))} aria-label={label} />
            </label>
          ))}
        </div>
      </div>
      <div className="frame lh-bracket stack-lg" style={{ alignSelf: 'start' }}>
        <div className="row" style={{ gap: 14 }}>
          <span className="pair-icons"><TokenIcon symbol="cirBTC" size={34} /><TokenIcon symbol="USDC" size={34} /></span>
          <span><b style={{ fontWeight: 500 }}>cirBTC / USDC</b><span className="tiny muted" style={{ display: 'block' }}>Illustrative · 0.1 cirBTC · 2,500 USDC debt · LT 80% · example free reserve 2,500 USDC</span><span className="tiny muted" style={{ display: 'block' }}>Trigger price: {trigger.toFixed(2)} × 2,500 ÷ (0.1 × 0.8) = {Math.round(trigPrice).toLocaleString('en-US')} USD per cirBTC</span></span>
        </div>
        <div className="preview-grid">
          <div><span className="label">Trigger price</span><span className="ed-num">{fmtUsd(w(String(Math.round(trigPrice))))}</span></div>
          <div><span className="label">Repayment</span><span className="ed-num">{fmtAmt(r.actualRepay)}</span><p>USDC</p></div>
          <div><span className="label">HF after</span><span className={`ed-num ${r.state === 'partial' ? 't-warning' : r.state === 'insufficient' ? 't-danger' : ''}`}>{fmtHf(r.postHF)}</span><p>{r.limitedBy ? LIMIT_TEXT[r.limitedBy] : '—'}</p></div>
          <div><span className="label">State</span><span className="ed-num" style={{ textTransform: 'capitalize' }}>{r.state === 'full' ? 'Full' : r.state}</span></div>
        </div>
        {errList.length > 0 && <div className="notice notice-warning" role="alert"><div className="stack-sm">{errList.map((e) => <span key={e}>{e}</span>)}</div></div>}
        <Link href="/protection" className="text-link">Configure in app →</Link>
      </div>
    </div>
  );
}

/* ---------------- 04 / THE RESERVE ---------------- */

export function ReserveFlow() {
  const threads = Array.from({ length: 9 }, (_, i) => {
    const y0 = 70 + i * 26, y1 = 176 + (i - 4) * 4;
    return `M150,${y0} C300,${y0} 330,${y1} 470,${y1}`;
  });
  const out = Array.from({ length: 5 }, (_, i) => {
    const y = 176 + (i - 2) * 5, y2 = 150 + i * 13;
    return `M530,${y} C610,${y} 620,${y2} 700,${y2}`;
  });
  return (
    <figure className="frame" style={{ margin: 0 }}>
      <svg className="chart-svg" viewBox="0 0 800 360" role="img" aria-label="Diagram: allocated stablecoins in the owner's reserve flows only through the repay executor into the designated debt position. Free balance stays withdrawable.">
        <g>
          <rect x="40" y="56" width="110" height="238" fill="none" stroke="var(--border-strong)" />
          <rect x="40" y="56" width="110" height="140" fill="var(--primary-soft)" stroke="var(--accent)" strokeOpacity=".6" />
          <text x="40" y="44" style={{ fill: 'var(--accent)' }}>[ STABLE_RESERVE ]</text>
          <text x="50" y="80">ALLOCATED</text>
          <circle cx="95" cy="138" r="34" fill="rgba(39,117,202,.18)" style={{ filter: 'blur(10px)' }} />
          <image href="/tokens/usdc.png" x="71" y="114" width="48" height="48" />
          <text x="50" y="222">FREE</text>
          <image href="/tokens/usdc.png" x="80" y="242" width="28" height="28" opacity=".45" />
        </g>
        {threads.map((d, i) => (
          <g key={i}>
            <path className="thread" d={d} stroke={i < 5 ? 'rgba(180,223,255,.32)' : 'rgba(117,129,140,.22)'} />
            {i < 5 && <path className="thread-pulse" d={d} stroke="#e6f4ff" style={{ animationDelay: `${i * 0.6}s` }} />}
          </g>
        ))}
        <g transform="translate(500 176)">
          <rect x="-30" y="-30" width="60" height="60" fill="var(--background)" stroke="var(--accent)" />
          <rect x="-12" y="-12" width="24" height="24" fill="none" stroke="var(--accent)" transform="rotate(45)" />
          <circle r="3" fill="#fff" />
        </g>
        <text x="460" y="128" style={{ fill: 'var(--accent)' }}>[ REPAY_EXECUTOR ]</text>
        {out.map((d, i) => (
          <g key={i}><path className="thread" d={d} stroke="rgba(180,223,255,.4)" /><path className="thread-pulse" d={d} stroke="#fff" style={{ animationDelay: `${0.3 + i * 0.5}s` }} /></g>
        ))}
        <g>
          <rect x="700" y="132" width="64" height="88" fill="none" stroke="var(--border-strong)" />
          <text x="700" y="120" style={{ fill: 'var(--accent)' }}>DEBT</text>
          <image href="/tokens/btc.png" x="711" y="146" width="28" height="28" />
          <image href="/tokens/usdc.png" x="729" y="160" width="28" height="28" />
          <text x="710" y="208" style={{ fill: 'var(--success)' }}>HF ↑</text>
        </g>
      </svg>
    </figure>
  );
}
