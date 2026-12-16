'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { NETWORKS, NETWORK_IDS } from '@/lib/chain';
import { fmtBlock, useNetworkStatus } from '@/lib/network';
import { compute, fmtAmt, fmtHf, hfAtPrice, toNum, w } from '@/lib/risk';
import { PRESETS } from '@/lib/presets';
import { EXAMPLE, exampleDebt } from './landing-example';
import { IArrowRight, IBolt, ILock, IShield, ISpark, IWallet } from './icons';

/* ---------- Simulator preview: the shared example position (landing-example.ts), hypothetical only ---------- */
const SIM = (() => {
  const quantity = EXAMPLE.quantity, price = w(String(EXAMPLE.price)), debt = exampleDebt(EXAMPLE.price), lt = EXAMPLE.lt;
  const pts = Array.from({ length: 21 }, (_, i) => toNum(hfAtPrice({ quantity, lt, debt }, (price * BigInt(100 - i * 2)) / 100n) ?? 0n));
  const shock = compute({ quantity, price: (price * 80n) / 100n, debt, lt, trigger: EXAMPLE.trigger, target: EXAMPLE.target,
    allocation: EXAMPLE.allocation, maxPerExecution: EXAMPLE.maxPerExecution, remainingDaily: EXAMPLE.daily });
  return { pts, shock };
})();

function Spark({ pts }: { pts: number[] }) {
  const W = 260, H = 70, lo = 0.8, hi = 1.8;
  const x = (i: number) => (i / (pts.length - 1)) * W;
  const y = (v: number) => H - ((Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo)) * H;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="tour-spark" aria-hidden>
      <line x1="0" x2={W} y1={y(1.3)} y2={y(1.3)} className="trig" />
      <line x1="0" x2={W} y1={y(1)} y2={y(1)} className="liq" />
      <path d={pts.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')} />
      <rect x={x(10) - 3} y={y(pts[10]) - 3} width="6" height="6" transform={`rotate(45 ${x(10)} ${y(pts[10])})`} />
    </svg>
  );
}

function NetRow({ id }: { id: 'testnet' | 'mainnet' }) {
  const st = useNetworkStatus(id);
  const n = NETWORKS[id];
  return (
    <div className="tour-net">
      <span className={`status-dot ${st.state === 'online' ? 'is-monitoring' : st.state === 'offline' ? 'is-danger' : 'is-idle'}`} />
      <span>{n.label}</span>
      <span className="tour-mono">{st.state === 'online' ? `block #${fmtBlock(st.block)}` : st.state === 'offline' ? 'RPC unreachable' : ''}</span>
    </div>
  );
}

type Tag = 'live' | 'works' | 'pending';
type Tile = { href: string; title: string; text: string; preview: ReactNode; tag: string; tone: Tag };
const LIVE = 'Live on Arc Testnet';

