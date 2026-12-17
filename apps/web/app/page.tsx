import './site.css';
import './landing.css';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { ContractList } from '@/components/contract-list';
import { FAQ, FaqList } from '@/components/faq';
import { HeroSim } from '@/components/hero-sim';
import { IAlert, IArrowRight, ICheck, IClock, IExternal, IFlask, ILock, IShield, ISliders, ISpark, IVault, IWallet, IBolt } from '@/components/icons';
import { EXAMPLE, examplePath } from '@/components/landing-example';
import { CORE_CONTRACTS, PROOF_TX, REPO } from '@/components/landing-proof-data';
import { LandingSimulator } from '@/components/landing-sim';
import { RevealOnScroll } from '@/components/reveal';
import { SiteFooter, SiteNav } from '@/components/site';
import { TokenIcon } from '@/components/ui';
import { ECOSYSTEM, NETWORKS, STATUS_MAINNET, explorerTx } from '@/lib/chain';
import { PRESETS } from '@/lib/presets';
import { toNum } from '@/lib/risk';

/** What each integration can be used for in the app today. Not a statement of partnership. */
const STATE = { available: ['Available', 'badge-success'], testnet: ['Testnet', 'badge-info'], read: ['Read-only', ''], planned: ['Planned', 'badge-warning'] } as const;
const STRIP: [string, keyof typeof STATE][] = [['Arc Network', 'testnet'], ['Circle USDC', 'available'], ['Circle CCTP', 'testnet'], ['Pyth Pro', 'testnet'], ['Morpho', 'read'], ['Aave V4', 'read'], ['Safe', 'planned']];

function Head({ title, sub, id }: { title: string; sub?: string; id?: string }) {
  return <div className="sec-head" data-reveal=""><h2 id={id}>{title}</h2>{sub && <p>{sub}</p>}</div>;
}

const Tx = ({ hash, children }: { hash: string; children: ReactNode }) => (
  <a className="link nowrap" href={explorerTx(NETWORKS.testnet, hash)} target="_blank" rel="noreferrer">{children}&nbsp;↗</a>
);

/** Health factors as recorded on Arc Testnet (JUDGE.md, proof on contract v4): the same price path for both loans. */
function ProofChart() {
  const W = 560, H = 220, y = (v: number) => 16 + ((1.7 - v) / (1.7 - 0.85)) * (H - 32);
  const on: [number, number][] = [[20, 1.6], [150, 1.15], [215, 1.4154], [330, 1.1692], [400, 1.52], [540, 1.52]];
  const off: [number, number][] = [[20, 1.6], [150, 1.15], [215, 1.15], [330, 0.95]];
  const d = (p: [number, number][]) => p.map(([a, b], i) => `${i ? 'L' : 'M'}${a},${y(b).toFixed(1)}`).join('');
  return (
    <svg className="proof-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Recorded health factors. Protected loan: 1.60, 1.15, repaid to 1.42, 1.17, repaid to 1.52. Unprotected loan: 1.60, 1.15, 0.95, then liquidated.">
      <rect className="chart-zone" x="0" y={y(1)} width={W} height={H - y(1)} rx="6" />
      <line className="chart-rule is-liq" x1="0" x2={W} y1={y(1)} y2={y(1)} />
      <path className="chart-line is-ref" d={d(off)} /><path className="chart-line is-1" d={d(on)} />
      {[on[2], on[4]].map(([a, b]) => <circle key={a} className="chart-dot" cx={a} cy={y(b)} r="6.5" fill="var(--series-2)" />)}
      <g transform={`translate(330 ${y(0.95)})`} className="proof-x"><circle r="10" /><path d="m-4-4 8 8m0-8-8 8" /></g>
      <text x="400" y={y(1.52) - 14} textAnchor="middle" className="is-strong">1.52</text><text x="346" y={y(0.95) + 5} className="is-strong">0.95, liquidated</text>
    </svg>
  );
}

const STEPS: { title: string; text: string; art: ReactNode }[] = [
  { title: 'Connect your wallet', text: 'Hedgora reads your loans from the chain. Connecting signs nothing.',
    art: <div className="step-art"><span className="step-chip"><IWallet size={18} />Wallet</span><i className="step-line" /><span className="step-chip is-on"><TokenIcon symbol="cirBTC" size={20} /><TokenIcon symbol="USDC" size={20} />Your loan</span></div> },
  { title: 'Set your protection rules', text: 'Choose when to act, how much may be repaid, and the reserve to use. You sign once.',
    art: <div className="step-art is-sliders"><span>Act at<b>{toNum(PRESETS.balanced.trigger).toFixed(2)}</b></span><i style={{ '--w': '42%' } as React.CSSProperties} /><span>Repay up to<b>{toNum(PRESETS.balanced.target).toFixed(2)}</b></span><i style={{ '--w': '68%' } as React.CSSProperties} /></div> },
  { title: 'Let Hedgora monitor and repay', text: 'When the trigger is reached, part of your debt is repaid from your reserve, inside your limits.',
    art: <div className="step-art"><span className="step-chip"><TokenIcon symbol="USDC" size={20} />Reserve</span><i className="step-line is-moving" /><span className="step-chip is-ok"><ICheck size={18} />Debt repaid</span></div> },
];

