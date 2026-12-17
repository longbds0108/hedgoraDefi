'use client';

/**
 * The opening card of each page: what the page is for and its own artwork. Wallet pages show it, with what will be
 * on them, until a wallet is connected.
 * Nothing here is wallet data. Figures are the app's own presets; markets and chains come from the configuration.
 */
import Link from 'next/link';
import type { ReactNode } from 'react';
import { useApp } from '@/lib/app-state';
import { PRESETS, PRESET_NOTE } from '@/lib/presets';
import { SOURCES } from '@/lib/cctp';
import { fmtHf } from '@/lib/risk';
import { ActivityArt, BridgeArt, GaugeArt, RescueArt, VaultArt } from './art';
import { IArrowRight, IBook, IBridge, IDebt, IExternal, IFlask, IMarkets, IShield, ISliders, IVault, IWallet } from './icons';
import { Pair, Stepper, TokenIcon } from './ui';

/** Opens a tool page (Markets, Simulator, Assistant, Settings) in the same style; it stays after a wallet is connected, so it is shorter. */
export function PageHero({ title, body, art, id, children }: { id: string; title: ReactNode; body: ReactNode; art: ReactNode; children?: ReactNode }) {
  return (
    <section className="card is-featured intro is-compact" aria-labelledby={id}>
      <div className="stack-sm intro-text">
        <h2 id={id} className="intro-title">{title}</h2>
        <p className="secondary measure">{body}</p>
        {children}
      </div>
      <div className="intro-art">{art}</div>
    </section>
  );
}

function Intro({ title, body, art, aside, id, needsProvider = false }: { needsProvider?: boolean; id: string; title: ReactNode; body: ReactNode; art: ReactNode; aside?: ReactNode }) {
  const { connect, connecting, hasProvider } = useApp();
  return (
    <section className="card is-featured intro" aria-labelledby={id}>
      <div className="stack intro-text">
        <h2 id={id} className="intro-title">{title}</h2>
        <p className="secondary fs-lg measure">{body}</p>
        <div className="row-wrap">
          <button className="btn btn-primary btn-lg" onClick={connect} disabled={connecting || (needsProvider && !hasProvider)} aria-busy={connecting}><IWallet size={18} />{connecting ? 'Connecting…' : 'Connect wallet'}</button>
          {aside}
        </div>
        {!hasProvider && <p className="tiny muted">No browser wallet was detected.</p>}
      </div>
      <div className="intro-art">{art}</div>
    </section>
  );
}

const WIZARD = [
  { label: 'Choose a loan', sub: 'Your open loans, read from the chain.' },
  { label: 'Set the protection', sub: 'Pick a preset or your own levels.' },
  { label: 'Set money aside', sub: 'USDC or EURC, for this loan only.' },
  { label: 'Review and sign', sub: 'Every limit is shown before you sign.' },
];

export function ProtectIntro() {
  return (
    <>
      <Intro id="protect-intro" title="Decide when Hedgora repays for you" art={<RescueArt />}
        body="You choose how early a repayment starts and how much it may use. The contract cannot go past those limits."
        aside={<Link className="btn btn-secondary btn-lg" href="/simulator"><IFlask size={18} />Try a price fall</Link>} />
      <section className="card" aria-label="How protecting a loan works"><Stepper label="Protect a loan" current={-1} steps={WIZARD} /></section>
      <section aria-labelledby="protect-presets">
        <div className="between mb-4"><h2 id="protect-presets" className="section-title">Three ways to start</h2><span className="tiny muted">{PRESET_NOTE}</span></div>
        <div className="grid-3">
          {Object.values(PRESETS).map((p) => (
            <article key={p.key} className="card intro-preset">
              <h3 className="card-title">{p.name}</h3>
              <p className="small secondary">{p.line}</p>
              <dl>
                <div><dt>Acts at health factor</dt><dd>{fmtHf(p.trigger)}</dd></div>
                <div><dt>Repays up to</dt><dd>{fmtHf(p.target)}</dd></div>
              </dl>
            </article>
          ))}
        </div>
      </section>
    </>
  );
}

export function PositionsIntro() {
  const { net } = useApp();
  return (
    <>
      <Intro id="positions-intro" title="See how close each loan is to liquidation" art={<GaugeArt />}
        body="Collateral, debt, health factor and liquidation price for every loan, with the ones that need attention first."
        aside={<Link className="btn btn-secondary btn-lg" href="/markets"><IMarkets size={18} />Browse markets</Link>} />
      <div className="grid-main">
        <section className="card" aria-labelledby="intro-markets">
          <div className="card-header"><div><h2 id="intro-markets" className="card-title">Markets shown here</h2><div className="card-sub">On {net.label}{net.readOnly ? ', read-only' : ''}</div></div></div>
          <ul className="list-plain idle-list intro-markets">
            {net.markets.map((m) => (
              <li key={m.key}>
                <Pair c={{ symbol: m.collateral.symbol, color: 'var(--accent)' }} d={{ symbol: m.debt, color: 'var(--accent)' }} sub={m.label} />
                <span className="badge">{m.debt} debt</span>
              </li>
            ))}
            {net.markets.length === 0 && <li className="muted small">No market is configured on {net.label}.</li>}
          </ul>
        </section>
        <section className="card" aria-labelledby="intro-hf">
          <h2 id="intro-hf" className="card-title mb-4">Reading the health factor</h2>
          <ul className="list-plain hf-key">
            <li className="t-hf-safe"><i aria-hidden /><b>Safe</b><span>Room for a price fall.</span></li>
            <li className="t-hf-watch"><i aria-hidden /><b>Near the trigger</b><span>Close to the level you set.</span></li>
            <li className="t-hf-trigger"><i aria-hidden /><b>Trigger reached</b><span>A repayment can be sent.</span></li>
            <li className="t-hf-critical"><i aria-hidden /><b>Below 1.00</b><span>The loan can be liquidated.</span></li>
          </ul>
        </section>
      </div>
    </>
  );
}

