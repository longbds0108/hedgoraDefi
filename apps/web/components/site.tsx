'use client';

/** Header and footer of the docs. No wallet code here: the public pages must not load wagmi. The landing has its own (components/landing/parts.tsx). */
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { NETWORKS } from '@/lib/chain';
import { IClose, IMenu, IMoon, ISun } from './icons';
import { BrandMark, NetworkSwitch } from './network-switch';

const NAV = [['Product', '/#product'], ['How it works', '/#system'], ['The app', '/#app'], ['Security', '/#security'], ['Docs', '/docs']] as const;

/** Same stored choice as the app's theme switch. */
function SiteTheme() {
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  useEffect(() => { setTheme(document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'); }, []);
  const next = theme === 'dark' ? 'light' : 'dark';
  return (
    <button type="button" className="icon-btn" aria-label={`Switch to ${next} theme`} title={`Switch to ${next} theme`}
      onClick={() => { document.documentElement.dataset.theme = next; try { localStorage.setItem('hedgora:theme', next); } catch { /* private mode: the choice lasts for this page */ } setTheme(next); }}>
      {theme === 'dark' ? <ISun size={19} /> : <IMoon size={19} />}
    </button>
  );
}

export function SiteNav({ docs }: { docs?: boolean }) {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 8);
    on(); window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [open]);
  return (
    <header className="site-nav" data-scrolled={scrolled || open}>
      <div className={`site-container${docs ? ' is-wide' : ''} site-nav-in`}>
        <Link href="/" aria-label="Hedgora home" className="site-brand"><BrandMark /></Link>
        <nav className="site-links" aria-label="Primary">{NAV.map(([l, h]) => <Link key={h} href={h} aria-current={docs && h === '/docs' ? 'page' : undefined}>{l}</Link>)}</nav>
        <div className="site-end">
          <span className="site-net"><NetworkSwitch /></span>
          <SiteTheme />
          <Link prefetch={false} href="/home" className="btn btn-primary">Launch app</Link>
          <button className="icon-btn site-menu-btn" aria-label={open ? 'Close menu' : 'Open menu'} aria-expanded={open} aria-controls="site-menu" onClick={() => setOpen((o) => !o)}>{open ? <IClose size={20} /> : <IMenu size={20} />}</button>
        </div>
      </div>
      {open && (
        <nav id="site-menu" className="site-menu" aria-label="Mobile">
          {NAV.map(([l, h]) => <Link key={h} href={h} onClick={() => setOpen(false)}>{l}</Link>)}
          <NetworkSwitch />
        </nav>
      )}
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="site-container">
        <div className="footer-grid">
          <div><BrandMark /><p>Loan protection on Arc, with rules you set and a USDC or EURC reserve you own.</p></div>
          <div><h2>App</h2><ul>
            <li><Link prefetch={false} href="/home">Dashboard</Link></li><li><Link prefetch={false} href="/protect">Protect a loan</Link></li><li><Link prefetch={false} href="/markets">Markets</Link></li><li><Link prefetch={false} href="/simulator">Risk simulator</Link></li>
          </ul></div>
          <div><h2>Learn</h2><ul>
            <li><Link href="/docs">Documentation</Link></li><li><Link href="/docs#architecture">Architecture</Link></li><li><Link href="/docs#addresses">Contract addresses</Link></li><li><Link href="/docs#security">Security model</Link></li>
          </ul></div>
          <div><h2>Network</h2><ul>
            <li><a href="https://docs.arc.io" target="_blank" rel="noreferrer">Arc docs&nbsp;↗</a></li><li><a href={NETWORKS.testnet.explorer} target="_blank" rel="noreferrer">Testnet explorer&nbsp;↗</a></li><li><a href={NETWORKS.mainnet.explorer} target="_blank" rel="noreferrer">Mainnet explorer&nbsp;↗</a></li><li><a href={NETWORKS.testnet.funding.url} target="_blank" rel="noreferrer">Testnet faucet&nbsp;↗</a></li>
          </ul></div>
        </div>
        <div className="footer-base"><span>Hedgora · Unaudited · Built on Arc</span><span>Built with Next.js, wagmi and RainbowKit</span></div>
      </div>
    </footer>
  );
}