const SECURITY: { icon: ReactNode; title: string; text: string }[] = [
  { icon: <IWallet size={20} />, title: 'You stay in control', text: 'Only you can create, change, pause or stop protection, and withdraw your free reserve.' },
  { icon: <ISliders size={20} />, title: 'Limits enforced by the contract', text: 'Amount per repayment, amount per day, waiting time and end date are checked at every repayment.' },
  { icon: <IVault size={20} />, title: 'A reserve with one use', text: 'Set-aside funds can repay your protected loan or return to you. The admin has no path to them.' },
  { icon: <IBolt size={20} />, title: 'The keeper only presses the button', text: 'Whoever sends a repayment cannot choose the amount, the recipient or any limit.' },
  { icon: <IClock size={20} />, title: 'No action on old prices', text: 'If the price is older than the allowed window, the contract refuses to act, so protection waits too.' },
  { icon: <ILock size={20} />, title: 'Stop at any time', text: 'Stopping protection returns the unused funds. It keeps working even while the admin has paused new protection.' },
];

export default function Landing() {
  const path = examplePath(EXAMPLE.price);
  const spark = (key: 'bare' | 'prot') => path.filter((_, i) => i % 4 === 0).map((p, i) => `${i ? 'L' : 'M'}${(i * 7).toFixed(0)},${(8 + (1.65 - p[key]) * 110).toFixed(1)}`).join('');
  return (
    <div className="site">
      <RevealOnScroll />
      <SiteNav />
      <main id="main">
        <section className="site-container hero" aria-labelledby="hero-title">
          <div className="hero-copy">
            <h1 id="hero-title">Protect your loans from liquidation.</h1>
            <p>Automatically repay part of your debt when your position becomes risky, using the limits you control.</p>
            <div className="hero-cta"><Link prefetch={false} href="/home" className="btn btn-primary btn-lg">Launch App<IArrowRight size={18} /></Link><Link prefetch={false} href="/simulator" className="btn btn-secondary btn-lg"><IFlask size={18} />Try Simulator</Link></div>
            <p className="small muted row gap-2"><span className="status-dot" aria-hidden />Live on Arc Testnet, unaudited</p>
          </div>
          <HeroSim />
        </section>

        <section className="site-container strip" aria-label="Integrations and their status">
          <ul>{STRIP.map(([name, st]) => { const e = ECOSYSTEM.find((x) => x.name === name)!; return <li key={name}><img src={e.logo} alt="" width={30} height={30} /><b>{name}</b><span className={`badge ${STATE[st][1]}`}>{STATE[st][0]}</span></li>; })}</ul>
        </section>

        <section className="site-container sec" id="problem">
          <Head title="When BTC falls, your debt stays the same" sub="If the collateral is no longer worth enough, the loan is liquidated and you lose part of it. We ran two equal loans through the same price fall on Arc Testnet." />
          <div className="problem" data-reveal="">
            <div className="card problem-chart"><ProofChart />
              <div className="chart-legend"><span><i style={{ '--c': 'var(--series-1)' } as React.CSSProperties} />Protected</span><span><i className="is-dash" style={{ '--c': 'var(--text-muted)' } as React.CSSProperties} />Unprotected</span><span><i style={{ '--c': 'var(--series-2)' } as React.CSSProperties} />Repayment</span><span><i style={{ '--c': 'var(--danger)' } as React.CSSProperties} />Liquidation 1.00</span></div>
            </div>
            <article className="card outcome is-bad"><span className="icon-tile is-danger" aria-hidden><IAlert size={20} /></span><h3>Without protection</h3><p className="value">0.95</p><p className="secondary">Nothing acted. The loan was liquidated and 6.00 USDC was repaid from its collateral.</p><Tx hash={PROOF_TX.unprotected}>Liquidation</Tx></article>
            <article className="card outcome is-good"><span className="icon-tile is-success" aria-hidden><IShield size={20} /></span><h3>With Hedgora</h3><p className="value t-success">1.52</p><p className="secondary">Two repayments of 2.25 USDC from the reserve. A liquidation attempt was refused.</p><span className="row-wrap gap-3"><Tx hash={PROOF_TX.protected1}>First</Tx><Tx hash={PROOF_TX.protected2}>Second</Tx></span></article>
          </div>
        </section>

        <section className="site-container sec" id="how">
          <Head title="How it works" />
          <ol className="steps" data-reveal="">{STEPS.map((s, i) => <li key={s.title} className="card"><span className="step-n" aria-hidden>0{i + 1}</span>{s.art}<h3>{s.title}</h3><p>{s.text}</p></li>)}</ol>
        </section>

        <section className="site-container sec" id="simulator">
          <Head title="See what a price fall does" sub="Move the BTC price. The numbers use the same formula as the app." />
          <div data-reveal=""><LandingSimulator /></div>
        </section>

        <section className="site-container sec" id="features">
          <Head title="Everything a protected loan needs" />
          <div className="bento" data-reveal="">
            <Link prefetch={false} href="/protect" className="card is-interactive bento-card is-wide">
              <div className="b-flow" aria-hidden><span className="b-node"><TokenIcon symbol="USDC" size={44} /></span><i /><span className="b-node is-mid"><IShield size={30} /></span><i /><span className="b-node"><TokenIcon symbol="cirBTC" size={44} /></span></div>
              <h3>Automatic repayment</h3><p>Part of the debt is repaid once the trigger is reached. You do not need to be online.</p></Link>
            <Link prefetch={false} href="/protect" className="card is-interactive bento-card">
              <div className="b-rules" aria-hidden>{Object.values(PRESETS).map((p) => <span key={p.key}><b>{p.name}</b><em>{toNum(p.trigger).toFixed(2)} → {toNum(p.target).toFixed(2)}</em></span>)}</div>
              <h3>Custom protection rules</h3><p>Start from a preset or set every limit yourself.</p></Link>
            <Link prefetch={false} href="/reserve" className="card is-interactive bento-card">
              <div className="b-coins" aria-hidden><TokenIcon symbol="USDC" size={92} /><TokenIcon symbol="EURC" size={70} /></div>
              <h3>Stablecoin reserve</h3><p>USDC repays USDC debt, EURC repays EURC debt. No swap.</p></Link>
            <Link prefetch={false} href="/simulator" className="card is-interactive bento-card">
              <svg className="b-spark" viewBox="0 0 290 106" aria-hidden><path className="chart-line is-ref" d={spark('bare')} /><path className="chart-line is-1" d={spark('prot')} /></svg>
              <h3>Risk simulation</h3><p>Try a price fall before you sign anything.</p></Link>
            <Link prefetch={false} href="/assistant" className="card is-interactive bento-card">
              <div className="b-chat" aria-hidden><span>What happens if BTC drops 20%?</span><span className="is-ai"><ISpark size={16} />Let me read your loan first.</span></div>
              <h3>AI assistant</h3><p>Explains your loan in plain words. It can never sign.</p></Link>
            <a href={`${REPO}/blob/main/bench/results/2026-12-10-v4/summary.md`} target="_blank" rel="noreferrer" className="card is-interactive bento-card is-wide">
              <div className="b-proof" aria-hidden><div><b>12 of 12</b><span>repayments by the hosted keeper</span></div><div><b>5 of 5</b><span>by a wallet with no role</span></div><div><b>2 s</b><span>median time to repay</span></div></div>
              <h3>On-chain verification <IExternal size={16} /></h3><p>Every repayment leaves a public record. These figures come from our Arc Testnet benchmark.</p></a>
          </div>
        </section>

        <section className="site-container sec" id="security">
          <Head title="What can and cannot happen to your money" />
          <div className="sec-grid" data-reveal="">
            <ul className="sec-list">{SECURITY.map((s) => <li key={s.title}><span className="icon-tile" aria-hidden>{s.icon}</span><div><h3>{s.title}</h3><p>{s.text}</p></div></li>)}</ul>
            <div className="stack">
              <div className="card sec-risk"><h3 className="row gap-2"><IAlert size={20} className="t-warning" />Know the risks</h3>
                <ul className="list-check"><li><strong>The contracts are unaudited.</strong> An independent audit is planned.</li><li>A price can fall faster than a repayment can land, and a reserve can run out.</li><li>An oracle can stop. Then no repayment is sent until prices are fresh again.</li><li>The admin is a single key today. It can pause new protection for up to 7 days; adapter and oracle changes wait 24 hours.</li></ul></div>
              <div className="card"><h3>Contracts on Arc Testnet</h3><ContractList rows={CORE_CONTRACTS} /><p className="tiny muted mt-3">Source-verified. {STATUS_MAINNET} <Link className="link" href="/docs#addresses">All addresses</Link></p></div>
            </div>
          </div>
        </section>

        <section className="site-container sec faq-sec" id="faq">
          <Head title="Questions" />
          <div data-reveal=""><FaqList items={FAQ.filter((f) => f.landing)} /></div>
        </section>

        <section className="site-container" aria-labelledby="cta-title">
          <div className="cta card is-featured" data-reveal=""><div><h2 id="cta-title">Protect a loan before the next fall</h2><p>Set your rules once. Your reserve does the rest, inside your limits.</p></div>
            <div className="hero-cta"><Link prefetch={false} href="/home" className="btn btn-primary btn-lg">Launch App<IArrowRight size={18} /></Link><Link href="/docs" className="btn btn-secondary btn-lg">Read the docs</Link></div></div>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