const TILES: Tile[] = [
  {
    href: '/protect', title: 'Protect', tag: LIVE, tone: 'live',
    text: 'Pick a loan, a protection preset and the funds to reserve. One policy, signed once.',
    preview: (
      <ul className="tour-rows">
        {Object.values(PRESETS).map((p) => (
          <li key={p.key} className="tour-tier-row"><span className="tour-tier">{p.name}</span><span>trigger {toNum(p.trigger).toFixed(2)} → target {toNum(p.target).toFixed(2)}</span></li>
        ))}
      </ul>
    ),
  },
  {
    href: '/home', title: 'Home', tag: LIVE, tone: 'live',
    text: 'Every loan, its liquidation price and its protection on one screen.',
    preview: (
      <div className="tour-kpis is-empty">
        {['Collateral', 'Lowest HF', 'Policies'].map((l) => <div key={l}><span className="label">{l}</span><i className="tour-skel" /></div>)}
        <span className="tour-empty-note">Filled from your wallet and Hedgora contracts. No sample numbers.</span>
      </div>
    ),
  },
  {
    href: '/positions', title: 'Positions & markets', tag: LIVE, tone: 'live',
    text: 'Collateral, debt, health factor and oracle price for each position, with its liquidation threshold.',
    preview: (
      <ul className="tour-rows">
        {([['safe', 'Safe', 'well above trigger'], ['watch', 'Watch', 'approaching trigger'], ['risk', 'At trigger', 'keeper may repay'], ['critical', 'Critical', 'near HF 1.00']] as const).map(([t, l, d]) => (
          <li key={t} className="tour-tier-row"><span className={`tour-tier tier-${t}`}>{l}</span><span>{d}</span></li>
        ))}
      </ul>
    ),
  },
  {
    href: '/reserve', title: 'Reserve', tag: LIVE, tone: 'live',
    text: 'USDC and EURC split into free balance, which you can withdraw, and what each policy has allocated.',
    preview: (
      <div className="tour-kpis is-empty">
        {['Free', 'Allocated'].map((l) => <div key={l}><span className="label">{l}</span><i className="tour-skel" /></div>)}
        <span className="tour-empty-note">Filled from your wallet and Hedgora contracts. No sample numbers.</span>
      </div>
    ),
  },
  {
    href: '/simulator', title: 'Risk simulator', tag: 'Works now', tone: 'works',
    text: 'Shock the price and see the repayment before it happens.',
    preview: (
      <div className="tour-sim">
        <Spark pts={SIM.pts} />
        <div className="tour-sim-row"><span className="label">Hypothetical · −20%</span><span>HF <b>{fmtHf(SIM.shock.hf)}</b> → repay <b>{fmtAmt(SIM.shock.actualRepay)}</b> → <b className="t-success">{fmtHf(SIM.shock.postHF)}</b></span></div>
      </div>
    ),
  },
  {
    href: '/activity', title: 'Activity', tag: LIVE, tone: 'live',
    text: 'Deposits, policy changes and every repayment, read from on-chain events.',
    preview: (
      <ol className="tour-log">
        <li><span>policy</span>Policy created<em>tx on explorer</em></li>
        <li><span>deposit</span>Reserve deposit<em>tx on explorer</em></li>
        <li><span>exec</span>Protection executed<em>tx on explorer</em></li>
      </ol>
    ),
  },
  {
    href: '/assistant', title: 'AI assistant', tag: 'DeepSeek · server key', tone: 'works',
    text: 'Explains your on-chain risk and drafts policies. Read-only: it cannot sign.',
    preview: (
      <div className="tour-chat">
        <span className="tour-bubble">Explain my health factor</span>
        <span className="tour-bubble">Draft a protection policy</span>
        <span className="tour-chat-note"><ISpark size={14} />Answers come from a server-side model key, never from your wallet.</span>
      </div>
    ),
  },
  {
    href: '/settings', title: 'Mainnet & Testnet', tag: 'Live', tone: 'live',
    text: 'Pick a network; Hedgora reads your USDC and EURC there.',
    preview: <div className="tour-nets">{NETWORK_IDS.map((id) => <NetRow key={id} id={id} />)}</div>,
  },
];

export function AppTour() {
  return (
    <>
      <div className="tour-grid">
        {TILES.map((t) => (
          <Link prefetch={false} key={t.href} href={t.href} className="tour-tile">
            <div className="tour-head">
              <h3>{t.title}</h3>
              <span className={`tour-tag is-${t.tone}`}>{t.tag}</span>
            </div>
            <div className="tour-preview">{t.preview}</div>
            <p>{t.text}</p>
            <span className="tour-go">{t.href}<IArrowRight size={14} /></span>
          </Link>
        ))}
      </div>
      <div className="tour-foot">
        <p>Screens fill with real on-chain data once a wallet is connected on Arc Testnet. Without one they say what to connect, with no sample numbers.</p>
        <Link prefetch={false} href="/simulator" className="text-link">Open the simulator →</Link>
      </div>
    </>
  );
}

/* ---------- Security: who can do what ---------- */
const ACTORS: { icon: ReactNode; who: string; can: string; cannot: string }[] = [
  { icon: <IWallet size={22} />, who: 'You, the owner', can: 'Deposit, withdraw free balance, create, edit, pause and revoke policies.', cannot: 'Spend another owner’s reserve.' },
  { icon: <IBolt size={22} />, who: 'Any executor', can: 'Call executeProtection once the health factor is at or below the trigger, and earn the policy’s tip, if set. A policy can restrict this to allowlisted keepers.', cannot: 'Choose the amount, the recipient or any limit.' },
  { icon: <ILock size={22} />, who: 'The admin', can: 'Allowlist keepers. Enable or disable lending adapters and set the maximum oracle age, each 24 hours after announcing it on-chain. Pause new exposure (new policies, added funds). Each pause lasts at most 7 days. After a pause ends, the admin must wait 7 days before pausing again.', cannot: 'Reach any user reserve, change a policy’s limits, or stop execution, revokes and withdrawals.' },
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

/** Items shown on a closed card; the rest appear when the card is opened. */
const STAGE_PREVIEW = 3;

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
        <ul id={id} className="stage-list">{items.map((i, n) => <li key={i} className={n >= STAGE_PREVIEW ? 'is-extra' : undefined}>{i}</li>)}</ul>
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
