'use client';

import { useEffect } from 'react';

/** Sections marked data-reveal rise in once. Without JavaScript or with reduced motion they are simply there. */
export function RevealOnScroll() {
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const root = document.documentElement;
    const items = Array.from(document.querySelectorAll<HTMLElement>('[data-reveal]'));
    for (const el of items) if (el.getBoundingClientRect().top < window.innerHeight) el.classList.add('is-in');
    root.classList.add('reveal-on');
    const io = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target); } }, { rootMargin: '0px 0px -8% 0px' });
    items.forEach((el) => io.observe(el));
    return () => { io.disconnect(); root.classList.remove('reveal-on'); };
  }, []);
  return null;
}
