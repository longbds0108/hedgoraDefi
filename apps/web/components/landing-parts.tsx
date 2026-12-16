'use client';

import Link from 'next/link';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useApp } from '@/lib/app-state';
import { ECOSYSTEM, NETWORKS, NETWORK_IDS, type NetworkId } from '@/lib/chain';
import { setSelectedNetwork, useNetworkStatus, useSelectedNetwork } from '@/lib/network';
import { LuminousCore } from './luminous-core';
import { IClose, IMenu, IMoon, ISun } from './icons';

export function ThemeToggle() {
  const { theme, toggleTheme } = useApp();
  return (
    <button className="icon-btn" onClick={toggleTheme} aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}>
      {theme === 'dark' ? <ISun size={18} /> : <IMoon size={18} />}
    </button>
  );
}

export function BrandMark({ compact = false }: { compact?: boolean }) {
  return (
    <span className="brand-mark">
      <img className="brand-mark-img" src="/brand/hedgora-mark.png" alt="" aria-hidden width={16} height={16} />
      {!compact && <span className="brand-text">HEDGORA</span>}
    </span>
  );
}

/** Arc logo with the network's live dot on its corner (green online, red offline, grey checking). */
function NetLogo({ state }: { state: 'online' | 'offline' | string }) {
  return (
    <span className="net-logo" aria-hidden>
      <img src="/eco/arc.png" alt="" width={16} height={16} />
      <span className={`status-dot ${state === 'online' ? 'is-monitoring' : state === 'offline' ? 'is-danger' : 'is-idle'}`} />
    </span>
  );
}

/** The selected Arc network: logo, name, and "offline" only when its public RPC does not answer. */
export function NetworkStatus({ variant = 'pill' }: { variant?: 'pill' | 'inline' }) {
  const id = useSelectedNetwork();
  const net = useNetworkStatus(id);
  return (
    <span className={variant === 'pill' ? 'net-status' : 'net-inline'}>
      <NetLogo state={net.state} />
      <span>{NETWORKS[id].label}</span>
      {net.state === 'offline' && <span className="t-danger" aria-live="polite">offline</span>}
    </span>
  );
}

function NetworkOption({ id, active, onPick }: { id: NetworkId; active: boolean; onPick: () => void }) {
  const st = useNetworkStatus(id);
  return (
    <button role="menuitemradio" aria-checked={active} className="net-option" onClick={onPick}>
      <NetLogo state={st.state} />
      <span className="net-option-name">{NETWORKS[id].label}</span>
      {st.state === 'offline' && <span className="net-option-state t-danger">offline</span>}
    </button>
  );
}

/** Network selector: the status pill opens both networks side by side, each with its own live heartbeat. */

export function NetworkSwitch() {
  const id = useSelectedNetwork();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', off); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', off); document.removeEventListener('keydown', esc); };
  }, [open]);
  return (
    <div className="net-switch" ref={ref} data-network={id}>
      <button className="net-switch-btn" aria-haspopup="menu" aria-expanded={open} aria-label={`Network: ${NETWORKS[id].label}. Change network`} onClick={() => setOpen((o) => !o)}>
        <NetworkStatus /><span className="net-caret" aria-hidden>▾</span>
      </button>
      {open && (
        <div className="net-menu" role="menu" aria-label="Choose network">
          {NETWORK_IDS.map((n) => <NetworkOption key={n} id={n} active={n === id} onPick={() => { setSelectedNetwork(n); setOpen(false); }} />)}
        </div>
      )}
    </div>
  );
}

const NAV = [
  ['Product', '/#product'], ['How it works', '/#system'], ['The app', '/#app'], ['Security', '/#security'], ['Docs', '/docs'],
] as const;

export function SiteNav() {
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
      <div className="landing-container inner">
        <Link href="/" aria-label="Hedgora home" className="site-logo-link"><img src="/brand/hedgora-logo.png" alt="Hedgora" className="site-logo" width={96} height={32} /></Link>
        <nav className="links" aria-label="Primary">
          {NAV.map(([l, h]) => <Link key={h} href={h}>{l}</Link>)}
        </nav>
        <div className="end">
          <span className="desktop-net"><NetworkSwitch /></span>
          <Link href="/home" className="luminous-button">Launch app</Link>
          <button className="icon-btn mobile-only" aria-label={open ? 'Close menu' : 'Open menu'} aria-expanded={open} aria-controls="mnav" onClick={() => setOpen((o) => !o)}>
            {open ? <IClose size={18} /> : <IMenu size={18} />}
          </button>
        </div>
      </div>
      {open && (
        <nav id="mnav" className="mobile-nav" aria-label="Mobile">
          {NAV.map(([l, h]) => <Link key={h} href={h} onClick={() => setOpen(false)}>{l}</Link>)}
          <div className="mobile-nav-foot"><NetworkSwitch /></div>
        </nav>
      )}
    </header>
  );
}

