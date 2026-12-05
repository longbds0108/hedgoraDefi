'use client';

import Link from 'next/link';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { PageHeader } from '@/components/app-shell';
import { Kv, Notice, Switch } from '@/components/ui';
import { ISend, ISpark } from '@/components/icons';
import { useApp, shortAddr } from '@/lib/app-state';
import { usePortfolio } from '@/lib/portfolio';

const PROMPTS = ['Explain my health factor', 'What happens if BTC falls 20%?', 'How much reserve do I need?', 'Draft a protection policy for me', 'Why did the keeper skip my policy?'];
type Msg = { role: 'user' | 'assistant'; content: string; error?: boolean; basis?: string };
const BASIS: Record<string, string> = {
  ok: 'Based on the on-chain snapshot',
  empty: 'Snapshot read: this wallet has no Hedgora position yet',
  failed: 'The on-chain snapshot could not be read: this answer has no wallet numbers',
  'not-shared': 'No wallet data shared: general answer',
  'not-deployed': 'Hedgora is not deployed on this network',
};
type Status = { configured: boolean; provider: string; model: string } | null;

export default function AssistantPage() {
  const { source, net, address } = useApp();
  const { data } = usePortfolio();
  const [status, setStatus] = useState<Status>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [share, setShare] = useState(true);
  const endRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    fetch('/api/assistant').then((r) => r.json()).then(setStatus).catch(() => setStatus({ configured: false, provider: 'DeepSeek', model: '' }));
    return () => abortRef.current?.abort();
  }, []);
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end', behavior: 'smooth' }); }, [msgs]);

  const canShare = source === 'live' && net.deployed && !!address;
  const ready = !!status?.configured;

  const ask = async (text: string) => {
    const q = text.trim();
    if (!q || busy || !ready) return;
    const history = [...msgs.filter((m) => !m.error), { role: 'user' as const, content: q }];
    setMsgs([...history, { role: 'assistant', content: '' }]);
    setInput(''); setBusy(true);
    const ac = new AbortController(); abortRef.current = ac;
    try {
      const r = await fetch('/api/assistant', {
        method: 'POST', headers: { 'content-type': 'application/json' }, signal: ac.signal,
        body: JSON.stringify({ network: net.id, address: canShare && share ? address : undefined, share: canShare && share, messages: history.map(({ role, content }) => ({ role, content })) }),
      });
      if (!r.ok || !r.body) {
        const j = await r.json().catch(() => ({}));
        throw new Error(j.error || `Request failed (${r.status})`);
      }
      const snap = r.headers.get('x-hedgora-snapshot') ?? '';
      const blk = r.headers.get('x-hedgora-block');
      const basis = `${BASIS[snap] ?? ''}${snap === 'ok' && blk ? ` · block ${blk}` : ''}`;
      const reader = r.body.getReader(); const dec = new TextDecoder(); let acc = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        acc += dec.decode(value, { stream: true });
        setMsgs((m) => { const c = [...m]; c[c.length - 1] = { role: 'assistant', content: acc, basis }; return c; });
      }
      if (!acc) throw new Error('The model returned an empty answer.');
    } catch (e: any) {
      if (e?.name === 'AbortError') return;
      setMsgs((m) => { const c = [...m]; c[c.length - 1] = { role: 'assistant', content: e?.message || 'Request failed', error: true }; return c; });
    } finally { setBusy(false); abortRef.current = null; }
  };

  const active = data?.policies.filter((p) => p.status === 'active' || p.status === 'paused').length ?? 0;
  const withDebt = data?.positions.filter((p) => p.debt > 0n).length ?? 0;

  return (
    <div className="page-container">
      <PageHeader title="AI assistant" sub="Read-only analysis and policy drafts. It cannot sign, move funds, set recipients or raise limits." />
      <div className="chat-layout">
        <aside className="card chat-history stack-sm" aria-label="Conversation">
          <div className="card-title">Conversation</div>
          <p className="tiny muted">Kept in this tab only. Nothing is stored after you leave the page.</p>
          {msgs.length > 0 && <button className="btn btn-secondary btn-sm" onClick={() => { abortRef.current?.abort(); setMsgs([]); setBusy(false); }}>New conversation</button>}
        </aside>

        <section className="card chat-main" aria-label="Chat">
          <div className="between">
            <div className="row"><ISpark className="t-primary" /><span className="card-title">Assistant</span></div>
            <span className="badge">{status === null ? <>Checking…</> : ready ? <><span className="status-dot" />{status.provider} · {status.model}</> : <><span className="status-dot is-idle" />Not configured</>}</span>
          </div>
          {status && !ready && (
            <Notice tone="warning" title="Assistant backend is not configured">
              The server has no <code>DEEPSEEK_API_KEY</code>, so no answers are shown. Deterministic calculations are available in the <Link className="link" href="/simulator">Risk simulator</Link>.
            </Notice>
          )}
          <div className="chat-thread" aria-live="polite">
            {msgs.length === 0 ? (
              <div className="stack chat-empty">
                <span className="eyebrow" style={{ color: 'var(--muted)' }}>Ask about your loans and protection</span>
                <span className="tiny muted">Answers use the on-chain snapshot read by the server at the moment you ask. The model explains; it never signs or sends anything.</span>
              </div>
            ) : msgs.map((m, i) => (
              <div key={i} className={`chat-msg is-${m.role}${m.error ? ' is-error' : ''}`}>
                {m.role === 'assistant' && !m.content && busy ? <span className="muted tiny">Reading on-chain data and thinking…</span> : m.role === 'assistant' && !m.error ? <Markdown text={m.content} /> : m.content}
                {m.role === 'assistant' && m.basis && m.content && <div className={`tiny ${m.basis.startsWith('The on-chain snapshot could not') ? 't-warning' : 'muted'}`} style={{ marginTop: 6 }}>{m.basis}</div>}
              </div>
            ))}
            <div ref={endRef} />
          </div>
          <div className="chip-row" aria-label="Suggested prompts">
            {PROMPTS.map((p) => <button key={p} className="chip" disabled={!ready || busy} onClick={() => ask(p)}>{p}</button>)}
          </div>
          <form className="input-group" onSubmit={(e) => { e.preventDefault(); ask(input); }}>
            <input aria-label="Message" placeholder={ready ? 'Ask about your health factor, reserve or policy…' : 'Assistant unavailable'} value={input} maxLength={4000}
              onChange={(e) => setInput(e.target.value)} disabled={!ready} style={{ fontFamily: 'var(--font-ui)' }} />
            <button className="icon-btn" type="submit" disabled={!ready || busy || !input.trim()} aria-label="Send"><ISend size={16} /></button>
          </form>
          <p className="tiny muted" style={{ margin: 0 }}>AI answers can be wrong. Check numbers on the Positions and Protection screens before you sign anything. Not financial advice.</p>
        </section>

        <aside className="card stack chat-context" aria-label="Context">
          <div className="card-title">Context</div>
          {canShare ? (
            <>
              <div className="between"><span className="small">Share my on-chain positions</span><Switch checked={share} onChange={setShare} label="Share on-chain positions" /></div>
              <Kv items={[
                ['Wallet', shortAddr(address!)],
                ['Network', net.label],
                ['Positions with debt', data ? String(withDebt) : '…'],
                ['Live policies', data ? String(active) : '…'],
              ]} />
              <p className="tiny muted">When on, the server reads your reserves, positions and policies from the contracts and sends those figures to {status?.provider ?? 'the model provider'}. Your address, keys and signing rights are never sent.</p>
            </>
          ) : (
            <p className="small muted">{source === 'live' ? `Hedgora is not deployed on ${net.label}, so there is nothing on-chain to share.` : 'Connect a wallet on Arc Testnet to let the assistant read your positions. General questions work without it.'}</p>
          )}
        </aside>
      </div>
    </div>
  );
}

