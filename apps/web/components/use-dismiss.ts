'use client';

import { useEffect, useRef } from 'react';

/** Closes a popup on an outside click or Esc. Put the returned ref on the element that holds the button and the popup. */
export function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  const fn = useRef(close);
  fn.current = close;
  useEffect(() => {
    if (!open) return;
    const on = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) fn.current(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') fn.current(); };
    document.addEventListener('mousedown', on); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', on); document.removeEventListener('keydown', key); };
  }, [open]);
  return ref;
}
