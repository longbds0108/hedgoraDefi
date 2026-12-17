'use client';

import { useEffect } from 'react';

/**
 * Landing page motion: reveal on scroll, masked headline rise, word-by-word ink on scrub paragraphs and
 * magnetic buttons. It only toggles classes and CSS variables on server-rendered elements, never their text.
 * Everything is skipped under prefers-reduced-motion; the CSS then shows the final state.
 */
export function LandingMotion() {
  useEffect(() => {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const root = document.querySelector('.landing-home');
    if (!root) return;
    const all = <T extends Element>(sel: string) => Array.from(root.querySelectorAll<T>(sel));
    const cleanups: (() => void)[] = [];

    const targets = all('[data-reveal], [data-split]');
    if (reduce) {
      targets.forEach((el) => el.classList.add('is-in'));
    } else {
      const io = new IntersectionObserver((entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          e.target.classList.add('is-in');
          io.unobserve(e.target);
        }
      }, { rootMargin: '0px 0px -8% 0px', threshold: 0.12 });
      targets.forEach((el) => io.observe(el));
      cleanups.push(() => io.disconnect());
    }

    // Word-by-word ink: progress 0 → 1 while the paragraph travels from 85 % to about 35 % of the viewport.
    const scrubs = all<HTMLElement>('[data-scrub]').map((p) => ({ p, words: Array.from(p.querySelectorAll<HTMLElement>('.sw')) }));
    const ink = () => {
      const vh = window.innerHeight;
      for (const { p, words } of scrubs) {
        const r = p.getBoundingClientRect();
        const prog = Math.max(0, Math.min(1, (vh * 0.85 - r.top) / (vh * 0.5 + r.height * 0.4)));
        const n = words.length;
        words.forEach((w, i) => {
          const local = Math.max(0, Math.min(1, prog * (n + 4) - i));
          w.style.setProperty('--a', (0.22 + 0.78 * local).toFixed(3));
        });
      }
    };
    if (!reduce && scrubs.length) {
      let ticking = false;
      const onScroll = () => {
        if (ticking) return;
        ticking = true;
        requestAnimationFrame(() => { ink(); ticking = false; });
      };
      ink();
      window.addEventListener('scroll', onScroll, { passive: true });
      window.addEventListener('resize', onScroll);
      cleanups.push(() => { window.removeEventListener('scroll', onScroll); window.removeEventListener('resize', onScroll); });
    }

    // Magnetic buttons: follow the pointer a few pixels, spring back on leave.
    if (!reduce && window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
      for (const btn of all<HTMLElement>('[data-magnetic]')) {
        const move = (e: PointerEvent) => {
          const r = btn.getBoundingClientRect();
          btn.style.setProperty('--mx', `${Math.max(-6, Math.min(6, (e.clientX - (r.left + r.width / 2)) * 0.18)).toFixed(1)}px`);
          btn.style.setProperty('--my', `${Math.max(-4, Math.min(4, (e.clientY - (r.top + r.height / 2)) * 0.25)).toFixed(1)}px`);
        };
        const leave = () => { btn.style.removeProperty('--mx'); btn.style.removeProperty('--my'); };
        btn.addEventListener('pointermove', move);
        btn.addEventListener('pointerleave', leave);
        cleanups.push(() => { btn.removeEventListener('pointermove', move); btn.removeEventListener('pointerleave', leave); });
      }
    }

    return () => cleanups.forEach((c) => c());
  }, []);
  return null;
}
