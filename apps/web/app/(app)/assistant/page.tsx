'use client';

import Link from 'next/link';
import { PageHeader } from '@/components/app-shell';
import { Notice } from '@/components/ui';
import { ISend, ISpark } from '@/components/icons';
import { useApp } from '@/lib/app-state';

const PROMPTS = ['Explain my health factor', 'Simulate a 20% BTC decline', 'Estimate the reserve I need', 'Draft a protection policy', 'Explain a failed transaction'];

export default function AssistantPage() {
  const { source, net } = useApp();

  return (
    <div className="page-container">
      <PageHeader title="AI assistant" sub="Read-only analysis and policy drafts. It cannot sign, move funds, set recipients or raise limits." />
      <div className="chat-layout">
        <aside className="card chat-history stack-sm" aria-label="Conversation history">
          <div className="card-title">History</div>
          <p className="tiny muted">No conversations. History is stored only once the assistant service exists.</p>
        </aside>

        <section className="card" style={{ display: 'flex', flexDirection: 'column', gap: 16, minHeight: 520 }} aria-label="Chat">
          <div className="between"><div className="row"><ISpark className="t-primary" /><span className="card-title">Assistant</span></div><span className="badge"><span className="status-dot is-idle" />Unavailable</span></div>
          <Notice tone="warning" title="Assistant backend is not connected">
            No model service is configured for this deployment, so we do not show answers that look like AI output. Deterministic calculations are available now in the <Link className="link" href="/simulator">Risk simulator</Link>, and policy creation opens in <Link className="link" href="/protection">Protection</Link> once contracts are deployed.
          </Notice>
          <div style={{ flex: 1, display: 'grid', placeItems: 'center' }}>
            <div className="stack" style={{ justifyItems: 'center', textAlign: 'center', maxWidth: 460 }}>
              <span className="eyebrow" style={{ color: 'var(--muted)' }}>When available, answers will be structured as</span>
              <div className="chip-row" style={{ justifyContent: 'center' }}>
                {['Facts & snapshot', 'Calculation', 'Uncertainty', 'Proposed policy'].map((s) => <span key={s} className="badge">{s}</span>)}
              </div>
              <span className="tiny muted">Calculations come from the deterministic risk engine. The language model only explains them. Drafts open in the wizard for your review and signature.</span>
            </div>
          </div>
          <div className="chip-row" aria-label="Suggested prompts">
            {PROMPTS.map((p) => <button key={p} className="chip" disabled title="Assistant unavailable">{p}</button>)}
          </div>
          <div className="input-group" aria-disabled>
            <input aria-label="Message" placeholder="Assistant unavailable" disabled style={{ fontFamily: 'var(--font-ui)' }} />
            <button className="icon-btn" disabled aria-label="Send (unavailable)"><ISend size={16} /></button>
          </div>
        </section>

        <aside className="card stack chat-context" aria-label="Position context">
          <div className="card-title">Context</div>
          <p className="small muted">{source === 'live' ? (net.deployed ? 'No Hedgora positions to share yet.' : `No Hedgora positions to share. Contracts are not deployed on ${net.label}.`) : 'Connect a wallet to select a position as context.'}</p>
          <p className="tiny muted">Only data you authorise would be shared with the assistant: no keys, no signing rights.</p>
        </aside>
      </div>
    </div>
  );
}
