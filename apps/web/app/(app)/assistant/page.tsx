'use client';

import Link from 'next/link';
import { useState } from 'react';
import { PageHeader } from '@/components/app-shell';
import { HfValue, Kv, Notice, Pair } from '@/components/ui';
import { ISend, ISpark } from '@/components/icons';
import { useApp } from '@/lib/app-state';
import { viewPosition } from '@/lib/derive';
import { fmtAmt, fmtHf, fmtUsd } from '@/lib/risk';

const PROMPTS = ['Explain my health factor', 'Simulate a 20% BTC decline', 'Estimate the reserve I need', 'Draft a protection policy', 'Explain a failed transaction'];

export default function AssistantPage() {
  const { source, positions, policies } = useApp();
  const views = source === 'demo' ? positions.filter((p) => p.supported).map((p) => viewPosition(p, policies)) : [];
  const [ctx, setCtx] = useState(0);
  const v = views[ctx];

  return (
    <div className="page-container">
      <PageHeader title="AI assistant" sub="Read-only analysis and policy drafts. It cannot sign, move funds, set recipients or raise limits." />
      <div className="chat-layout">
        <aside className="card chat-history stack-sm" aria-label="Conversation history">
          <div className="card-title">History</div>
          <p className="tiny muted">No conversations. History is stored only once the assistant service exists.</p>
        </aside>

        <section className="card running-light-border" style={{ display: 'flex', flexDirection: 'column', gap: 16, minHeight: 520 }} aria-label="Chat">
          <div className="between"><div className="row"><ISpark className="t-primary" /><span className="card-title">Assistant</span></div><span className="badge"><span className="status-dot is-idle" />Unavailable</span></div>
          <Notice tone="warning" title="Assistant backend is not connected">
            No model service is configured for this deployment, so we do not show answers that look like AI output. Deterministic calculations are available now in the <Link className="link" href="/simulator">Risk simulator</Link>, and policies can be drafted in the <Link className="link" href="/protection">Protection wizard</Link>.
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
          {v ? <>
            {views.length > 1 && (
              <select aria-label="Context position" className="form-field" value={ctx} onChange={(e) => setCtx(Number(e.target.value))}>
                {views.map((x, i) => <option key={x.p.id} value={i}>{x.p.collateral.symbol}/{x.p.debt.symbol} · {x.p.id}</option>)}
              </select>
            )}
            <Pair c={v.p.collateral} d={v.p.debt} sub={`${v.p.protocol} · demo`} />
            <Kv items={[
              ['Health factor', <HfValue key="h" hf={v.r.hf} trigger={v.policy?.trigger} />], ['Collateral', fmtUsd(v.r.collateralValue)],
              ['Debt', `${fmtAmt(v.p.debt.amount)} USDC`], ['Policy', v.policy ? `#${v.policy.id} · ${fmtHf(v.policy.trigger)} → ${fmtHf(v.policy.target)}` : 'None'],
            ]} />
            <p className="tiny muted">Only data you authorise would be shared with the assistant: no keys, no signing rights.</p>
          </> : <p className="small muted">{source === 'live' ? 'No Hedgora positions to share. Contracts are not deployed.' : 'Connect a wallet or explore demo data to select a position as context.'}</p>}
        </aside>
      </div>
    </div>
  );
}
