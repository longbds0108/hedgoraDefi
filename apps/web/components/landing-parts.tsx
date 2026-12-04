'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useApp } from '@/lib/app-state';
import { HfLineChart } from './charts';
import { Drawer } from './ui';
import { ILogo, IMenu, IMoon, ISun, IArrowRight } from './icons';

const NAV = [
  ['Product', '#product'], ['How it works', '#how'], ['Architecture', '#architecture'], ['Security', '#security'], ['FAQ', '#faq'],
] as const;

export function ThemeToggle() {
  const { theme, toggleTheme } = useApp();
  return (
    <button className="icon-btn" onClick={toggleTheme} aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}>
      {theme === 'dark' ? <ISun /> : <IMoon />}
    </button>
  );
}

export function SiteNav() {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 8);
    on(); window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
  return (
    <header className="site-nav" data-scrolled={scrolled}>
      <div className="landing-container inner">
        <Link href="/" className="brand-mark" aria-label="ArcShield home"><ILogo /> ArcShield</Link>
        <nav className="links" aria-label="Primary">{NAV.map(([l, h]) => <a key={h} href={h}>{l}</a>)}</nav>
        <div className="end">
          <ThemeToggle />
          <Link href="/dashboard" className="btn btn-primary btn-sm">Launch App</Link>
          <button className="icon-btn mobile-only" aria-label="Open menu" aria-expanded={open} onClick={() => setOpen(true)}><IMenu /></button>
        </div>
      </div>
      <Drawer open={open} onClose={() => setOpen(false)} title="ArcShield">
        <nav aria-label="Mobile" className="stack-sm">
          {NAV.map(([l, h]) => <a key={h} href={h} className="nav-item" onClick={() => setOpen(false)}>{l}</a>)}
          <Link href="/dashboard" className="btn btn-primary" style={{ marginTop: 12 }}>Launch App</Link>
        </nav>
      </Drawer>
    </header>
  );
}

/** Hero visual — illustrative scenario from Blueprint §4. HF = 0.1 × price × 0.80 / debt. */
const PRICES = [80000, 78500, 77000, 74000, 71000, 68000, 65000, 62000, 60000];
const k = (p: number) => `$${(p / 1000).toFixed(p % 1000 ? 1 : 0)}k`;
const pre = PRICES.map((p) => ({ x: k(p), y: (0.1 * p * 0.8) / 4000 }));
const post = [60000, 60800, 61500, 61000].map((p) => ({ x: k(p), y: (0.1 * p * 0.8) / 3000 }));
const HERO_SERIES = [...pre, ...post];

export function HeroVisual() {
  return (
    <div className="card stack" style={{ borderRadius: 16, boxShadow: 'var(--shadow)' }}>
      <div className="between" style={{ flexWrap: 'wrap' }}>
        <div className="row">
          <span className="token-icon" style={{ background: '#f7931a' }}>₿</span>
          <div><div style={{ fontWeight: 600 }}>cirBTC / USDC</div><div className="tiny muted mono">Policy · trigger 1.30 · target 1.60</div></div>
        </div>
        <span className="badge badge-demo">Illustrative simulation</span>
      </div>
      <HfLineChart data={HERO_SERIES} trigger={1.3} target={1.6} yMin={1.0} yMax={1.8} height={230}
        events={[{ index: PRICES.length, label: 'auto-repay 1,000 USDC' }]}
        caption="Illustrative: health factor falls from 1.60 to 1.20 as BTC drops from $80,000 to $60,000, then an automatic 1,000 USDC repayment restores it to 1.60." />
      <div className="grid-3" style={{ gap: 10 }}>
        {[
          ['Health factor', '1.20', '1.60'],
          ['Debt (USDC)', '4,000', '3,000'],
          ['Reserve (USDC)', '1,500', '500'],
        ].map(([l, a, b]) => (
          <div key={l} className="inset" style={{ padding: '10px 12px' }}>
            <div className="tiny muted">{l}</div>
            <div className="mono small" style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
              <span className="muted">{a}</span><IArrowRight size={12} /><span>{b}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
