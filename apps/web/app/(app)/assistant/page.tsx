'use client';

import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { PageHeader } from '@/components/app-shell';
import { ChatArt } from '@/components/art';
import { InfoCard } from '@/components/cards';
import { PageHero } from '@/components/page-intro';
import { HfValue, Kv, Notice, Switch } from '@/components/ui';
import { IBook, IClock, ICopy, IGauge, ILock, IPlus, ISend, IShield, ISliders, ISpark, ITrendDown, IVault } from '@/components/icons';
import { byRisk } from '@/components/loan-view';
import { copyText } from '@/components/toast';
import { useApp, shortAddr } from '@/lib/app-state';
import { usePortfolio } from '@/lib/portfolio';

const PROMPTS: { text: string; icon: ReactNode }[] = [
  { text: 'Is my loan safe?', icon: <IShield size={18} /> },
  { text: 'What happens if BTC drops 20%?', icon: <ITrendDown size={18} /> },
  { text: 'How much reserve do I need?', icon: <IVault size={18} /> },
  { text: 'Explain my Health Factor.', icon: <IGauge size={18} /> },
  { text: 'Help me create a protection policy.', icon: <ISliders size={18} /> },
  { text: 'Why did the keeper skip my policy?', icon: <IClock size={18} /> },
];
/** `wallet`: the answer was written from this wallet's figures. */
type Msg = { role: 'user' | 'assistant'; content: string; error?: boolean; basis?: string; wallet?: boolean };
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
  useEffect(() => { if (msgs.length) endRef.current?.scrollIntoView({ block: 'end', behavior: 'smooth' }); }, [msgs]);

  const canShare = source === 'live' && net.deployed && !!address;
  const ready = !!status?.configured;

  const ask = async (text: string) => {
    const q = text.trim();
    if (!q || busy || !ready) return;
    const history: Msg[] = [...msgs.filter((m) => !m.error), { role: 'user', content: q }];
    setMsgs([...history, { role: 'assistant', content: '' }]);
    const sharing = canShare && share;
    // With sharing off, earlier answers written from the wallet's figures stay on screen but are not sent again, and
    // neither are the questions they answer.
    const sent = sharing ? history : history.filter((m, i) => !m.wallet && !history[i + 1]?.wallet);
    setInput(''); setBusy(true);
    const ac = new AbortController(); abortRef.current = ac;
    try {
      const r = await fetch('/api/assistant', {
        method: 'POST', headers: { 'content-type': 'application/json' }, signal: ac.signal,
        body: JSON.stringify({ network: net.id, address: sharing ? address : undefined, share: sharing, messages: sent.map(({ role, content }) => ({ role, content })) }),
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
        setMsgs((m) => { const c = [...m]; c[c.length - 1] = { role: 'assistant', content: acc, basis, wallet: snap === 'ok' || snap === 'empty' }; return c; });
      }
      if (!acc) throw new Error('The model returned an empty answer.');
    } catch (e: any) {
      if (e?.name === 'AbortError') return;
      setMsgs((m) => { const c = [...m]; c[c.length - 1] = { role: 'assistant', content: e?.message || 'Request failed', error: true }; return c; });
    } finally { setBusy(false); abortRef.current = null; }
  };

  const active = data?.policies.filter((p) => p.status === 'active' || p.status === 'paused').length ?? 0;
  const withDebt = data?.positions.filter((p) => p.debt > 0n).length ?? 0;

  const riskiest = [...(data?.positions ?? [])].filter((p) => p.hf !== null).sort(byRisk)[0];
  const policyFor = data?.policies.find((p) => p.id === riskiest?.livePolicyId);

  return (
    <div className="page-container">
      <PageHeader title="AI Assistant" sub="Ask about your loans in plain words. It explains and drafts; it cannot sign or send anything."
        actions={msgs.length > 0 && <button className="btn btn-secondary" onClick={() => { abortRef.current?.abort(); setMsgs([]); setBusy(false); }}><IPlus size={17} />New conversation</button>} />
      {msgs.length === 0 && (
        <PageHero id="chat-hero" title="How can I help with your loan?" art={<ChatArt />}
          body={canShare && share ? 'Answers use your positions read from the chain when you ask.' : canShare ? 'Sharing is off, so answers are general. Turn it on to ask about your own loans.' : 'Ask a general question, or connect a wallet for answers about your own loans.'} />
      )}
      <div className="chat-layout">
        <section className={`card chat-main${msgs.length === 0 ? ' is-empty' : ''}`} aria-label="Chat">
          <div className="chat-thread" aria-live="polite">
            {msgs.length === 0 ? (
              <div className="chat-empty">
                <h2>Start with a question</h2>
                {status && !ready && <Notice tone="warning" role="status" title="The assistant is not available">No AI provider is configured on this server. Every other page works without it.</Notice>}
                <div className="prompt-grid">
                  {PROMPTS.map((p) => <button key={p.text} type="button" className="prompt-card" disabled={!ready || busy} onClick={() => ask(p.text)}><span className="icon-tile is-sm" aria-hidden>{p.icon}</span>{p.text}</button>)}
                </div>
              </div>
            ) : msgs.map((m, i) => {
              const thinking = m.role === 'assistant' && !m.content && busy;
              return (
                <div key={i} className={`chat-row is-${m.role}`}>
                  {m.role === 'assistant' && <span className="chat-avatar" aria-hidden><ISpark size={17} /></span>}
                  <div className={`chat-msg is-${m.role}${m.error ? ' is-error' : ''}`}>
                    {thinking ? <span className="typing" role="status"><span className="sr-only">Reading on-chain data and thinking</span><i /><i /><i /></span> : m.role === 'assistant' && !m.error ? <Markdown text={m.content} /> : m.content}
                    {m.role === 'assistant' && m.content && !m.error && (
                      <div className="chat-meta">
                        {m.basis && <span className={m.basis.startsWith('The on-chain snapshot could not') ? 't-warning' : 'muted'}>{m.basis}</span>}
                        {!(busy && i === msgs.length - 1) && <button type="button" className="btn btn-ghost btn-sm" onClick={() => copyText(m.content, 'Answer copied')}><ICopy size={15} />Copy</button>}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
            <div ref={endRef} />
          </div>
          <div className="chat-compose">
            <form className="input-group" onSubmit={(e) => { e.preventDefault(); ask(input); }}>
              <input aria-label="Message" placeholder={status === null ? 'Checking the assistant…' : ready ? 'Ask about your loans or reserve' : 'Assistant unavailable'} value={input} maxLength={4000}
                onChange={(e) => setInput(e.target.value)} disabled={!ready} />
              <button className="btn btn-primary btn-sm" type="submit" disabled={!ready || busy || !input.trim()} aria-label="Send"><ISend size={17} /></button>
            </form>
            <p className="tiny muted m-0">AI answers can be wrong. Check the figures on My Positions before you sign anything. Not financial advice.</p>
          </div>
        </section>

        <aside className="card stack chat-context" aria-label="Portfolio context">
          <h2 className="card-title">Portfolio context</h2>
          {canShare ? (
            <>
              <div className="between"><span className="small">Share my on-chain positions</span><Switch checked={share} onChange={setShare} label="Share on-chain positions" /></div>
              <Kv items={[
                ['Wallet', <span key="w" className="mono">{shortAddr(address!)}</span>],
                ['Network', net.label],
                ['Loans', data ? String(withDebt) : '…'],
                ['Protected', data ? String(active) : '…'],
                ...(riskiest ? [['Lowest health factor', <HfValue key="h" hf={riskiest.hf} trigger={policyFor?.params.trigger} />] as [string, ReactNode]] : []),
              ]} />
              <p className="tiny muted">When on, the server reads your reserves, positions and policies from the contracts and sends those figures to {status?.provider ?? 'the model provider'}. Your address, keys and signing rights are never sent.</p>
            </>
          ) : (
            <p className="small muted">{source === 'live' ? `Hedgora is not deployed on ${net.label}, so there is nothing on-chain to share.` : 'Connect a wallet on Arc Testnet to let the assistant read your positions. General questions work without it.'}</p>
          )}
          <hr className="divider" />
          <p className="tiny muted">The conversation stays in this tab and is gone when you leave the page.{ready && status ? ` Model: ${status.provider} ${status.model}.` : ''}</p>
        </aside>
      </div>
      {msgs.length === 0 && (
        <div className="grid-3">
          <InfoCard icon={<IBook size={20} />} title="Explains">Health factor, liquidation price and what each limit does, in plain words.</InfoCard>
          <InfoCard icon={<ISliders size={20} />} title="Drafts" tone="success">Suggests protection settings for you to review on the Protect page.</InfoCard>
          <InfoCard icon={<ILock size={20} />} title="Never signs" tone="warning">It has no wallet access. Every transaction is yours to sign.</InfoCard>
        </div>
      )}
    </div>
  );
}

/** Small, safe Markdown subset: headings, lists, tables, bold, inline code. No HTML is ever injected. */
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
  let rows: string[][] = [];
  const flushTable = () => {
    if (!rows.length) return;
    const [head, ...body] = rows.filter((r) => !r.every((c) => /^:?-+:?$/.test(c)));
    if (head) blocks.push(
      <div key={blocks.length} className="data-table-wrapper"><table className="data-table">
        <thead><tr>{head.map((c, i) => <th key={i}>{inline(c)}</th>)}</tr></thead>
        <tbody>{body.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{inline(c)}</td>)}</tr>)}</tbody>
      </table></div>);
    rows = [];
  };
  for (const raw of text.split('\n')) {
    const line = raw.trimEnd();
    if (/^\s*\|.*\|\s*$/.test(line)) { flush(); rows.push(line.trim().slice(1, -1).split('|').map((c) => c.trim())); continue; }
    flushTable();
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
  flush(); flushTable();
  return <>{blocks}</>;
}
function inline(s: string): ReactNode {
  return s.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, i) =>
    part.startsWith('**') && part.endsWith('**') && part.length > 4 ? <strong key={i}>{part.slice(2, -2)}</strong>
      : part.startsWith('`') && part.endsWith('`') && part.length > 2 ? <code key={i}>{part.slice(1, -1)}</code>
      : <Fragment key={i}>{part}</Fragment>);
}
