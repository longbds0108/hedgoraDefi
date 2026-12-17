'use client';

import { useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { ICheck } from './icons';

/** Short confirmations for actions that finish at once (a copy, a saved preference). Transactions use TxPanel instead. */
type Toast = { id: number; text: string };
let list: Toast[] = [];
let next = 1;
const subs = new Set<() => void>();
const emit = (l: Toast[]) => { list = l; subs.forEach((f) => f()); };
const EMPTY: Toast[] = [];

export function toast(text: string) {
  const id = next++;
  emit([...list.slice(-2), { id, text }]);
  setTimeout(() => emit(list.filter((t) => t.id !== id)), 2800);
}

export async function copyText(text: string, done = 'Copied') {
  try { await navigator.clipboard.writeText(text); toast(done); return true; } catch { return false; }
}

export function Toaster() {
  const toasts = useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => list, () => EMPTY);
  if (typeof document === 'undefined' || !toasts.length) return null;
  return createPortal(
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => <div key={t.id} className="toast"><ICheck size={16} />{t.text}</div>)}
    </div>, document.body);
}
