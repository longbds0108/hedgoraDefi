'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { TokenIcon } from './ui';

/* Line icons drawn for Hedgora — thin ice-blue strokes, no fills. */
const IconMonitor = () => (
  <svg viewBox="0 0 64 64" aria-hidden>
    <circle cx="32" cy="32" r="22" />
    <circle cx="32" cy="32" r="13" strokeOpacity=".55" />
    <circle cx="32" cy="32" r="3.5" className="fill" />
    <path d="M32 32 L49 18" className="sweep" />
    <path d="M10 32h6M48 32h6M32 10v6M32 48v6" strokeOpacity=".5" />
  </svg>
);
const IconTrigger = () => (
  <svg viewBox="0 0 64 64" aria-hidden>
    <path d="M8 40h48" strokeDasharray="3 4" strokeOpacity=".6" />
    <path d="M8 16 C22 20 30 30 36 40 S48 50 56 52" />
    <rect x="31" y="35" width="10" height="10" transform="rotate(45 36 40)" className="fill" />
    <path d="M36 8v14" strokeOpacity=".5" />
  </svg>
);
const IconRepay = () => (
  <svg viewBox="0 0 64 64" aria-hidden>
    <circle cx="20" cy="32" r="12" />
    <path d="M20 26v12M16.5 29.5c0-2 1.6-3 3.5-3s3.5 1 3.5 2.6c0 3.8-7 2.2-7 6 0 1.6 1.6 2.6 3.5 2.6s3.5-1 3.5-3" strokeOpacity=".8" />
    <path d="M34 32h14M42 25l7 7-7 7" />
    <rect x="50" y="22" width="8" height="20" strokeOpacity=".55" />
  </svg>
);

const STEPS: { n: string; title: string; text: string; icon: ReactNode; chip: ReactNode }[] = [
  {
    n: '01', title: 'Monitor', text: 'A keeper checks each policy’s health factor on new Arc blocks, at most once every 2 seconds, to stay within the RPC’s read limit. The testnet keeper follows blocks over WebSocket.', icon: <IconMonitor />,
    chip: <><span className="pair-icons"><TokenIcon symbol="cirBTC" size={22} /><TokenIcon symbol="USDC" size={22} /></span><span>HF <b>1.42</b></span></>,
  },
  {
    n: '02', title: 'Trigger', text: 'At or below your trigger, the contract re-checks every limit before it acts.', icon: <IconTrigger />,
    chip: <><span className="chip-dot warn" /><span>HF <b className="t-warning">≤ 1.30</b></span></>,
  },
  {
    n: '03', title: 'Repay', text: 'Your USDC or EURC reserve repays the debt in the same currency. Final in under a second, with no reorg.', icon: <IconRepay />,
    chip: <><TokenIcon symbol="USDC" size={22} /><span><b>−1,000</b> USDC · HF <b className="t-success">1.60</b></span></>,
  },
];

export function ProtectionFlow() {
  const [active, setActive] = useState(0);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const t = setInterval(() => setActive((a) => (a + 1) % 3), 2800);
    return () => clearInterval(t);
  }, []);
  return (
    <ol className="pflow" aria-label="How protection works">
      {STEPS.map((s, i) => (
        <li key={s.n} data-active={active === i} onMouseEnter={() => setActive(i)}>
          <div className="pflow-icon">{s.icon}</div>
          <span className="pflow-n">{s.n}</span>
          <h3>{s.title}</h3>
          <p>{s.text}</p>
          <div className="pflow-chip">{s.chip}</div>
          {i < 2 && <span className="pflow-link" aria-hidden><i /></span>}
        </li>
      ))}
    </ol>
  );
}
