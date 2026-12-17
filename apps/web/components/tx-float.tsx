'use client';

/**
 * The transaction status when its panel is not on screen: pressing Pause or Stop at the bottom of a long page (any
 * phone) must not leave a failure hidden above. It shows while a transaction runs, stays after a failure until it is
 * dismissed, and goes away by itself after a success.
 */
import { useEffect, useState } from 'react';
import { usePortfolio } from '@/lib/portfolio';
import { IAlert, ICheck, IClose } from './icons';

const inView = (el: Element) => {
  const r = el.getBoundingClientRect();
  return r.height > 0 && r.top < innerHeight - 80 && r.bottom > 120;
};

export function TxFloat() {
  const { run, busy, clearRun } = usePortfolio();
  const [hidden, setHidden] = useState(true);
  const [over, setOver] = useState<number | null>(null);
  const id = run?.id, finished = !!run?.done && run.ok;
  useEffect(() => {
    if (!id) return;
    // A dialog has its own panel; behind it, nothing is added.
    const check = () => setHidden(!!document.querySelector('[role="dialog"]') || [...document.querySelectorAll('.tx-panel')].some(inView));
    check();
    const t = setInterval(check, 300);
    return () => { clearInterval(t); setHidden(true); };
  }, [id]);
  useEffect(() => {
    if (!finished || hidden) return;
    const t = setTimeout(() => setOver(id ?? null), 5000);
    return () => clearTimeout(t);
  }, [finished, hidden, id]);

  if (!run || hidden || over === run.id) return null;
  const failed = run.steps.find((s) => s.state === 'failed');
  const now = run.steps.find((s) => s.state !== 'done' && s.state !== 'waiting');
  const text = failed ? failed.error ?? 'Failed' : run.done ? 'Confirmed' : now?.state === 'signing' ? 'Confirm in your wallet' : now?.state === 'mining' ? 'Waiting for confirmation' : 'Preparing';
  return (
    <div className={`tx-float${failed ? ' is-failed' : run.done ? ' is-ok' : ''}`} role={failed ? 'alert' : 'status'}>
      <span className={`icon-tile is-sm ${failed ? 'is-danger' : run.done ? 'is-success' : ''}`} aria-hidden>{failed ? <IAlert size={17} /> : run.done ? <ICheck size={17} /> : <span className="spinner" />}</span>
      <div><strong>{run.title}</strong><span className="tiny muted">{text}</span></div>
      {!busy && <button type="button" className="icon-btn" onClick={clearRun} aria-label="Dismiss"><IClose size={18} /></button>}
    </div>
  );
}