export function ReserveIntro() {
  const { net } = useApp();
  return (
    <>
      <Intro id="reserve-intro" title="Money that waits, and stays yours" art={<VaultArt />}
        body="Deposit stablecoins once. They repay your own protected loans when a price falls; what is free can be withdrawn at any time."
        aside={net.realFunds || net.readOnly ? null : <Link className="btn btn-secondary btn-lg" href="/topup"><IBridge size={18} />Bring USDC to Arc</Link>} />
      <div className="grid-2">
        {(['USDC', 'EURC'] as const).map((t) => (
          <article key={t} className="card intro-asset">
            <TokenIcon symbol={t} size={44} />
            <div><h2 className="card-title">{t}</h2><p className="small secondary">Repays {t} debt only. No currency swap.</p></div>
          </article>
        ))}
      </div>
      <section className="card" aria-labelledby="reserve-flow">
        <h2 id="reserve-flow" className="card-title mb-4">Where the money can go</h2>
        <ol className="list-plain flow-row">
          <li><span className="icon-tile" aria-hidden><IWallet size={20} /></span><b>Your wallet</b><span>Deposit and withdraw.</span></li>
          <li className="flow-arrow" aria-hidden><IArrowRight size={20} /></li>
          <li><span className="icon-tile is-success" aria-hidden><IVault size={20} /></span><b>Your reserve</b><span>Free, or set aside for one loan.</span></li>
          <li className="flow-arrow" aria-hidden><IArrowRight size={20} /></li>
          <li><span className="icon-tile is-warning" aria-hidden><IDebt size={20} /></span><b>Your own debt</b><span>Nobody else&apos;s.</span></li>
        </ol>
      </section>
    </>
  );
}

const EVENTS = [
  { icon: <IShield size={20} />, tone: 'is-success', title: 'Automatic repayments', text: 'How much was repaid, and the health factor before and after.' },
  { icon: <ISliders size={20} />, tone: '', title: 'Protection', text: 'Created, changed, paused or stopped.' },
  { icon: <IVault size={20} />, tone: '', title: 'Reserve', text: 'Deposits, withdrawals and funds set aside.' },
  { icon: <IDebt size={20} />, tone: 'is-neutral', title: 'Loan', text: 'Collateral, borrowing and your own repayments.' },
];

export function ActivityIntro() {
  return (
    <>
      <Intro id="activity-intro" title="Every step, with its transaction" art={<ActivityArt />}
        body="A dated history of your loans, protection and reserve. Each entry opens its details and links to the explorer."
        aside={<Link className="btn btn-secondary btn-lg" href="/docs"><IBook size={18} />How it works</Link>} />
      <section className="card" aria-labelledby="activity-kinds">
        <h2 id="activity-kinds" className="card-title mb-2">What is recorded</h2>
        <ul className="list-plain event-key">
          {EVENTS.map((e) => <li key={e.title}><span className={`icon-tile ${e.tone}`} aria-hidden>{e.icon}</span><span><b>{e.title}</b><span>{e.text}</span></span></li>)}
        </ul>
      </section>
    </>
  );
}

const BRIDGE = [
  { label: 'Burn on the source chain', sub: 'You sign there.' },
  { label: 'Circle attests', sub: 'Nothing to sign.' },
  { label: 'Mint on Arc', sub: 'USDC arrives in your wallet.' },
  { label: 'Add to your reserve', sub: 'Optional, a separate signature.' },
];

export function TopUpIntro() {
  const { net } = useApp();
  return (
    <div className="stack">
      <Intro id="topup-intro" needsProvider title="Bring USDC to Arc from another chain" art={<BridgeArt />}
        body="Circle burns your USDC on one chain and mints it on Arc, to the same address. It reaches your reserve only if you add it."
        aside={<a className="btn btn-secondary btn-lg" href={net.funding.url} target="_blank" rel="noreferrer">Get testnet USDC<IExternal size={17} /></a>} />
      <section className="card" aria-label="How a top-up works"><Stepper label="Top up" current={-1} steps={BRIDGE} /></section>
      <section className="card" aria-labelledby="topup-sources">
        <h2 id="topup-sources" className="card-title mb-4">From any of these chains</h2>
        <ul className="list-plain chain-list">{Object.values(SOURCES).map((s) => <li key={s.id}><span className="chain-dot" aria-hidden>{s.name.slice(0, 1)}</span>{s.name}</li>)}</ul>
      </section>
    </div>
  );
}
