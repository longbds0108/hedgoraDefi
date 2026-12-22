'use client';

import Link from 'next/link';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { NETWORKS, VISIBLE_NETWORK_IDS } from '@/lib/chain';
import { useNetworkStatus } from '@/lib/network';
import { compute, hfAtPrice, toNum, w } from '@/lib/risk';
import { IArrowRight, IBolt, ILock, IShield, ISpark, IWallet } from '../icons';

/* ---------- The app: six cards in an asymmetric bento. Each card is one link: a large illustration on top,
   then the title, one line and an arrow. The illustrations are drawings, not data, except the simulator
   curve (the simulator's own hypothetical arithmetic, labelled so) and the network dots (live RPC status). ---------- */

/* Simulator: the simulator's own hypothetical scenario (0.1 cirBTC at $80,000, 4,000 USDC debt, LT 80%) */
const SIM = (() => {
  const quantity = w('0.1'), price = w('80000'), debt = w('4000'), lt = w('0.8');
  const pts = Array.from({ length: 21 }, (_, i) => toNum(hfAtPrice({ quantity, lt, debt }, (price * BigInt(100 - i * 2)) / 100n) ?? 0n));
  const shock = compute({ quantity, price: (price * 80n) / 100n, debt, lt, trigger: w('1.3'), target: w('1.6'),
    allocation: w('1500'), maxPerExecution: w('1000'), remainingDaily: w('1500') });
  return { pts, before: toNum(shock.hf ?? 0n), after: toNum(shock.postHF ?? 0n) };
})();

/** Health factor as the BTC price falls (left to right): the risk curve over trigger and liquidation lines,
 *  and the jump back up when the repayment runs at a 20 % fall. */