/* ---------------- Hero annotations ---------------- */

/** World-space anchors on the core (units match lib/core-scene). Labels are placed as fractions of the art box. */
/** Phones: one code per row, top to bottom, alternating sides, so no two codes share a row or cross. */
const PHONE_ROW: Record<string, number> = { POLICY_LAYER: -2, AUTO_REPAY: -1, RISK_ENGINE: 0, STABLE_RESERVE: 1, ONCHAIN_PROOF: 2 };

const ANNOTATIONS: { code: string; at: [number, number]; label: [number, number]; side: 'l' | 'r' }[] = [
  { code: 'POLICY_LAYER', at: [-1.22, 1.36], label: [0.03, 0.07], side: 'l' },
  { code: 'RISK_ENGINE', at: [-0.12, 0.06], label: [0.02, 0.53], side: 'l' },
  { code: 'ONCHAIN_PROOF', at: [-0.92, -1.42], label: [0.05, 0.82], side: 'l' },
  { code: 'AUTO_REPAY', at: [1.28, 1.02], label: [0.74, 0.1], side: 'r' },
  { code: 'STABLE_RESERVE', at: [1.22, -1.08], label: [0.76, 0.72], side: 'r' },
];

export function HeroArt() {
  const art = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [geo, setGeo] = useState<{ w: number; h: number; cx: number; cy: number; u: number; compact: boolean; phone: boolean } | null>(null);

  useLayoutEffect(() => {
    const a = art.current, s = stage.current;
    if (!a || !s) return;
    const measure = () => {
      const ra = a.getBoundingClientRect(), rs = s.getBoundingClientRect();
      if (!ra.width || !rs.width) return;
      // Camera: fov 32°, so half the shorter stage side spans tan(16°) × 8.6 ≈ 2.466 world units.
      const u = Math.min(rs.width, rs.height) / 2 / 2.466;
      // Same breakpoints as globals.css: below 1024px the descriptions go, below 768px the labels sit in rows.
      const compact = !window.matchMedia('(min-width: 1024px)').matches;
      const phone = !window.matchMedia('(min-width: 768px)').matches;
      setGeo({ w: ra.width, h: ra.height, cx: rs.left - ra.left + rs.width / 2, cy: rs.top - ra.top + rs.height / 2, u, compact, phone });
    };
    measure();
    const ro = new ResizeObserver(measure); ro.observe(a);
    return () => ro.disconnect();
  }, []);

  /** Where an annotation's inspection box sits. Phones use evenly spaced rows instead of points on the core. */
  const point = (a: (typeof ANNOTATIONS)[number]): [number, number] => {
    if (!geo) return [0, 0];
    if (geo.phone) {
      const gap = Math.min(64, (geo.h - 48) / 4);
      const spread = Math.min(geo.w / 2 - 36, 1.7 * geo.u);
      const x = a.code === 'RISK_ENGINE' ? geo.cx - 0.12 * geo.u : geo.cx + (a.side === 'l' ? -spread : spread);
      return [x, geo.cy + PHONE_ROW[a.code] * gap];
    }
    return [geo.cx + a.at[0] * geo.u, geo.cy - a.at[1] * geo.u];
  };

  return (
    <div className="hero-art" ref={art}>
      <LuminousCore ref={stage} variant="hero" />
      {geo && (
        <div className="annotations">
          <svg viewBox={`0 0 ${geo.w} ${geo.h}`} preserveAspectRatio="none">
            {ANNOTATIONS.map((a, i) => {
              const [px, py] = point(a);
              const lx = a.label[0] * geo.w + (a.side === 'l' ? 190 : -8), ly = a.label[1] * geo.h + 8;
              const ex = a.side === 'l' ? Math.max(lx + 24, px - 60) : Math.min(lx - 24, px + 60);
              // Phones and tablets: a short horizontal leader from the box to its code, the same draw-in as desktop.
              const dir = a.side === 'l' ? 1 : -1;
              const d = geo.compact
                ? `M${(px + dir * 11).toFixed(1)},${py.toFixed(1)} H${(px + dir * 30).toFixed(1)}`
                : `M${px.toFixed(1)},${py.toFixed(1)} L${ex.toFixed(1)},${ly.toFixed(1)} L${lx.toFixed(1)},${ly.toFixed(1)}`;
              const delay = { animationDelay: `${0.5 + i * 0.18}s` };
              return (
                <g key={a.code}>
                  <path className="annot-line" d={d} style={delay} />
                  <rect className="annot-box" x={px - 11} y={py - 11} width="22" height="22" style={delay} />
                  <path className="annot-cross" d={`M${px - 4},${py} h8 M${px},${py - 4} v8`} style={delay} />
                </g>
              );
            })}
          </svg>
          {ANNOTATIONS.map((a, i) => {
            const delay = `${0.9 + i * 0.18}s`;
            if (geo.compact) {
              // Phones and tablets: each code sits beside its inspection box, so the artwork keeps its annotations.
              const [px, py] = point(a);
              // Left-side codes start right of their leader; right-side codes end left of it.
              const pos = a.side === 'l' ? { left: px + 34, top: py - 8 } : { right: geo.w - px + 34, top: py - 8 };
              return (
                <div key={a.code} className="annot-label" data-side={a.side} style={{ ...pos, animationDelay: delay }}>
                  <span className="technical-label">[ {a.code} ]</span>
                </div>
              );
            }
            return (
              <div key={a.code} className="annot-label" data-side={a.side}
                style={{ left: a.label[0] * geo.w, top: a.label[1] * geo.h, animationDelay: delay }}>
                <span className="technical-label">[ {a.code} ]</span>
              </div>
            );
          })}
        </div>
      )}
      <span className="crosshair" style={{ left: '4%', top: '3%' }} />
      <span className="crosshair" style={{ right: '3%', bottom: '3%' }} />
    </div>
  );
}

