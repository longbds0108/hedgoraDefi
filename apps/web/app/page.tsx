import Link from 'next/link';
import { ArchitectureDiagram } from '@/components/architecture';
import { HeroVisual, SiteNav } from '@/components/landing-parts';
import { RiskSimulator } from '@/components/simulator';
import { IntegrationBadge } from '@/components/ui';
import { IAlert, IArrowRight, IBolt, IClock, IEye, IGauge, ILayers, ILock, ILogo, IPlus, IShield, ISpark, IVault, IWallet } from '@/components/icons';
import { ECOSYSTEM, EXPLORER, FAUCET_URL } from '@/lib/chain';

const FAQ: [string, string][] = [
  ['Does ArcShield guarantee my position will not be liquidated?', 'No. ArcShield reduces debt from your reserve when your policy conditions are met, but prices can move faster than a keeper can act, oracles or keepers can fail, your reserve can run out, and transactions can fail or be delayed. Treat it as a risk-reduction tool, not insurance.'],
  ['Who controls my funds?', 'You do. The reserve is owner-scoped: it can only be spent to repay the position named in your policy, within the per-execution, daily, cooldown and expiry limits you sign. The keeper can only trigger that bounded logic. It cannot choose amounts or recipients, and no admin path can sweep user funds.'],
  ['What happens if my reserve is not enough?', 'The contract repays the smaller of what the target requires and what your limits allow. That is shown as Partial protection: your health factor improves but may not reach the target. If nothing is available, the execution is skipped and the position is flagged as Insufficient reserve.'],
  ['How do I turn protection off?', 'Pause stops automated execution once your pause transaction confirms. Revoke invalidates the policy and releases its allocation back to your free balance. Withdraw only touches free balance. A keeper transaction that lands before your revoke still executes, because order on-chain decides.'],
  ['Which markets are supported?', 'The testnet MVP uses a clearly labelled mock lending market. Aave V4 and Morpho are planned and will be enabled only after their ABIs, position models and markets are verified. Only USDC-denominated debt is protected in the MVP.'],
  ['What if the keeper, oracle or RPC goes down?', 'Protection pauses in practice: no keeper, no execution. The app shows monitoring status separately from policy status, so an active policy is never presented as being watched when it is not. Stale oracle data makes the contract refuse to execute.'],
];

