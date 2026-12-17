'use client';

/** Docs navigation: grouped sections with search on the left, the headings of the section being read on the right. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { IChevronDown, IClose, ISearch } from './icons';

export interface DocGroup { title: string; items: { id: string; label: string }[] }
interface Hit { id: string; label: string; snippet: string }

/** The section whose top has passed the header last. */
function useActiveSection(ids: string[]) {
  const [active, setActive] = useState(ids[0]);
  useEffect(() => {
    let raf = 0;
    const read = () => {
      raf = 0;
      let cur = ids[0];
      for (const id of ids) { const el = document.getElementById(id); if (el && el.getBoundingClientRect().top <= 140) cur = id; }
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) cur = ids[ids.length - 1];
      setActive(cur);
    };
    const on = () => { if (!raf) raf = requestAnimationFrame(read); };
    read(); window.addEventListener('scroll', on, { passive: true }); window.addEventListener('resize', on);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('scroll', on); window.removeEventListener('resize', on); };
  }, [ids]);
  return active;
}

export function DocsNav({ groups }: { groups: DocGroup[] }) {
  const items = useMemo(() => groups.flatMap((g) => g.items), [groups]);
  const ids = useMemo(() => items.map((i) => i.id), [items]);
  const active = useActiveSection(ids);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== '/' || (e.target as HTMLElement).closest('input, textarea, select')) return;
      e.preventDefault(); setOpen(true); input.current?.focus();
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);

  // Searches the text of the page itself, so the results can never miss or invent a section.
  const hits = useMemo<Hit[] | null>(() => {
    const term = q.trim().toLowerCase();
    if (term.length < 2 || typeof document === 'undefined') return null;
    return items.flatMap(({ id, label }) => {
      const text = (document.getElementById(id)?.innerText ?? '').replace(/\s+/g, ' ');
      const at = text.toLowerCase().indexOf(term);
      if (at < 0 && !label.toLowerCase().includes(term)) return [];
      const from = Math.max(0, at - 36);
      return [{ id, label, snippet: at < 0 ? '' : `${from > 0 ? '…' : ''}${text.slice(from, at + 64)}…` }];
    });
  }, [q, items]);

  const go = () => { setOpen(false); setQ(''); };
  return (
    <div className="docs-nav" data-open={open}>
      <button type="button" className="docs-nav-toggle" aria-expanded={open} aria-controls="docs-nav-panel" onClick={() => setOpen((o) => !o)}>
        <span>{items.find((i) => i.id === active)?.label}</span><IChevronDown size={17} />
      </button>
      <div id="docs-nav-panel" className="docs-nav-panel">
        <div className="input-group docs-search"><ISearch size={17} /><input ref={input} type="search" aria-label="Search the documentation" placeholder="Search docs" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setQ(''); }} />
          {q && <button type="button" className="amount-clear" aria-label="Clear the search" onClick={() => setQ('')}><IClose size={15} /></button>}</div>
        <p className="sr-only" role="status">{hits ? `${hits.length} sections found` : ''}</p>
        {hits ? (
          <nav aria-label="Search results" className="docs-hits">
            {hits.length === 0 && <p className="small muted">No section mentions “{q.trim()}”.</p>}
            {hits.map((h) => <a key={h.id} href={`#${h.id}`} onClick={go}><b>{h.label}</b>{h.snippet && <span>{h.snippet}</span>}</a>)}
          </nav>
        ) : (
          <nav aria-label="Documentation">
            {groups.map((g) => (
              <div key={g.title} className="docs-group"><h2>{g.title}</h2>
                {g.items.map((i) => <a key={i.id} href={`#${i.id}`} aria-current={active === i.id ? 'location' : undefined} onClick={go}>{i.label}</a>)}</div>
            ))}
          </nav>
        )}
      </div>
    </div>
  );
}

export function DocsToc({ groups }: { groups: DocGroup[] }) {
  const ids = useMemo(() => groups.flatMap((g) => g.items.map((i) => i.id)), [groups]);
  const active = useActiveSection(ids);
  const [subs, setSubs] = useState<{ id: string; label: string }[]>([]);
  useEffect(() => {
    setSubs(Array.from(document.querySelectorAll<HTMLElement>(`#${CSS.escape(active)} h3[id]`)).map((h) => ({ id: h.id, label: h.textContent ?? '' })));
  }, [active]);
  const label = groups.flatMap((g) => g.items).find((i) => i.id === active)?.label;
  return (
    <nav className="docs-toc" aria-label="In this section">
      <h2>On this page</h2>
      <a href={`#${active}`} aria-current="location">{label}</a>
      {subs.map((s) => <a key={s.id} href={`#${s.id}`} className="is-sub">{s.label}</a>)}
    </nav>
  );
}
