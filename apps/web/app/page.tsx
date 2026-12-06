import Link from 'next/link';
import { ProtectionFlow } from '@/components/protection-flow';
import { AnnotationList, HeroArt, HeroStrip, SiteFooter, SiteNav } from '@/components/landing-parts';
import { PolicyLab, ReserveFlow, RiskStudy } from '@/components/landing-sections';
import { LuminousCore } from '@/components/luminous-core';
import { TokenIcon } from '@/components/ui';
import { AppTour, BuildStatus, SecurityActors } from '@/components/landing-app';

function Index({ n, label, title, lead }: { n: string; label: string; title: React.ReactNode; lead?: React.ReactNode }) {
  return (
    <div className="ed-index">
      <span className="technical-label">{n} / {label}</span>
      <div>
        <h2 className="ed-title">{title}</h2>
        {lead && <p className="ed-lead">{lead}</p>}
      </div>
    </div>
  );
}

export default function Landing() {
  return (
    <div className="landing-root landing-home" data-theme="dark">
      <SiteNav />
      <main id="main">
        {/* ---------- HERO ---------- */}
        <section className="hero" aria-labelledby="hero-title">
          <div className="technical-canvas">
            <div className="hero-stage">
              <div className="hero-copy-col">
                <div>
                  <span className="technical-label">Arc Testnet · unaudited · not on Mainnet</span>
                  <h1 id="hero-title" className="editorial-heading" style={{ marginTop: 28 }}>
                    Intelligent Protection.<br /><span className="dim">Resilient Capital.</span>
                  </h1>
                  <p className="hero-sub">Loan protection on Arc. A USDC or EURC reserve repays part of a loan when its health factor reaches a trigger you set, within limits the contract enforces.</p>
                  <div className="hero-actions">
                    <Link href="/dashboard" className="luminous-button">Launch app</Link>
                    <a href="#system" className="text-link">How it works ↓</a>
                  </div>
                </div>
              </div>
              <HeroArt />
            </div>
            <AnnotationList />
            <HeroStrip />
          </div>
        </section>

        {/* ---------- 01 THE RISK ---------- */}
        <section className="ed-section" id="product">
          <div className="landing-container">
            <Index n="01" label="The risk" title="Prices fall. Debt doesn’t." />
            <RiskStudy />
          </div>
        </section>

        {/* ---------- 02 THE SYSTEM ---------- */}
        <section className="ed-section technical-canvas" id="system">
          <div className="landing-container">
            <Index n="02" label="How it works" title="Monitor. Trigger. Repay." />
            <ProtectionFlow />
            <dl className="arc-facts" aria-label="Why Arc">
              <div><dt>~0.5 s</dt><dd>Block time, measured on Arc Testnet: 400 blocks in 202 s (2026-12-06). The testnet keeper runs at most one round every 2 s; see the status section.</dd></div>
              <div><dt>&lt; 1 s</dt><dd>Finality, per docs.arc.io. The repayment is final once its block commits.</dd></div>
              <div><dt>USDC</dt><dd>Native gas. Fees are paid in dollars, not a volatile token.</dd></div>
            </dl>
            <p className="tiny muted" style={{ marginTop: 14 }}>Network figures from <a className="link" href="https://docs.arc.io" target="_blank" rel="noreferrer">docs.arc.io</a>, block time measured on chain. Hedgora’s testnet keeper is a script run by the operator on Railway; anyone else can execute a policy too, so the keeper is not a single point of failure.</p>
            <Link href="/docs#architecture" className="text-link" style={{ marginTop: 40, display: 'inline-block' }}>Full architecture →</Link>
          </div>
        </section>

        {/* ---------- 03 THE POLICY ---------- */}
        <section className="ed-section" id="policy">
          <div className="landing-container">
            <Index n="03" label="The policy" title="Five numbers. One policy." />
            <PolicyLab />
          </div>
        </section>

        {/* ---------- 04 THE RESERVE ---------- */}
        <section className="ed-section" id="reserve">
          <div className="landing-container">
            <Index n="04" label="The reserve" title="Your stablecoins. One direction." />
            <div className="reserve-flow">
              <ReserveFlow />
              <div className="stack-lg">
              <div className="coin coin-lg">
                <span className="coin-halo" aria-hidden />
                <span className="coin-stack"><TokenIcon symbol="USDC" size={88} /><TokenIcon symbol="EURC" size={56} /></span>
                <span className="coin-meta"><span className="label">Reserve assets</span><b>USDC · EURC</b><span className="small muted">Circle stablecoins native to Arc · each repays debt in its own currency</span></span>
              </div>
              <dl className="kv">
                <div><dt>Free</dt><dd>withdraw any time</dd></div>
                <div><dt>Allocated</dt><dd>repays one policy</dd></div>
                <div><dt>Approvals</dt><dd>exact only</dd></div>
              </dl>
              </div>
            </div>
          </div>
        </section>

        {/* ---------- 05 THE APP ---------- */}
        <section className="ed-section technical-canvas" id="app">
          <div className="landing-container">
            <Index n="05" label="The app" title="Ten screens. One loan, fully watched." />
            <AppTour />
          </div>
        </section>

        {/* ---------- 06 THE EVIDENCE ---------- */}
        <section className="ed-section" id="evidence">
          <div className="landing-container">
            <Index n="06" label="The evidence" title="Every execution leaves a receipt." lead="Arc finality is deterministic: once the block commits, the receipt is final." />
            <div className="lh-receipt-head">
              <span className="technical-label">Execution receipt</span>
              <span className="lh-status">Illustrative simulation · not verified on-chain</span>
            </div>
            <div className="evidence lh-bracket">
              <div className="state">
                <div className="between"><span className="label">Before</span><span className="pair-icons"><TokenIcon symbol="cirBTC" size={30} /><TokenIcon symbol="USDC" size={30} /></span></div>
                <div><span className="label">Health factor</span><div className="big t-warning">1.20</div></div>
                <dl className="kv"><div><dt>Debt</dt><dd>4,000 USDC</dd></div></dl>
              </div>
              <div className="arrow" aria-hidden>
                <svg width="40" height="24" viewBox="0 0 40 24"><path d="M0 12h36M28 4l8 8-8 8" fill="none" stroke="currentColor" /></svg>
              </div>
              <div className="state">
                <div className="between"><span className="label" style={{ color: 'var(--accent)' }}>After</span><span className="pair-icons"><TokenIcon symbol="cirBTC" size={30} /><TokenIcon symbol="USDC" size={30} /></span></div>
                <div><span className="label">Health factor</span><div className="big">1.60</div></div>
                <dl className="kv"><div><dt>Debt</dt><dd>3,000 USDC</dd></div></dl>
              </div>
            </div>
            <div className="evidence-log" aria-label="Example event log">
              <div><span>ProtectionExecuted</span> repaid 1,000 USDC · example record, not on-chain</div>
            </div>
            <p className="tiny muted" style={{ marginTop: 14 }}>Illustrative, not on-chain data. 0.1 cirBTC at $60,000 is $6,000 of collateral; × LT 80% ÷ debt 4,000 USDC = HF 1.20. After repaying 1,000 USDC the debt is 3,000 and HF = 6,000 × 0.8 ÷ 3,000 = 1.60. The repayment size is capped by the policy limits.</p>
          </div>
        </section>

        {/* ---------- 07 THE SECURITY ---------- */}
        <section className="ed-section technical-canvas" id="security">
          <div className="landing-container">
            <Index n="07" label="The security" title="Bounded by design." lead="Four roles. Each one can do only what the contract allows." />
            <SecurityActors />
          </div>
        </section>

        {/* ---------- 08 STATUS ---------- */}
        <section className="ed-section" id="status">
          <div className="landing-container">
            <Index n="08" label="Status" title="Where it stands." lead="What runs today, what comes next, and what is only planned." />
            <BuildStatus />
          </div>
        </section>

        {/* ---------- 09 ACCESS ---------- */}
        <section className="access" id="access">
          <LuminousCore variant="access" />
          <div className="access-copy">
            <span className="technical-label">09 / Access the system</span>
            <h2 className="editorial-heading">Hold the line.</h2>
            <div className="hero-actions" style={{ marginTop: 0, justifyContent: 'center' }}>
              <Link href="/dashboard" className="luminous-button">Launch app</Link>
              <Link href="/simulator" className="text-link">Open the simulator →</Link>
            </div>
          </div>
        </section>

      </main>
      <SiteFooter />
    </div>
  );
}
