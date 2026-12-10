'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { NETWORKS, NETWORK_IDS } from '@/lib/chain';
import { fmtBlock, useNetworkStatus } from '@/lib/network';
import { compute, fmtAmt, fmtHf, hfAtPrice, toNum, w } from '@/lib/risk';
import { IArrowRight, IBolt, ILock, IShield, ISpark, IWallet } from './icons';

/* ---------- Simulator preview: the simulator's own hypothetical scenario (0.1 cirBTC at $80,000, 4,000 USDC debt, LT 80%) ---------- */
const SIM = (() => {
  const quantity = w('0.1'), price = w('80000'), debt = w('4000'), lt = w('0.8');
  const pts = Array.from({ length: 21 }, (_, i) => toNum(hfAtPrice({ quantity, lt, debt }, (price * BigInt(100 - i * 2)) / 100n) ?? 0n));
  const shock = compute({ quantity, price: (price * 80n) / 100n, debt, lt, trigger: w('1.3'), target: w('1.6'),
    allocation: w('1500'), maxPerExecution: w('1000'), remainingDaily: w('1500') });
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
          <Link key={t.href} href={t.href} className="tour-tile">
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
        <Link href="/simulator" className="text-link">Open the simulator →</Link>
      </div>
    </>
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

/* ---------- Build status ---------- */
const STATUS_COLS: { state: 'built' | 'next' | 'planned'; title: string; items: string[] }[] = [
  { state: 'built', title: 'Built', items: ['Contracts on Arc Testnet, v4 (unaudited, source-verified): 2.00 minimum repayment, version bump on decrease, 7-day gap between pauses', 'Permissionless execution with an optional capped tip (≤ 0.5 %)', 'Test markets with Circle testnet cirBTC collateral; mcirBTC fallback', 'CCTP V2 top-up page: five source testnets, one transfer recorded', 'Testnet keeper on a dedicated wallet, following new blocks, at most one round every 2 s', 'Proof on Arc Testnet v4: protected loan kept at HF 1.52, unprotected one liquidated at 0.95', 'Price-drop benchmark on Arc Testnet v4: keeper 12 of 12 (p50 2 s, p95 3 s), permissionless 5 of 5 (p50 1 s)', 'Testnet feeds on the live BTC price from Coinbase, updated 24/7 by a separate service signed by the feed-owner wallet (not the keeper)'] },
  { state: 'next', title: 'Next', items: ['Keeper alert webhook: built and tested, not configured on the testnet keeper yet', 'A live price feed on Arc Testnet: none is live and keyless yet (the mock feed follows Coinbase); Stork adapter built, needs an API key', 'Morpho Blue and Aave V4 adapters: built, fork-tested, not deployed', 'Independent audit before any mainnet deploy'] },
  { state: 'planned', title: 'Planned · unverified', items: ['Circle Borrow (cirBTC) as a real market', 'Permit2 approvals', 'Gateway deposits'] },
];

export function BuildStatus() {
  return (
    <div className="status-grid">
      {STATUS_COLS.map((c) => (
        <div key={c.state} className={`status-col is-${c.state}`}>
          <h3 data-count={String(c.items.length).padStart(2, '0')}><span className="status-mark" aria-hidden />{c.title}</h3>
          <ul>{c.items.map((i) => <li key={i}>{i}</li>)}</ul>
        </div>
      ))}
    </div>
  );
}