/** Small, safe Markdown subset: headings, lists, bold, inline code. No HTML is ever injected. */
function Markdown({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  let ordered = false;
  const flush = () => {
    if (!list.length) return;
    const items = list.map((l, i) => <li key={i}>{inline(l)}</li>);
    blocks.push(ordered ? <ol key={blocks.length}>{items}</ol> : <ul key={blocks.length}>{items}</ul>);
    list = [];
  };
  for (const raw of text.split('\n')) {
    const line = raw.trimEnd();
    const ul = line.match(/^\s*[-*•]\s+(.*)$/), ol = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (ul || ol) {
      if (list.length && ordered !== !!ol) flush();
      ordered = !!ol; list.push((ul ?? ol)![1]); continue;
    }
    flush();
    if (!line.trim()) continue;
    const h = line.match(/^#{1,6}\s+(.*)$/);
    blocks.push(h ? <p key={blocks.length} className="chat-h">{inline(h[1])}</p> : <p key={blocks.length}>{inline(line)}</p>);
  }
  flush();
  return <>{blocks}</>;
}
function inline(s: string): ReactNode {
  return s.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, i) =>
    part.startsWith('**') && part.endsWith('**') && part.length > 4 ? <strong key={i}>{part.slice(2, -2)}</strong>
      : part.startsWith('`') && part.endsWith('`') && part.length > 2 ? <code key={i}>{part.slice(1, -1)}</code>
      : <Fragment key={i}>{part}</Fragment>);
}