function SimArt() {
  const { pts, before, after } = SIM;
  const W = 320, H = 400, L = 14, R = 14, T = 64, B = 40, lo = 0.8, hi = 1.8;
  const x = (i: number) => L + (i / (pts.length - 1)) * (W - L - R);
  const y = (v: number) => T + (1 - (Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo)) * (H - T - B);
  const line = pts.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const sx = x(10); // index 10 = a 20 % fall
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="bv-art" aria-hidden>
      <defs>
        <linearGradient id="tour-sim-area" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#e77e85" stopOpacity="0.28" />
          <stop offset="1" stopColor="#e77e85" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${line} L${x(pts.length - 1)},${H - B} L${x(0)},${H - B} Z`} className="area" />
      <line x1={L} x2={W - R} y1={y(1.3)} y2={y(1.3)} className="trig" />
      <line x1={L} x2={W - R} y1={y(1)} y2={y(1)} className="liq" />
      <text x={L + 4} y={y(1.3) + 18} className="lbl">Trigger 1.30</text>
      <text x={L + 4} y={y(1) + 18} className="lbl">Liquidation 1.00</text>
      <path d={line} className="risk" />
      <line x1={sx} x2={sx} y1={y(before)} y2={y(after)} className="recover" />
      <circle cx={sx} cy={y(before)} r="5" className="dot-risk" />
      <circle cx={sx} cy={y(after)} r="11" className="halo" />
      <circle cx={sx} cy={y(after)} r="5" className="dot-recover" />
      <path d={`M${sx + 18} ${y(after) - 12} l-7 12 h6 l-3 10 l9 -13 h-6 l3 -9 z`} className="bolt" />
      <text x={sx} y={H - 10} textAnchor="middle" className="lbl">BTC −20 %</text>
    </svg>
  );
}

/** Positions & markets: a shield at the centre, linked to the four things a loan is made of. */
function PositionsArt() {
  const pills: [string, number, number][] = [['Collateral', 82, 48], ['Debt', 378, 48], ['Health factor', 82, 202], ['Policy', 378, 202]];
  return (
    <svg viewBox="0 0 460 250" className="bv-art" aria-hidden>
      <defs>
        <radialGradient id="tour-pos-glow"><stop offset="0" stopColor="#83aaff" stopOpacity="0.38" /><stop offset="1" stopColor="#83aaff" stopOpacity="0" /></radialGradient>
      </defs>
      <circle cx="230" cy="125" r="104" className="ring faint" />
      <circle cx="230" cy="125" r="72" className="ring" />
      <circle cx="230" cy="125" r="80" fill="url(#tour-pos-glow)" />
      {pills.map(([, px, py]) => <line key={`${px}-${py}`} x1="230" y1="125" x2={px} y2={py} className="link" />)}
      <circle cx="230" cy="125" r="40" className="core" />
      <path d="M230 96 l26 9 v20 c0 18 -11 31 -26 38 c-15 -7 -26 -20 -26 -38 v-20 z" className="shield" />
      <path d="M219 128 l8 8 l15 -16" className="check" />
      {pills.map(([label, px, py]) => (
        <g key={label}>
          <rect x={px - 66} y={py - 19} width="132" height="38" rx="19" className="pill" />
          <circle cx={px - 46} cy={py} r="4" className="pill-dot" />
          <text x={px + 8} y={py + 5} textAnchor="middle" className="pill-text">{label}</text>
        </g>
      ))}
    </svg>
  );
}

/** Dashboard: an abstract screen, a gauge, a few rows and a trend line. Shapes only, no numbers. */
function DashboardArt() {
  return (
    <svg viewBox="0 0 280 260" className="bv-art" aria-hidden>
      <defs>
        <linearGradient id="tour-dash-arc" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#74d9b2" /><stop offset="1" stopColor="#83aaff" /></linearGradient>
        <linearGradient id="tour-dash-area" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#b4dfff" stopOpacity="0.25" /><stop offset="1" stopColor="#b4dfff" stopOpacity="0" /></linearGradient>
      </defs>
      <rect x="14" y="14" width="252" height="232" rx="18" className="panel" />
      <circle cx="34" cy="34" r="3.5" className="tdot" /><circle cx="46" cy="34" r="3.5" className="tdot" /><circle cx="58" cy="34" r="3.5" className="tdot" />
      <circle cx="86" cy="104" r="40" className="track" />
      <circle cx="86" cy="104" r="40" className="arc" pathLength="100" strokeDasharray="72 100" transform="rotate(-90 86 104)" />
      <path d="M86 88 l13 5 v10 c0 9 -6 15 -13 19 c-7 -4 -13 -10 -13 -19 v-10 z" className="mini-shield" />
      <rect x="148" y="74" width="96" height="9" rx="4.5" className="bar hi" />
      <rect x="148" y="94" width="74" height="9" rx="4.5" className="bar" />
      <rect x="148" y="114" width="86" height="9" rx="4.5" className="bar" />
      <rect x="148" y="134" width="52" height="9" rx="4.5" className="bar" />
      <path d="M34 226 L34 206 C60 200 74 186 98 190 S140 210 162 196 S206 168 246 172 L246 226 Z" className="trend-area" />
      <path d="M34 206 C60 200 74 186 98 190 S140 210 162 196 S206 168 246 172" className="trend" />
    </svg>
  );
}

/** Activity: three on-chain steps joined by a moving line: deposit, policy, protection. */
function ActivityArt() {
  return (
    <div className="bv-flow" aria-hidden>
      <span className="bv-node"><IWallet size={20} /></span>
      <i className="bv-wire" />
      <span className="bv-node"><IShield size={20} /></span>
      <i className="bv-wire" />
      <span className="bv-node is-hot"><IBolt size={20} /></span>
    </div>
  );
}

/** AI assistant: a question, an answer being written, a suggested follow-up. */
function AssistantArt() {
  return (
    <div className="bv-chat" aria-hidden>
      <span className="bv-msg is-user">Explain my health factor</span>
      <span className="bv-msg is-ai"><span className="bv-avatar"><ISpark size={14} /></span><span className="bv-lines"><i /><i /><i /></span></span>
      <span className="bv-msg is-suggest">Draft a protection policy</span>
    </div>
  );
}

/** Arc networks: the dot is the live RPC status; the label keeps testnet use and the read-only mainnet apart. */
function NetNode({ id }: { id: 'testnet' | 'mainnet' }) {
  const st = useNetworkStatus(id);
  return (
    <span className="bv-net">
      <img src="/eco/arc.png" alt="" width={22} height={22} />
      <span>{NETWORKS[id].label}</span>
      <span className={`status-dot ${st.state === 'online' ? 'is-monitoring' : st.state === 'offline' ? 'is-danger' : 'is-idle'}`} />
      <span className={`bv-state ${id === 'testnet' ? 'is-live' : 'is-ro'}`}>{id === 'testnet' ? 'Live' : 'Read-only'}</span>
    </span>
  );
}

function NetworksArt() {
  return (
    <div className="bv-nets">
      {VISIBLE_NETWORK_IDS.map((id, i) => <Fragment key={id}>{i > 0 && <i className="bv-bridge" aria-hidden />}<NetNode id={id} /></Fragment>)}
      <span className="sr-only">Arc Mainnet contracts are deployed for integration testing only; the app is read-only there.</span>
    </div>
  );
}

type Tile = { href: string; area: string; title: string; text: string; art: ReactNode };

/* DOM order is the reading order: positions, simulator, dashboard, activity, assistant, networks. */
const TILES: Tile[] = [
  { href: '/positions', area: 'positions', title: 'Positions & Markets', text: 'Monitor your loans and manage liquidation risk.', art: <PositionsArt /> },
  { href: '/simulator', area: 'simulator', title: 'Risk Simulator', text: 'See how protection responds to market volatility.',
    art: <><span className="bv-pill">Illustrative scenario</span><SimArt /></> },
  { href: '/home', area: 'home', title: 'Dashboard', text: 'Your entire position in one place.', art: <DashboardArt /> },
  { href: '/activity', area: 'activity', title: 'Activity', text: 'Track every on-chain action.', art: <ActivityArt /> },
  { href: '/assistant', area: 'assistant', title: 'AI Assistant', text: 'Understand risk and draft protection policies.', art: <AssistantArt /> },
  { href: '/settings', area: 'networks', title: 'Arc Networks', text: 'Explore Arc network environments.', art: <NetworksArt /> },
];

export function AppTour() {
  return (
    <div className="tour-bento">
      {TILES.map((t) => (
        <Link key={t.href} href={t.href} className={`tour-tile tour-area-${t.area}`}>
          <div className={`tour-visual visual-${t.area}`}>{t.art}</div>
          <div className="tour-copy">
            <div>
              <h3>{t.title}</h3>
              <p>{t.text}</p>
            </div>
            <span className="tour-arrow" aria-hidden><IArrowRight size={16} /></span>
          </div>
        </Link>
      ))}
    </div>
  );
}

/* ---------- Security: who can do what ---------- */
const ACTORS: { icon: ReactNode; who: string; can: string; cannot: string }[] = [
  { icon: <IWallet size={22} />, who: 'You, the owner', can: 'Deposit, withdraw free balance, create, edit, pause and revoke policies.', cannot: 'Spend another owner’s reserve.' },
  { icon: <IBolt size={22} />, who: 'Any executor', can: 'Call executeProtection once the health factor is at or below the trigger, and earn the policy’s tip, if set. A policy can restrict this to allowlisted keepers.', cannot: 'Choose the amount, the recipient or any limit.' },
  { icon: <ILock size={22} />, who: 'The admin', can: 'Allowlist keepers. Enable or disable lending adapters and set the maximum oracle age, each 24 hours after announcing it on-chain. Pause new exposure (new policies, added funds). Each pause lasts at most 7 days; the admin can pause again.', cannot: 'Reach any user reserve, change a policy’s limits, or stop execution, revokes and withdrawals.' },
  { icon: <ISpark size={22} />, who: 'The assistant', can: 'Read the context you share and draft a policy for you to review.', cannot: 'Hold keys, sign or raise a limit.' },
];

export function SecurityActors() {
  return (
    <>
      <div className="actor-grid">
        {ACTORS.map((a) => (
          <div key={a.who} className="actor">
            <span className="actor-icon">{a.icon}</span>
            <h3>{a.who}</h3>
            <p><span className="label">Can</span>{a.can}</p>
            <p className="cannot"><span className="label">Cannot</span>{a.cannot}</p>
          </div>
        ))}
      </div>
      <p className="actor-foot"><IShield size={16} />Per-execution and daily caps, cooldown, expiry and oracle freshness are re-checked on-chain at every execution. Stale prices revert the call.</p>
    </>
  );
}

/* ---------- Build status: three stage cards (built on top, next and planned below), details slide up on hover or tap ---------- */
type Stage = 'built' | 'next' | 'planned';
const STAGES: { state: Stage; title: string; items: string[] }[] = [
  { state: 'built', title: 'Built', items: [
    'Contracts v4 on Arc Testnet, source-verified, unaudited',
    'Permissionless execution with a capped tip',
    'Keeper on new blocks, one round every 2 s',
    'Proof: protected loan held at HF 1.52, unprotected liquidated',
    'Benchmark: keeper 12 / 12, permissionless 5 / 5',
    'BTC price feed signed by Pyth Pro, updated 24/7',
    'Test markets with Circle cirBTC',
    'CCTP V2 top-up',
  ] },
  { state: 'next', title: 'Next', items: ['Keeper alerts', 'A live keyless oracle on Arc', 'Morpho Blue and Aave V4 adapters', 'Independent audit'] },
  { state: 'planned', title: 'Planned', items: ['Circle Borrow market', 'Permit2 approvals', 'Gateway deposits'] },
];

/** The drawing in the middle of a card: a faded grid and thin outlines on a 3–4 s loop. Built: a circle rises
 *  into a fixed square and fades. Next: a second circle swings on a short arc around the first. Planned: two
 *  equal circles part sideways and merge again. */
function StageArt({ state }: { state: Stage }) {
  return (
    <div className="stage-art" aria-hidden>
      <span className="stage-grid" />
      {state === 'built' && <span className="g-frame"><span className="g-circle" /></span>}
      {state === 'next' && <><span className="g-circle is-fixed" /><span className="g-circle is-orbit" /></>}
      {state === 'planned' && <><span className="g-circle" /><span className="g-circle is-shift" /></>}
    </div>
  );
}

function StageCard({ state, title, items }: { state: Stage; title: string; items: string[] }) {
  const [open, setOpen] = useState(false);
  const id = `stage-${state}`;
  return (
    <article className={`stage-card is-${state}`} data-open={open}>
      <span className="stage-cross is-l" aria-hidden /><span className="stage-cross is-r" aria-hidden />
      <StageArt state={state} />
      <div className="stage-body">
        <button type="button" className="stage-head" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
          <span className="stage-name"><span className="stage-title">{title}</span><span className="stage-count">{items.length}</span></span>
          <svg className="stage-expand" viewBox="0 0 20 20" aria-hidden>{open
            ? <><path d="M4 16l5-5M9 11H5M9 11v4" /><path d="M16 4l-5 5M11 9h4M11 9V5" /></>
            : <><path d="M3 17l6-6M3 17h4M3 17v-4" /><path d="M17 3l-6 6M17 3h-4M17 3v4" /></>}</svg>
          <span className="sr-only">{open ? 'Hide' : 'Show'} the list</span>
        </button>
        <ul id={id} className="stage-list">{items.map((i) => <li key={i}>{i}</li>)}</ul>
      </div>
    </article>
  );
}

/** Dotted connector in the row between the cards. Drawn as SVG at the row's measured size so the dots can move:
 *  both branches start at the top centre, so the dots run down from built and split toward next and planned.
 *  The ends sit at (width - column gap) / 4 from each side, the centres of the two lower cards. */
function StageLink() {
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<{ w: number; h: number; gx: number } | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => {
      const r = el.getBoundingClientRect();
      const gx = parseFloat(getComputedStyle(el).getPropertyValue('--gx')) || 24;
      setBox({ w: Math.round(r.width), h: Math.round(r.height), gx });
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  let paths: string[] = [];
  if (box && box.w > 0 && box.h > 0) {
    const { w, h, gx } = box;
    const c = w / 2, l = (w - gx) / 4, r = w - l, mid = Math.round(h / 2), k = 10;
    paths = [
      `M${c} 0V${mid}H${l + k}Q${l} ${mid} ${l} ${mid + k}V${h}`,
      `M${c} 0V${mid}H${r - k}Q${r} ${mid} ${r} ${mid + k}V${h}`,
    ];
  }
  return (
    <div ref={ref} className="stage-link" aria-hidden>
      {paths.length > 0 && <svg width={box!.w} height={box!.h}>{paths.map((d) => <path key={d} d={d} />)}</svg>}
    </div>
  );
}

/** Built on top in the middle, next and planned below. A four-column grid: each card spans two columns and the
 *  dotted connector sits in the row between, so its ends stay on the card centres at any width. */
export function BuildStatus() {
  const [built, next, planned] = STAGES;
  return (
    <div className="stage-tree">
      <StageCard {...built} />
      <StageLink />
      <StageCard {...next} />
      <StageCard {...planned} />
    </div>
  );
}
