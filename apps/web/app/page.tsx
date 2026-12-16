import Link from 'next/link';
import { ProtectionFlow } from '@/components/protection-flow';
import { AnnotationList, HeroStrip, SiteFooter, SiteNav } from '@/components/landing-parts';
import { LazyHeroArt, LazyLuminousCore } from '@/components/landing-lazy';
import { PolicyLab, ReserveFlow, RiskStudy } from '@/components/landing-sections';
import { TokenIcon } from '@/components/ui';
import { AppTour, BuildStatus, SecurityActors } from '@/components/landing-app';
import { LandingMotion } from '@/components/landing-motion';
import { ScrubText, SplitHeading, type HeadlinePart } from '@/components/landing-text';
import { ContractsBlock, ProofV4 } from '@/components/landing-proof';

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
                  <p className="hero-sub d-320" data-reveal="">Loan protection on Arc. A USDC or EURC reserve repays part of a loan when its health factor reaches a trigger you set, within limits the contract enforces.</p>
                  <div className="hero-actions d-440" data-reveal="">
                    <Link prefetch={false} href="/home" className="luminous-button" data-magnetic="">Launch app</Link>
                    <Link prefetch={false} href="/simulator" className="text-link">Try the simulator</Link>
                    <a href="#system" className="text-link">How it works <span className="arr arr-down" aria-hidden>↓</span></a>
                  </div>
                  <p className="hero-status d-440" data-reveal="">Live on Arc Testnet · Unaudited</p>
                </div>
              </div>
              <LazyHeroArt />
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
            <Link href="/docs#architecture" className="text-link mt-8 inline-block">Full architecture <span className="arr" aria-hidden>→</span></Link>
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
            <Index label="The reserve" title={['Your stablecoins.', { tone: 'Only to your debt.' }]} />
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
            <Index label="The app" title={['Every screen.', { tone: 'One loan, fully watched.' }]} />
            <div data-reveal=""><AppTour /></div>
          </div>
        </section>

        {/* ---------- 06 THE EVIDENCE ---------- */}
        <section className="ed-section" id="evidence">
          <div className="landing-container">
            <Index label="The evidence" title={['Every execution', { tone: 'leaves a receipt.' }]} lead="Arc finality is deterministic: once the block commits, the receipt is final." />
            <div data-reveal=""><ProofV4 /></div>
          </div>
        </section>

        {/* ---------- 07 THE SECURITY ---------- */}
        <section className="ed-section technical-canvas" id="security">
          <div className="landing-container">
            <Index label="The security" title={['Bounded', { tone: 'by design.' }]} lead="Four roles. Each one can do only what the contract allows." />
            <div data-reveal=""><SecurityActors /></div>
          </div>
        </section>

        {/* ---------- 07b CONTRACTS ---------- */}
        <section className="ed-section" id="contracts">
          <div className="landing-container">
            <Index label="Contracts" title={['Three core contracts.', { tone: 'Source-verified.' }]} lead="Addresses from the v4 deployment manifest. Each one opens in the Arc Testnet explorer." />
            <div data-reveal=""><ContractsBlock /></div>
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
          <LazyLuminousCore variant="access" />
          <div className="access-copy">
            <span className="technical-label" data-reveal="">Access the system</span>
            <SplitHeading className="editorial-heading" parts={['Hold the line.']} />
            <div className="hero-actions mt-0 justify-center d-240" data-reveal="">
              <Link prefetch={false} href="/home" className="luminous-button" data-magnetic="">Launch app</Link>
              <Link prefetch={false} href="/simulator" className="text-link">Open the simulator <span className="arr" aria-hidden>→</span></Link>
            </div>
          </div>
        </section>

      </main>
      <SiteFooter wordmark />
    </div>
  );
}
