'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { shortAddr, useApp } from '@/lib/app-state';
import { explorerAddress } from '@/lib/chain';
import { fmtAmt } from '@/lib/risk';
import { ThemeToggle } from './landing-parts';
import { Drawer } from './ui';
import {
  IActivityIcon, IAssistantIcon, IChevron, IChevronDown, ICollapse, ICopy, IDashboardIcon, IExternal, ILogo, IMarketsIcon,
  IMenu, IPositionsIcon, IProtectionIcon, IRefresh, IReserveIcon, ISettingsIcon, ISimulatorIcon, IWallet,
} from './nav-icons';

export const NAV_GROUPS = [
  { label: 'Overview', items: [['/dashboard', 'Dashboard', IDashboardIcon], ['/markets', 'Markets', IMarketsIcon], ['/positions', 'Positions', IPositionsIcon]] },
  { label: 'Protection', items: [['/protection', 'Protection', IProtectionIcon], ['/reserve', 'Reserve', IReserveIcon], ['/simulator', 'Simulator', ISimulatorIcon]] },
  { label: 'Intelligence', items: [['/assistant', 'Assistant', IAssistantIcon], ['/activity', 'Activity', IActivityIcon]] },
  { label: 'System', items: [['/settings', 'Settings', ISettingsIcon]] },
] as const;

function findCrumb(path: string) {
  for (const g of NAV_GROUPS) for (const [href, label] of g.items) if (path.startsWith(href)) return { group: g.label, label };
  return { group: 'App', label: '' };
}

function NavList({ onNavigate }: { onNavigate?: () => void }) {
  const path = usePathname();
  return (
    <nav className="sidebar-nav" aria-label="App">
      {NAV_GROUPS.map((g) => (
        <div className="nav-group" key={g.label}>
          <div className="nav-group-label">{g.label}</div>
          {g.items.map(([href, label, Icon]) => (
            <Link key={href} href={href} className="nav-item" aria-current={path.startsWith(href) ? 'page' : undefined} title={label} onClick={onNavigate}>
              <Icon size={18} /><span className="nav-label">{label}</span>
            </Link>
          ))}
        </div>
      ))}
    </nav>
  );
}

function SourcePill() {
  const { source, live } = useApp();
  if (source === 'demo') return <span className="badge badge-demo">Demo data</span>;
  if (source === 'live') return <span className="badge badge-info"><span className={`status-dot ${live.status === 'error' ? 'is-warning' : ''}`} />Arc Testnet</span>;
  return null;
}

