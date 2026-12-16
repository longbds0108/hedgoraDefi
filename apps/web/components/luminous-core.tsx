'use client';

import { forwardRef, useEffect, useId, useRef, useState } from 'react';

// Colours here are literal on purpose: WebGL and canvas cannot read CSS variables. They mirror the --accent and --art-core tokens.
type Mode = 'pending' | 'animated' | 'still' | 'fallback';

/**
 * Luminous Protection Core.
 * WebGL artwork is imported only in the browser, after the page is interactive and the stage is near the viewport.
 * Under 768px and under prefers-reduced-motion WebGL is not started; the static CoreFallback stays.
 * Reduced motion and data-saver requests get a single rendered still frame. Every other device animates at full quality;
 * if the frame rate is too low, the scene remounts with lighter geometry (see onSlow in lib/core-scene).
 * No WebGL → a hand-built SVG composition is kept.
 */
export const LuminousCore = forwardRef<HTMLDivElement, { variant?: 'hero' | 'access'; className?: string }>(function LuminousCore(
  { variant = 'hero', className }, outerRef,
) {
  const host = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<Mode>('pending');
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let dispose: (() => void) | undefined;
    let cancelled = false;

    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Reduced motion: no WebGL at all. The static vector composition (CoreFallback) stays on screen.
    if (reduce) { setMode('fallback'); return; }
    // Phones and small tablets (under 768px): no WebGL at all, the static composition stays. three.js is never requested there.
    if (window.matchMedia('(max-width: 767.98px)').matches) { setMode('fallback'); return; }
    const nav = navigator as Navigator & { connection?: { saveData?: boolean } };
    const saveData = !!nav.connection?.saveData;
    // Still frames are only for data-saver requests. Every other device, phones included, starts at full quality.
    const animate = !saveData;

    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) { setMode('fallback'); return; }

    // If core-scene measures a slow frame rate at full quality, it calls onSlow once and this remounts the light scene.
    const mount = async (light: boolean) => {
      try {
        const [THREE, { mountCore }] = await Promise.all([import('three'), import('@/lib/core-scene')]);
        if (cancelled) return;
        dispose = mountCore(THREE, el, {
          animate, light, variant,
          onReady: () => !cancelled && setReady(true),
          onSlow: light ? undefined : () => {
            dispose?.(); dispose = undefined;
            setTimeout(() => { if (!cancelled) mount(true); }, 0);
          },
        });
        setMode(animate ? 'animated' : 'still');
      } catch {
        if (!cancelled) setMode('fallback');
      }
    };
    const start = () => mount(false);

    // Defer until the stage is close to the viewport, the page has loaded, and the main thread is idle.
    // The first paint and the largest element come from HTML and CSS; WebGL starts after them.
    const whenIdle = () => {
      const ric = (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
      setTimeout(() => { if (ric) ric(start, { timeout: 2000 }); else start(); }, 1000);
    };
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      io.disconnect();
      if (document.readyState === 'complete') whenIdle(); else window.addEventListener('load', whenIdle, { once: true });
    }, { rootMargin: '200px' });
    io.observe(el);

    return () => { cancelled = true; io.disconnect(); dispose?.(); };
  }, [variant]);

  return (
    <div ref={outerRef} className={`core-stage ${className ?? ''}`} data-ready={ready} data-mode={mode} aria-hidden>
      <CoreFallback show={!ready} />
      <div ref={host} className="core-host" />
    </div>
  );
});

/** Static composition — membranes, inner core and fibre threads drawn as vectors. */
export function CoreFallback({ show }: { show: boolean }) {
  const id = useId().replace(/:/g, '');
  const threads = Array.from({ length: 26 }, (_, i) => {
    const a = (i / 26) * Math.PI * 2;
    const r1 = 120 + (i % 5) * 9, r2 = 168 + (i % 7) * 7;
    const x1 = 400 + Math.cos(a) * r1, y1 = 400 + Math.sin(a) * r1 * 0.92;
    const x2 = 400 + Math.cos(a + 1.1) * r2, y2 = 400 + Math.sin(a + 1.1) * r2 * 0.9;
    const cx = 400 + Math.cos(a + 0.55) * (r2 + 60), cy = 400 + Math.sin(a + 0.55) * (r2 + 40);
    return `M${x1.toFixed(1)},${y1.toFixed(1)} Q${cx.toFixed(1)},${cy.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)}`;
  });
  const tails = Array.from({ length: 14 }, (_, i) => {
    const y = 470 + i * 7, s = 400 + 120 * Math.cos(0.4 + i * 0.05);
    return `M${820 + i * 6},${640 + i * 14} C${640},${600 + i * 6} ${560},${y} ${s.toFixed(1)},${(430 + i * 3).toFixed(1)}`;
  });
  return (
    <svg className="core-fallback" data-show={show} viewBox="0 0 800 800" preserveAspectRatio="xMidYMid meet">
      <defs>
        <radialGradient id={`h${id}`}><stop offset="0" stopColor="#e6f4ff" stopOpacity=".55" /><stop offset=".22" stopColor="#b4dfff" stopOpacity=".2" /><stop offset=".6" stopColor="#16334d" stopOpacity=".12" /><stop offset="1" stopColor="#000" stopOpacity="0" /></radialGradient>
        <radialGradient id={`c${id}`}><stop offset="0" stopColor="#fff" stopOpacity=".9" /><stop offset=".45" stopColor="#d9efff" stopOpacity=".35" /><stop offset="1" stopColor="#b4dfff" stopOpacity="0" /></radialGradient>
        <filter id={`b${id}`}><feGaussianBlur stdDeviation="1.4" /></filter>
      </defs>
      <circle cx="400" cy="400" r="380" fill={`url(#h${id})`} />
      <g fill="none" stroke="#b4dfff" filter={`url(#b${id})`}>
        <ellipse cx="400" cy="400" rx="238" ry="226" strokeOpacity=".22" transform="rotate(-14 400 400)" />
        <ellipse cx="404" cy="396" rx="196" ry="182" strokeOpacity=".32" transform="rotate(22 400 400)" />
        <ellipse cx="398" cy="402" rx="160" ry="150" strokeOpacity=".45" transform="rotate(-38 400 400)" />
      </g>
      <g fill="none" stroke="#cfe9ff" strokeWidth=".8">
        {threads.map((d, i) => <path key={i} d={d} strokeOpacity={0.12 + (i % 4) * 0.06} />)}
        {tails.map((d, i) => <path key={`t${i}`} d={d} strokeOpacity={0.1 + (i % 3) * 0.05} stroke="#a8e6d6" />)}
      </g>
      <circle cx="400" cy="400" r="78" fill={`url(#c${id})`} />
      <path d="M400 352 L438 384 L428 432 L384 446 L358 404 L372 362 Z" fill="none" stroke="#e8f5ff" strokeOpacity=".5" />
    </svg>
  );
}