/** Mobile replacement for leader-line annotations. */
export function AnnotationList() {
  return (
    <ul className="annot-list" aria-label="System components">
      {ANNOTATIONS.map((a) => <li key={a.code}><span className="technical-label">[ {a.code} ]</span></li>)}
    </ul>
  );
}

const STATUS = { testnet: 'Testnet', planned: 'Planned', unknown: 'Unverified', live: 'Live' } as const;

const STRIP_COPIES = 3; // enough copies to cover very wide screens while the track loops

/** One chip per integration: logo, name, role and its verified status. Details live on the Settings page and in the docs. */
function EcoCards() {
  return ECOSYSTEM.map((e) => (
    <li key={e.name} className="eco-card eco-chip">
      <img src={e.logo} alt="" width={32} height={32} />
      <span className="eco-name"><b>{e.name}</b><small>{e.role}</small></span>
      <span className={`eco-state state-${e.status}`}>{STATUS[e.status]}</span>
    </li>
  ));
}

/** Ecosystem ticker under the hero: slow, continuous, right to left. Pauses on hover; static with reduced motion. */
export function HeroStrip() {
  return (
    <div className="hero-strip" role="region" aria-label="Ecosystem and integration status">
      <div className="strip-track" style={{ ['--copies' as string]: STRIP_COPIES }}>
        {Array.from({ length: STRIP_COPIES }, (_, k) => (
          <ul key={k} className="strip-set" aria-hidden={k > 0 || undefined}><EcoCards /></ul>
        ))}
      </div>
    </div>
  );
}

/** `wordmark` adds the engraved Hedgora wordmark (landing page only). */
export function SiteFooter({ wordmark = false }: { wordmark?: boolean }) {
  return (
    <footer className="site-footer">
      <div className="landing-container">
        <div className="footer-grid">
          <div className="stack">
            <BrandMark />
            <p style={{ maxWidth: 320 }}>Loan protection on Arc: programmable risk policies and USDC or EURC reserves.</p>
          </div>
          <div><h4>System</h4><ul><li><Link href="/#product">Product</Link></li><li><Link href="/#app">The app</Link></li><li><Link href="/#status">Status</Link></li><li><Link href="/docs#architecture">Architecture</Link></li><li><Link href="/#security">Security</Link></li><li><Link href="/docs">Documentation</Link></li></ul></div>
          <div><h4>Application</h4><ul><li><Link href="/home">Home</Link></li><li><Link href="/protect">Protect</Link></li><li><Link href="/reserve">Reserve</Link></li><li><Link href="/simulator">Simulator</Link></li><li><Link href="/activity">Activity</Link></li></ul></div>
          <div><h4>Network</h4><ul><li><a href="https://docs.arc.io" target="_blank" rel="noreferrer">Arc docs ↗</a></li><li><a href={NETWORKS.mainnet.explorer} target="_blank" rel="noreferrer">Mainnet explorer ↗</a></li><li><a href={NETWORKS.testnet.explorer} target="_blank" rel="noreferrer">Testnet explorer ↗</a></li><li><a href={NETWORKS.testnet.funding.url} target="_blank" rel="noreferrer">Testnet faucet ↗</a></li></ul></div>
        </div>
        {wordmark && <p className="footer-wordmark" aria-hidden>hedgora</p>}
        <div className="footer-base">
          <span>Hedgora · unaudited</span>
        </div>
      </div>
    </footer>
  );
}