function WalletMenu() {
  const { address, connect, connecting, disconnect, source, switchNetwork, live, refresh, demo, setDemo } = useApp();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const on = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', on); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', on); document.removeEventListener('keydown', key); };
  }, [open]);

  if (!address) {
    return (
      <button className="btn btn-primary btn-sm" onClick={connect} disabled={connecting} aria-busy={connecting}>
        <IWallet size={16} />{connecting ? 'Connecting…' : 'Connect wallet'}
      </button>
    );
  }
  return (
    <div style={{ position: 'relative' }} ref={ref}>
      {source === 'wrong-network' && !demo && (
        <button className="btn btn-danger-outline btn-sm" onClick={switchNetwork} style={{ marginRight: 8 }}>Wrong network · Switch</button>
      )}
      <button className="wallet-btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="avatar" aria-hidden /><span className="wallet-address">{shortAddr(address)}</span><IChevronDown size={14} />
      </button>
      {open && (
        <div className="menu" role="menu">
          <div style={{ padding: '8px 10px 12px' }} className="stack-sm">
            <span className="tiny muted">Connected wallet</span>
            <span className="wallet-address small" style={{ wordBreak: 'break-all' }}>{address}</span>
            {source === 'live' || (demo && live.status !== 'idle') ? (
              <div className="kv tiny" style={{ marginTop: 4 }}>
                <div><dt>USDC (ERC-20)</dt><dd>{live.usdc !== null ? fmtAmt(live.usdc, 2) : '—'}</dd></div>
                <div><dt>Gas (native USDC)</dt><dd>{live.gas !== null ? fmtAmt(live.gas, 4) : '—'}</dd></div>
                <div><dt>Block</dt><dd>{live.block?.toString() ?? '—'}{live.status === 'error' && <span className="t-warning"> · stale</span>}</dd></div>
              </div>
            ) : <span className="tiny t-warning">Not on Arc Testnet. Balances are not read.</span>}
          </div>
          <hr className="divider" />
          <button role="menuitem" className="menu-item" onClick={() => { navigator.clipboard?.writeText(address); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>
            <ICopy size={16} />{copied ? 'Copied' : 'Copy address'}
          </button>
          <a role="menuitem" className="menu-item" href={explorerAddress(address)} target="_blank" rel="noreferrer"><IExternal size={16} />View on explorer</a>
          {source === 'live' && <button role="menuitem" className="menu-item" onClick={refresh}><IRefresh size={16} />Refresh balances</button>}
          {source === 'wrong-network' && <button role="menuitem" className="menu-item" onClick={switchNetwork}><IChevron size={16} />Switch to Arc Testnet</button>}
          {demo && <button role="menuitem" className="menu-item" onClick={() => { setDemo(false); setOpen(false); }}><IChevron size={16} />Exit demo mode</button>}
          <hr className="divider" style={{ margin: '6px 0' }} />
          <button role="menuitem" className="menu-item t-danger" onClick={() => { disconnect(); setOpen(false); }}>Disconnect</button>
        </div>
      )}
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const crumb = findCrumb(path);
  const { demo, setDemo, walletError } = useApp();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  useEffect(() => { setCollapsed(localStorage.getItem('arcshield:sidebar') === 'collapsed'); }, []);
  const toggle = () => setCollapsed((c) => { localStorage.setItem('arcshield:sidebar', c ? 'open' : 'collapsed'); return !c; });

  return (
    <div className="app-shell" data-collapsed={collapsed}>
      <aside className="app-sidebar" aria-label="Sidebar">
        <div className="sidebar-brand">
          <Link href="/" className="brand-mark" aria-label="ArcShield home"><ILogo /><span className="brand-text">ArcShield</span></Link>
        </div>
        <NavList />
        <div className="sidebar-foot">
          <button className="nav-item" style={{ width: '100%' }} onClick={toggle} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-pressed={collapsed}>
            <ICollapse size={18} /><span className="nav-label">Collapse</span>
          </button>
        </div>
      </aside>
      <div className="app-main">
        {demo && (
          <div className="demo-banner" role="status">
            <strong style={{ fontFamily: 'var(--font-data)', letterSpacing: '0.08em' }}>DEMO MODE</strong>
            <span>Simulated data from the blueprint example. No transactions are sent and nothing is on-chain.</span>
            <button className="link" onClick={() => setDemo(false)} style={{ color: 'inherit', textDecoration: 'underline' }}>Exit demo</button>
          </div>
        )}
        <header className="app-topbar">
          <button className="icon-btn mobile-only" onClick={() => setMobileOpen(true)} aria-label="Open navigation"><IMenu /></button>
          <nav className="breadcrumb" aria-label="Breadcrumb">
            {crumb.group !== crumb.label && <><span className="desktop-only">{crumb.group}</span><IChevron size={14} className="desktop-only" /></>}
            <span aria-current="page">{crumb.label}</span>
          </nav>
          <div className="topbar-actions">
            <span className="desktop-only"><SourcePill /></span>
            <ThemeToggle />
            <WalletMenu />
          </div>
        </header>
        {walletError && <div className="page-container" style={{ paddingBottom: 0 }}><div className="notice notice-danger" role="alert">{walletError}</div></div>}
        <main id="main" style={{ flex: 1 }}>{children}</main>
      </div>
      <Drawer open={mobileOpen} onClose={() => setMobileOpen(false)} title="ArcShield" side="left">
        <div style={{ margin: '-24px -12px' }}><NavList onNavigate={() => setMobileOpen(false)} /></div>
      </Drawer>
    </div>
  );
}

export function PageHeader({ title, sub, actions }: { title: string; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="page-header">
      <div><h1>{title}</h1>{sub && <p>{sub}</p>}</div>
      {actions && <div className="actions">{actions}</div>}
    </div>
  );
}
