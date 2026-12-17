import './landing.css';
import type { Metadata } from 'next';
import Link from 'next/link';
import { ProtectionFlow } from '@/components/landing/protection-flow';
import { AnnotationList, HeroArt, HeroStrip, SiteFooter, SiteNav } from '@/components/landing/parts';
import { PolicyLab, ReserveFlow, RiskStudy } from '@/components/landing/sections';
import { LuminousCore } from '@/components/landing/luminous-core';
import { TokenIcon } from '@/components/ui';
import { AppTour, BuildStatus, SecurityActors } from '@/components/landing/app-tour';
import { LandingMotion } from '@/components/landing/motion';
import { ScrubText, SplitHeading, type HeadlinePart } from '@/components/landing/text';

export const metadata: Metadata = { title: 'Hedgora — Intelligent Protection. Resilient Capital.' };

/** Section head: label, two-tone headline (second clause in the muted tone) and an optional lead that inks in on scroll. */
function Index({ label, title, lead }: { label: string; title: HeadlinePart[]; lead?: string }) {
  return (
    <div className="ed-index">
      <span className="technical-label" data-reveal="">{label}</span>
      <div>
        <SplitHeading className="ed-title" parts={title} />
        {lead && <ScrubText className="ed-lead" text={lead} />}
      </div>
    </div>
  );
}

export default function Landing() {
  return (
    <div className="landing-root landing-home" data-theme="dark">
      <LandingMotion />
      <SiteNav />
      <main id="main">
        {/* ---------- HERO ---------- */}
        <section className="hero" aria-labelledby="hero-title">
          <div className="technical-canvas">
            <div className="hero-stage">
              <div className="hero-copy-col">
                <div>
                  <SplitHeading as="h1" id="hero-title" className="editorial-heading" parts={['Intelligent Protection.', { br: true }, { tone: 'Resilient Capital.' }]} />
                  <p className="hero-sub" data-reveal="" style={{ '--d': '320ms' } as React.CSSProperties}>Loan protection on Arc. A USDC or EURC reserve repays part of a loan when its health factor reaches a trigger you set, within limits the contract enforces.</p>
                  <div className="hero-actions" data-reveal="" style={{ '--d': '440ms' } as React.CSSProperties}>
                    <Link href="/simulator" className="luminous-button" data-magnetic="">Try the simulator</Link>
                    <a href="#system" className="text-link">How it works <span className="arr arr-down" aria-hidden>↓</span></a>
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
            <Index label="The risk" title={['Prices fall.', { tone: 'Debt doesn’t.' }]} />
            <div data-reveal=""><RiskStudy /></div>
          </div>
        </section>

        {/* ---------- 02 THE SYSTEM ---------- */}
        <section className="ed-section technical-canvas" id="system">
          <div className="landing-container">
            <Index label="How it works" title={['Monitor. Trigger.', { tone: 'Repay.' }]} />
            <div data-reveal=""><ProtectionFlow /></div>
            <dl className="arc-facts" aria-label="Why Arc" data-reveal="">
              <div><dt>~0.5 s</dt><dd>Block time, measured on Arc Testnet: 400 blocks in 202 s (2026-12-06). The testnet keeper runs at most one round every 2 s; see the status section.</dd></div>
              <div><dt>&lt; 1 s</dt><dd>Finality, per docs.arc.io. The repayment is final once its block commits.</dd></div>
              <div><dt>USDC</dt><dd>Native gas. Fees are paid in dollars, not a volatile token.</dd></div>
            </dl>
            <Link href="/docs#architecture" className="text-link" style={{ marginTop: 40, display: 'inline-block' }}>Full architecture <span className="arr" aria-hidden>→</span></Link>
          </div>
        </section>

        {/* ---------- 03 THE POLICY ---------- */}
        <section className="ed-section" id="policy">
          <div className="landing-container">
            <Index label="The policy" title={['Five numbers.', { tone: 'One policy.' }]} />
            <div data-reveal=""><PolicyLab /></div>
          </div>
        </section>

        {/* ---------- 04 THE RESERVE ---------- */}
        <section className="ed-section" id="reserve">
          <div className="landing-container">
            <Index label="The reserve" title={['Your stablecoins.', { tone: 'One direction.' }]} />
            <div className="reserve-flow" data-reveal="">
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
            <Index label="The app" title={['Ten screens.', { tone: 'One loan, fully watched.' }]} />
            <div data-reveal=""><AppTour /></div>
          </div>
        </section>

        {/* ---------- 06 THE EVIDENCE ---------- */}
        <section className="ed-section" id="evidence">
          <div className="landing-container">
            <Index label="The evidence" title={['Every execution', { tone: 'leaves a receipt.' }]} lead="Arc finality is deterministic: once the block commits, the receipt is final." />
            <div className="lh-receipt-head" data-reveal="">
              <span className="technical-label">Execution receipt</span>
              <span className="lh-status">Illustrative example</span>
            </div>
            <div className="evidence lh-bracket" data-reveal="" style={{ '--d': '120ms' } as React.CSSProperties}>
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
              <div><span>ProtectionExecuted</span> repaid 1,000 USDC · example record</div>
            </div>
            <p className="tiny muted" style={{ marginTop: 14 }}>Illustrative. 0.1 cirBTC at $60,000 with LT 80% and 4,000 USDC debt gives HF 1.20; repaying 1,000 USDC gives 1.60.</p>
          </div>
        </section>

        {/* ---------- 07 THE SECURITY ---------- */}
        <section className="ed-section technical-canvas" id="security">
          <div className="landing-container">
            <Index label="The security" title={['Bounded', { tone: 'by design.' }]} lead="Four roles. Each one can do only what the contract allows." />
            <div data-reveal=""><SecurityActors /></div>
          </div>
        </section>

        {/* ---------- 08 STATUS ---------- */}
        <section className="ed-section status-section" id="status">
          <div className="landing-container">
            <Index label="Status" title={['Where it', { tone: 'stands.' }]} lead="What runs today, what comes next, and what is only planned." />
            <div data-reveal=""><BuildStatus /></div>
          </div>
        </section>

        {/* ---------- 09 ACCESS ---------- */}
        <section className="access" id="access">
          <LuminousCore variant="access" />
          <div className="access-copy">
            <span className="technical-label" data-reveal="">Access the system</span>
            <SplitHeading className="editorial-heading" parts={['Hold the line.']} />
            <div className="hero-actions" data-reveal="" style={{ marginTop: 0, justifyContent: 'center', '--d': '240ms' } as React.CSSProperties}>
              <Link href="/home" className="luminous-button" data-magnetic="">Launch app</Link>
              <Link href="/simulator" className="text-link">Open the simulator <span className="arr" aria-hidden>→</span></Link>
            </div>
          </div>
        </section>

      </main>
      <SiteFooter wordmark />
    </div>
  );
}
