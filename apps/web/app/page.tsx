import Link from 'next/link';
import { ArchitectureDiagram } from '@/components/architecture';
import { AnnotationList, HeroArt, HeroStrip, SiteFooter, SiteNav } from '@/components/landing-parts';
import { PolicyLab, ReserveFlow, RiskStudy } from '@/components/landing-sections';
import { LuminousCore } from '@/components/luminous-core';
import { RiskSimulator } from '@/components/simulator';

const SECURITY: [string, string][] = [
  ['AUTHORIZATION', 'The keeper triggers. It cannot choose amount or recipient.'],
  ['SPENDING_LIMITS', 'Per-execution, daily, cooldown and expiry — enforced on-chain.'],
  ['ORACLE_VALIDATION', 'Stale or invalid prices revert the call.'],
  ['REVOCABLE', 'Pause, edit or revoke at any time.'],
];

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
    <div className="landing-root" data-theme="dark">
      <SiteNav />
      <main id="main">
        {/* ---------- HERO ---------- */}
        <section className="hero" aria-labelledby="hero-title">
          <div className="technical-canvas">
            <div className="hero-stage">
              <div className="hero-copy-col">
                <div>
                  <span className="technical-label">[ Arc Testnet ]</span>
                  <h1 id="hero-title" className="editorial-heading" style={{ marginTop: 28 }}>
                    Intelligent Protection.<br /><span className="dim">Resilient Capital.</span>
                  </h1>
                  <p className="hero-sub">Autonomous loan protection, powered by programmable risk policies and USDC reserves.</p>
                  <div className="hero-actions">
                    <a href="#product" className="luminous-button">Explore protection</a>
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
            <Index n="02" label="The system" title={<>Off-chain triggers. <span className="nowrap">On-chain truth.</span></>} />
            <ArchitectureDiagram />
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
            <Index n="04" label="The reserve" title="Your USDC. One direction." />
            <div className="reserve-flow">
              <ReserveFlow />
              <dl className="kv">
                <div><dt>Free</dt><dd>withdraw any time</dd></div>
                <div><dt>Allocated</dt><dd>repays one policy</dd></div>
                <div><dt>Approvals</dt><dd>exact only</dd></div>
              </dl>
            </div>
          </div>
        </section>

        {/* ---------- 05 THE SIMULATION ---------- */}
        <section className="ed-section technical-canvas" id="simulation">
          <div className="landing-container">
            <Index n="05" label="The simulation" title="Test before you sign." />
            <RiskSimulator variant="landing" />
          </div>
        </section>

        {/* ---------- 06 THE EVIDENCE ---------- */}
        <section className="ed-section" id="evidence">
          <div className="landing-container">
            <Index n="06" label="The evidence" title="Every execution leaves a receipt." />
            <div className="evidence">
              <div className="state">
                <span className="technical-label muted">[ Before ]</span>
                <div><span className="technical-label muted">Health factor</span><div className="big t-warning">1.20</div></div>
                <dl className="kv"><div><dt>Debt</dt><dd>4,000 USDC</dd></div></dl>
              </div>
              <div className="arrow" aria-hidden>
                <svg width="40" height="24" viewBox="0 0 40 24"><path d="M0 12h36M28 4l8 8-8 8" fill="none" stroke="currentColor" /></svg>
              </div>
              <div className="state">
                <span className="technical-label">[ After ]</span>
                <div><span className="technical-label muted">Health factor</span><div className="big">1.60</div></div>
                <dl className="kv"><div><dt>Debt</dt><dd>3,000 USDC</dd></div></dl>
              </div>
            </div>
            <div className="evidence-log" aria-label="Example event log">
              <div><span>ProtectionExecuted</span> repaid 1,000 USDC · example record, not on-chain</div>
            </div>
          </div>
        </section>

        {/* ---------- 07 THE SECURITY ---------- */}
        <section className="ed-section technical-canvas" id="security">
          <div className="landing-container">
            <Index n="07" label="The security" title="Bounded by design." />
            <div className="sec-grid">
              {SECURITY.map(([code, t], i) => (
                <div key={code}>
                  <span className="n">07.{i + 1}</span>
                  <div className="stack-sm"><span className="technical-label">[ {code} ]</span><h3>{t}</h3></div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ---------- 08 ACCESS ---------- */}
        <section className="access" id="access">
          <LuminousCore variant="access" />
          <div className="access-copy">
            <span className="technical-label">08 / Access the system</span>
            <h2 className="editorial-heading">Hold the line.</h2>
            <div className="hero-actions" style={{ marginTop: 0, justifyContent: 'center' }}>
              <Link href="/dashboard" className="luminous-button">Launch app</Link>
            </div>
          </div>
        </section>

        <div className="landing-container" style={{ paddingBlock: 40 }}>
          <div className="disclosure" id="risk">
            <span className="technical-label">[ Risk disclosure ]</span>
            <p>Testnet design. Contracts are not audited or deployed. Protection can fail and liquidation may still occur. Not financial advice. <Link className="link" href="/docs#faq">Details →</Link></p>
          </div>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