export default function Landing() {
  return (
    <>
      <SiteNav />
      <main id="main">
        {/* Hero */}
        <section className="hero">
          <div className="landing-container hero-grid">
            <div>
              <span className="eyebrow">Autonomous on-chain risk management</span>
              <h1 className="hero-title">Protect your positions. <span className="dim">Before liquidation strikes.</span></h1>
              <p className="hero-copy">
                Park USDC in a reserve you control and set your own protection policy. When your health factor crosses your trigger,
                ArcShield repays part of your debt automatically, within the limits you signed, and leaves an on-chain receipt for every action.
              </p>
              <div className="hero-ctas">
                <Link href="/dashboard" className="btn btn-primary running-light-border">Launch App <IArrowRight size={16} /></Link>
                <a href="#how" className="btn btn-secondary">How it works</a>
              </div>
              <p className="hero-note"><IAlert size={14} /> Testnet design. Not audited. Protection reduces risk but cannot guarantee you avoid liquidation.</p>
            </div>
            <HeroVisual />
          </div>
        </section>

        {/* Ecosystem */}
        <section className="eco-strip" aria-label="Ecosystem integration status">
          <div className="landing-container inner">
            <div className="eco-label"><span className="eyebrow" style={{ color: 'var(--muted)' }}>Integration status</span></div>
            {ECOSYSTEM.map((e) => (
              <div className="eco-item" key={e.name}>
                <div className="between"><span className="name">{e.name}</span><IntegrationBadge status={e.status} /></div>
                <span className="tiny muted">{e.role} · {e.note}</span>
              </div>
            ))}
          </div>
        </section>

        {/* Problem */}
        <section className="section" id="product">
          <div className="landing-container">
            <div className="section-head">
              <span className="eyebrow">The problem</span>
              <h2 className="section-title">A falling price does not wait for you to wake up.</h2>
              <p className="section-lead">Borrowers with volatile collateral carry an exposure that grows silently. The response is usually manual, and it often comes too late.</p>
            </div>
            <div className="problem-grid">
              <article>
                <span className="eyebrow" style={{ color: 'var(--muted)' }}>01 · Collateral volatility</span>
                <div className="big">−25%</div>
                <p className="secondary">In the example below, a 25% BTC drop takes a position from HF 1.60 to 1.20 with no change to the debt.</p>
                <ThresholdBar />
              </article>
              <article>
                <span className="eyebrow" style={{ color: 'var(--muted)' }}>02 · Liquidation exposure</span>
                <div className="big">HF&nbsp;&lt;&nbsp;1.00</div>
                <p className="secondary">Below 1.00 anyone can liquidate part of the position, usually at a penalty. Getting close to that line is already a risk.</p>
                <MiniCurve />
              </article>
              <article>
                <span className="eyebrow" style={{ color: 'var(--muted)' }}>03 · Manual response</span>
                <div className="big">24 / 7</div>
                <p className="secondary">Markets never close. Monitoring alerts, finding funds and signing a repayment by hand is slow and easy to miss.</p>
                <ol className="timeline" style={{ marginTop: 4 }}>
                  <li data-tone="warning"><span className="t-title">Price drops overnight</span><span className="t-meta">HF crosses 1.30</span></li>
                  <li data-tone="warning"><span className="t-title">Alert unread</span><span className="t-meta">no action taken</span></li>
                  <li><span className="t-title">Liquidation threshold reached</span><span className="t-meta">penalty applied</span></li>
                </ol>
              </article>
            </div>
          </div>
        </section>

        {/* How it works */}
        <section className="section" id="how">
          <div className="landing-container">
            <div className="section-head">
              <span className="eyebrow">How it works</span>
              <h2 className="section-title">Four steps. One signed policy.</h2>
              <p className="section-lead">You decide the thresholds and the budget. The contract enforces them. The keeper only pulls the trigger.</p>
            </div>
            <div className="steps">
              <div className="step">
                <span className="n">01 · CONNECT</span><h3>Connect</h3>
                <p>Connect a wallet on Arc. ArcShield finds your compatible lending positions.</p>
                <div className="preview">
                  <div className="row"><IWallet size={16} /><span className="mono">0x1234…abcd</span></div>
                  <span className="badge badge-info" style={{ width: 'fit-content' }}>Arc Testnet · 5042002</span>
                  <div className="tiny muted">Wrong network? We ask before switching.</div>
                </div>
              </div>
              <div className="step">
                <span className="n">02 · CONFIGURE</span><h3>Configure</h3>
                <p>Pick a trigger and a target health factor, plus per-execution, daily and expiry limits.</p>
                <div className="preview">
                  <div className="between"><span className="muted">Trigger HF</span><span className="mono t-warning">1.30</span></div>
                  <div className="between"><span className="muted">Target HF</span><span className="mono t-success">1.60</span></div>
                  <div className="between"><span className="muted">Max / execution</span><span className="mono">1,000 USDC</span></div>
                </div>
              </div>
              <div className="step">
                <span className="n">03 · FUND</span><h3>Fund</h3>
                <p>Deposit USDC into your own reserve ledger and allocate part of it to the policy.</p>
                <div className="preview">
                  <div className="meter" style={{ height: 8 }}><span style={{ width: '60%', background: 'var(--primary)' }} /><span style={{ width: '40%', background: 'var(--border-strong)' }} /></div>
                  <div className="between tiny"><span className="t-primary">Allocated 1,500</span><span className="muted">Free 1,000</span></div>
                  <div className="tiny muted">Exact approvals only, never unlimited.</div>
                </div>
              </div>
              <div className="step">
                <span className="n">04 · PROTECT</span><h3>Protect</h3>
                <p>When HF ≤ trigger, the contract re-checks everything, repays, and emits a receipt.</p>
                <div className="preview">
                  <div className="row"><span className="status-dot" /><span>Protection executed</span></div>
                  <div className="mono tiny secondary">HF 1.20 → 1.60 · −1,000 USDC debt</div>
                  <span className="badge badge-demo" style={{ width: 'fit-content' }}>Example</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Simulator */}
        <section className="section" id="simulator">
          <div className="landing-container">
            <div className="section-head">
              <span className="eyebrow">Try it</span>
              <h2 className="section-title">Stress-test a policy before you sign it.</h2>
              <p className="section-lead">Same deterministic maths the policy preview uses, in fixed-point integers. Every number here is an estimate. Nothing is sent on-chain.</p>
            </div>
            <RiskSimulator variant="landing" />
          </div>
        </section>

        {/* Features */}
        <section className="section">
          <div className="landing-container">
            <div className="section-head">
              <span className="eyebrow">Capabilities</span>
              <h2 className="section-title">Built around three things: Health Factor, Policy, Proof.</h2>
            </div>
            <div className="bento">
              <article className="span-4">
                <div className="row"><IBolt className="t-primary" /><h3>Auto repay</h3></div>
                <p>Repays exactly enough to reach your target HF, capped by allocation, per-execution and daily limits, all in one atomic transaction that reverts entirely if any post-condition fails.</p>
                <div className="mini-ui mono small stack-sm">
                  <div className="between"><span className="muted">desired</span><span>max(0, debt − adjCollateral / targetHF)</span></div>
                  <div className="between"><span className="muted">actual</span><span>min(desired, debt, allocation, perExec, dailyLeft)</span></div>
                </div>
              </article>
              <article className="span-2">
                <div className="row"><IGauge className="t-primary" /><h3>Health monitoring</h3></div>
                <p>Policy state and keeper heartbeat are shown separately. Active never pretends to mean watched.</p>
                <div className="mini-ui stack-sm small">
                  <div className="between"><span className="row"><span className="status-dot is-monitoring" />Policy #1</span><span className="badge badge-success">Active</span></div>
                  <div className="between"><span className="row"><span className="status-dot is-idle" />Keeper</span><span className="badge">Offline</span></div>
                </div>
              </article>
              <article className="span-2">
                <div className="row"><IVault className="t-primary" /><h3>Smart reserve</h3></div>
                <p>Free and allocated balances per owner. No double allocation, no cross-user spending, no yield promises.</p>
              </article>
              <article className="span-2">
                <div className="row"><ILayers className="t-primary" /><h3>Policy builder</h3></div>
                <p>A five-step wizard with a live preview. Every edit bumps the version so stale keeper requests are rejected.</p>
              </article>
              <article className="span-2">
                <div className="row"><ISpark className="t-primary" /><h3>Risk simulator</h3></div>
                <p>Price shocks from −5% to −30%, partial protection, cooldowns and liquidation races before you commit.</p>
              </article>
              <article className="span-6">
                <div className="between" style={{ flexWrap: 'wrap' }}>
                  <div className="row"><IEye className="t-primary" /><h3>Proof of protection</h3></div>
                  <span className="badge">Confirmed · Failed · Skipped · Simulated, always labelled</span>
                </div>
                <p>Every execution links to its real transaction: debt and HF before and after, token spent, oracle reference and limits used. Off-chain skips never carry a fake hash.</p>
              </article>
            </div>
          </div>
        </section>

        {/* Security */}
        <section className="section" id="security">
          <div className="landing-container">
            <div className="section-head">
              <span className="eyebrow">Security model</span>
              <h2 className="section-title">The keeper can pull the trigger. It cannot aim.</h2>
              <p className="section-lead">These are design commitments for the contracts. They are not yet audited or deployed, and we do not claim otherwise.</p>
            </div>
            <div className="sec-list">
              {[
                [ILock, 'User-signed limits', 'Per-execution cap, daily window (UTC), cooldown and expiry live on-chain, and they are re-checked inside the execution itself.'],
                [IShield, 'Adapter allowlist', 'Only reviewed adapters, exact approvals, repayment verified by debt reduction. A suspect adapter can be disabled.'],
                [IClock, 'Oracle freshness', 'Max age, positive price, correct decimals, consistent with the lending protocol, or the call reverts.'],
                [IPlus, 'Revoke any time', 'Pause, edit (version++) or revoke. Old keeper requests become invalid immediately on confirmation.'],
                [ISpark, 'AI isolation', 'The assistant reads and drafts. It holds no keys, cannot sign and cannot change recipients or limits.'],
                [IAlert, 'No admin sweep', 'No path lets an admin move user reserves. Any upgrade authority will be public, time-locked and multisig.'],
              ].map(([Icon, t, d]) => {
                const I = Icon as typeof ILock;
                return <div key={t as string}><h3><I size={18} className="t-primary" />{t as string}</h3><p>{d as string}</p></div>;
              })}
            </div>
          </div>
        </section>

        {/* Architecture */}
        <section className="section" id="architecture">
          <div className="landing-container">
            <div className="section-head">
              <span className="eyebrow">Architecture</span>
              <h2 className="section-title">Off-chain triggers. On-chain truth.</h2>
              <p className="section-lead">Select a component to see its responsibility and its trust boundary.</p>
            </div>
            <ArchitectureDiagram />
          </div>
        </section>

        {/* FAQ */}
        <section className="section" id="faq">
          <div className="landing-container">
            <div className="section-head"><span className="eyebrow">FAQ</span><h2 className="section-title">Straight answers.</h2></div>
            <div className="faq">
              {FAQ.map(([q, a], i) => (
                <details key={q} open={i === 0}>
                  <summary>{q}<span className="plus" aria-hidden><IPlus /></span></summary>
                  <p>{a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* CTA */}
        <section className="section">
          <div className="landing-container">
            <div className="cta-panel">
              <div className="stack">
                <span className="eyebrow">Arc Testnet</span>
                <h2 className="section-title">Set your thresholds. Let the contract hold the line.</h2>
                <p className="secondary">Explore the app with clearly labelled demo data, or connect a wallet on Arc Testnet.</p>
              </div>
              <div className="row-wrap" style={{ position: 'relative', zIndex: 1 }}>
                <Link href="/dashboard" className="btn btn-primary">Launch App <IArrowRight size={16} /></Link>
                <a href={FAUCET_URL} target="_blank" rel="noreferrer" className="btn btn-secondary">Get testnet USDC</a>
              </div>
            </div>
          </div>
        </section>

        {/* Risk disclosure */}
        <section className="landing-container" id="risk" style={{ paddingBottom: 56 }}>
          <div className="notice notice-warning">
            <IAlert size={16} className="notice-icon" style={{ color: 'var(--warning)' }} />
            <div className="stack-sm">
              <strong>Risk disclosure</strong>
              <span>ArcShield is a proposed design running against Arc Testnet. Its contracts are not audited and not deployed to mainnet. Automated protection can fail because of fast price moves, oracle or keeper outages, insufficient reserve, network congestion or transaction failure, and liquidation may still occur. Lending integrations other than the labelled mock market are planned and unverified. Every simulation figure on this site is an estimate. Nothing here is financial advice.</span>
            </div>
          </div>
        </section>
      </main>

      <footer className="site-footer">
        <div className="landing-container footer-grid">
          <div className="stack">
            <span className="brand-mark"><ILogo /> ArcShield</span>
            <p style={{ maxWidth: 320 }}>Your collateral falls. Your debt adjusts. Automatically.</p>
          </div>
          <div><h4>Product</h4><ul><li><a href="#how">How it works</a></li><li><a href="#security">Security</a></li><li><a href="#architecture">Architecture</a></li><li><a href="#risk">Risk disclosure</a></li></ul></div>
          <div><h4>App</h4><ul><li><Link href="/dashboard">Dashboard</Link></li><li><Link href="/protection">Protection</Link></li><li><Link href="/simulator">Simulator</Link></li><li><Link href="/activity">Activity</Link></li></ul></div>
          <div><h4>Network</h4><ul><li><a href="https://docs.arc.io" target="_blank" rel="noreferrer">Arc docs ↗</a></li><li><a href={EXPLORER} target="_blank" rel="noreferrer">Arc Testnet explorer ↗</a></li><li><a href={FAUCET_URL} target="_blank" rel="noreferrer">Circle faucet ↗</a></li></ul></div>
        </div>
        <div className="landing-container" style={{ marginTop: 40 }}><span className="tiny">No token. No partnerships implied. Logos and names belong to their owners.</span></div>
      </footer>
    </>
  );
}

function ThresholdBar() {
  return (
    <svg viewBox="0 0 300 54" className="chart-svg" role="img" aria-label="Health factor scale: liquidation below 1.00, trigger at 1.30, example position moved from 1.60 to 1.20">
      <rect x="0" y="20" width="60" height="8" rx="2" fill="var(--danger)" opacity=".75" />
      <rect x="60" y="20" width="60" height="8" fill="var(--warning)" opacity=".75" />
      <rect x="120" y="20" width="180" height="8" rx="2" fill="var(--success)" opacity=".55" />
      <text x="58" y="44" textAnchor="middle">1.00</text><text x="120" y="44" textAnchor="middle">1.30</text>
      <path d="M180 12 L180 20" stroke="var(--muted)" /><text x="180" y="10" textAnchor="middle">1.60</text>
      <path d="M100 12 L100 20" stroke="var(--warning)" strokeWidth="2" /><text x="100" y="10" textAnchor="middle" style={{ fill: 'var(--warning)' }}>1.20</text>
    </svg>
  );
}
function MiniCurve() {
  return (
    <svg viewBox="0 0 300 70" className="chart-svg" role="img" aria-label="Health factor declining towards the liquidation line">
      <rect x="0" y="52" width="300" height="18" fill="var(--danger-soft)" />
      <line x1="0" x2="300" y1="52" y2="52" stroke="var(--danger)" strokeDasharray="4 4" />
      <path d="M0 10 C60 12 90 18 130 26 S220 44 300 50" fill="none" stroke="var(--primary)" strokeWidth="2" />
      <text x="4" y="66" style={{ fill: 'var(--danger)' }}>HF 1.00</text>
    </svg>
  );
}
