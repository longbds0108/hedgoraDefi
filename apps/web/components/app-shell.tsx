'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { shortAddr, useApp } from '@/lib/app-state';
import { explorerAddress } from '@/lib/chain';
import { fmtAmt } from '@/lib/risk';
import { BrandMark, NetworkStatus, ThemeToggle } from './landing-parts';
import { CONTRACTS_DEPLOYED } from '@/lib/chain';
import { Drawer } from './ui';
import { IChevron, IChevronDown, ICopy, IExternal, IMenu, IRefresh, IWallet } from './nav-icons';

export const NAV_GROUPS = [
  { label: 'Overview', items: [['/dashboard', 'Dashboard', '01'], ['/markets', 'Markets', '02'], ['/positions', 'Positions', '03']] },
  { label: 'Protection', items: [['/protection', 'Protection', '04'], ['/reserve', 'Reserve', '05'], ['/simulator', 'Simulator', '06']] },
  { label: 'Intelligence', items: [['/assistant', 'Assistant', '07'], ['/activity', 'Activity', '08']] },
  { label: 'System', items: [['/settings', 'Settings', '09']] },
] as const;

function findCrumb(path: string) {
  for (const g of NAV_GROUPS) for (const [href, label, code] of g.items) if (path.startsWith(href)) return { group: g.label, label, code };
  return { group: 'App', label: '', code: '00' };
}

function NavList({ onNavigate }: { onNavigate?: () => void }) {
  const path = usePathname();
  return (
    <nav className="sidebar-nav" aria-label="App">
      {NAV_GROUPS.map((g) => (
        <div className="nav-group" key={g.label}>
          <div className="nav-group-label">{g.label}</div>
          {g.items.map(([href, label, code]) => (
            <Link key={href} href={href} className="nav-item" aria-current={path.startsWith(href) ? 'page' : undefined} title={label} onClick={onNavigate}>
              <span className="nav-code">{code}</span><span className="nav-label">{label}</span>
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
  if (source === 'live') return <span className="badge badge-info"><span className={`status-dot ${live.status === 'error' ? 'is-warning' : ''}`} />Wallet on Arc</span>;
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
                <div><dt>EURC (ERC-20)</dt><dd>{live.eurc !== null ? fmtAmt(live.eurc, 2) : '—'}</dd></div>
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
  useEffect(() => { setCollapsed(localStorage.getItem('hedgora:sidebar') === 'collapsed'); }, []);
  const toggle = () => setCollapsed((c) => { localStorage.setItem('hedgora:sidebar', c ? 'open' : 'collapsed'); return !c; });

  return (
    <div className="app-shell" data-collapsed={collapsed}>
      <aside className="app-sidebar" aria-label="Sidebar">
        <div className="sidebar-brand">
          <Link href="/" aria-label="Hedgora home"><BrandMark /></Link>
        </div>
        <NavList />
        <div className="sidebar-foot">
          <div className="sidebar-status">
            <div className="technical-label" style={{ marginBottom: 6 }}>System</div>
            <NetworkStatus variant="inline" />
            <div>Contracts · <span className={CONTRACTS_DEPLOYED ? 't-success' : 't-warning'}>{CONTRACTS_DEPLOYED ? 'deployed' : 'not deployed'}</span></div>
            <div>Keeper · <span className="t-warning">not running</span></div>
          </div>
          <button className="nav-item" style={{ width: '100%' }} onClick={toggle} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-pressed={collapsed}>
            <span className="nav-code">{collapsed ? '»' : '«'}</span><span className="nav-label">Collapse</span>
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
            <span className="desktop-only t-primary">{crumb.code}</span>
            {crumb.group !== crumb.label && <><span className="desktop-only">{crumb.group}</span><span className="desktop-only">/</span></>}
            <span aria-current="page">{crumb.label}</span>
          </nav>
          <div className="topbar-actions">
            <span className="desktop-only"><NetworkStatus /></span>
            <span className="desktop-only"><SourcePill /></span>
            <ThemeToggle />
            <WalletMenu />
          </div>
        </header>
        {walletError && <div className="page-container" style={{ paddingBottom: 0 }}><div className="notice notice-danger" role="alert">{walletError}</div></div>}
        <main id="main" style={{ flex: 1 }}>{children}</main>
      </div>
      <Drawer open={mobileOpen} onClose={() => setMobileOpen(false)} title="Hedgora" side="left">
        <div style={{ margin: '-24px -12px' }}><NavList onNavigate={() => setMobileOpen(false)} /><div className="sidebar-status" style={{ padding: '8px 22px' }}><NetworkStatus variant="inline" /></div></div>
      </Drawer>
    </div>
  );
}

export function PageHeader({ title, sub, actions }: { title: string; sub?: ReactNode; actions?: ReactNode }) {
  const crumb = findCrumb(usePathname());
  return (
    <div className="page-header">
      <div><span className="technical-label page-code">{crumb.code} · {crumb.group}</span><h1>{title}</h1>{sub && <p>{sub}</p>}</div>
      {actions && <div className="actions">{actions}</div>}
    </div>
  );
}
