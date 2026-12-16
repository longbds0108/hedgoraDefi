'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { IInfo } from '@/components/icons';

/**
 * A term explanation that works on touch screens and keyboards (a `title` tooltip only shows on hover).
 * A button (44 × 44 px hit area, aria-expanded, aria-controls) opens a small popover below it: on click, tap, Enter or
 * Space, and while a mouse hovers it. A tap or click outside, Esc, or moving focus away closes it; Esc puts focus back on
 * the button. Hover only follows a mouse (pointerType), so a tap on a phone opens it once instead of open-then-close.
 * Not modal: the page stays usable.
 * Do not place it inside another button (for example a preset card): put it next to the card's heading instead.
 */
export function InfoTip({ term, children }: { term: string; children: ReactNode }) {
  const [pinned, setPinned] = useState(false);
  const [hover, setHover] = useState(false);
  const open = pinned || hover;
  const setOpen = (v: boolean | ((o: boolean) => boolean)) => { setHover(false); setPinned(v); };
  const [shift, setShift] = useState(0);
  const id = useId();
  const wrap = useRef<HTMLSpanElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); btn.current?.focus(); } };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  // Keep the popover inside the viewport (16 px margin), so it never causes horizontal scrolling on a phone.
  useLayoutEffect(() => {
    if (!open || !pop.current) { setShift(0); return; }
    const r = pop.current.getBoundingClientRect();
    // clientWidth, not innerWidth: on a phone the unshifted popover itself can widen innerWidth past the screen
    const over = r.right - (document.documentElement.clientWidth - 16);
    const under = 16 - r.left;
    setShift(over > 0 ? -over : under > 0 ? under : 0);
  }, [open]);

  return (
    <span className="info-tip" ref={wrap}
      onPointerEnter={(e) => { if (e.pointerType === 'mouse') setHover(true); }}
      onPointerLeave={(e) => { if (e.pointerType === 'mouse') setHover(false); }}
      onBlur={(e) => { if (open && !wrap.current?.contains(e.relatedTarget as Node)) setOpen(false); }}>
      <button ref={btn} type="button" className="info-tip-btn" aria-label={`What is ${term}?`} aria-expanded={open} aria-controls={id}
        onClick={() => (hover && !pinned ? setPinned(true) : setOpen(!pinned))}>
        <IInfo size={15} />
      </button>
      <span id={id} ref={pop} role="note" className="info-tip-pop" hidden={!open} style={shift ? ({ '--shift': `${shift}px` } as CSSProperties) : undefined}>
        <strong>{term}</strong> {children}
      </span>
    </span>
  );
}
