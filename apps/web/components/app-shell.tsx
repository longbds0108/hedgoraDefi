'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { shortAddr, useApp } from '@/lib/app-state';
import { explorerAddress } from '@/lib/chain';
import { fmtAmt } from '@/lib/risk';
import { BrandMark, NetworkStatus, NetworkSwitch, ThemeToggle } from './landing-parts';
import { Drawer } from './ui';
import { IChevron, IChevronDown, ICopy, IExternal, IRefresh, IWallet } from './nav-icons';

/** Four places: Home, Protect, Activity, and More (everything else). Old routes redirect (next.config.mjs). */
export const NAV_MAIN = [['/home', 'Home', '01'], ['/protect', 'Protect', '02'], ['/activity', 'Activity', '03']] as const;
export const NAV_MORE = [
  ['/reserve', 'Reserve', '04'], ['/positions', 'Positions', '05'], ['/simulator', 'Simulator', '06'], ['/markets', 'Markets', '07'],
  ['/topup', 'Top up (CCTP)', '08'], ['/assistant', 'Assistant', '09'], ['/settings', 'Settings', '10'], ['/docs', 'Docs', '11'],
] as const;
export const NAV_GROUPS = [{ label: 'Main', items: NAV_MAIN }, { label: 'More', items: NAV_MORE }] as const;

function findCrumb(path: string) {
  for (const g of NAV_GROUPS) for (const [href, label, code] of g.items) if (path.startsWith(href)) return { group: g.label, label, code };
  return { group: 'App', label: '', code: '00' };
}

function NavLink({ href, label, code, onNavigate }: { href: string; label: string; code: string; onNavigate?: () => void }) {
  const path = usePathname();
  return (
    <Link href={href} className="nav-item" aria-current={path.startsWith(href) ? 'page' : undefined} title={label} onClick={onNavigate}>
      <span className="nav-code">{code}</span><span className="nav-label">{label}</span>
    </Link>
  );
}

function NavList({ onNavigate, moreOpen }: { onNavigate?: () => void; moreOpen?: boolean }) {
  const path = usePathname();
  const inMore = NAV_MORE.some(([h]) => path.startsWith(h));
  const [open, setOpen] = useState(!!moreOpen || inMore);
  useEffect(() => { if (inMore) setOpen(true); }, [inMore]);
  return (
    <nav className="sidebar-nav" aria-label="App">
      <div className="nav-group">
        {NAV_MAIN.map(([href, label, code]) => <NavLink key={href} href={href} label={label} code={code} onNavigate={onNavigate} />)}
        <button type="button" className="nav-item" aria-expanded={open} onClick={() => setOpen((o) => !o)} style={{ width: '100%' }}>
          <span className="nav-code">{open ? '−' : '+'}</span><span className="nav-label">More</span>
        </button>
      </div>
      {open && (
        <div className="nav-group" aria-label="More">
          {NAV_MORE.map(([href, label, code]) => <NavLink key={href} href={href} label={label} code={code} onNavigate={onNavigate} />)}
        </div>
      )}
    </nav>
  );
}

/** Phones: the same four places as a bar at the bottom; More opens the full list. */
function BottomBar({ onMore }: { onMore: () => void }) {
  const path = usePathname();
  const inMore = NAV_MORE.some(([h]) => path.startsWith(h));
  return (
    <nav className="bottom-nav" aria-label="App sections">
      {NAV_MAIN.map(([href, label]) => (
        <Link key={href} href={href} aria-current={path.startsWith(href) ? 'page' : undefined}>{label}</Link>
      ))}
      <button type="button" onClick={onMore} aria-current={inMore ? 'page' : undefined}>More</button>
    </nav>
  );
}

function SourcePill() {
  const { source, live } = useApp();
  if (source === 'live') return <span className="badge badge-info"><span className={`status-dot ${live.status === 'error' ? 'is-warning' : ''}`} />Wallet on Arc</span>;
  return null;
}

function WalletMenu() {
  const { address, connect, connecting, disconnect, source, switchNetwork, live, refresh, net } = useApp();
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
      {source === 'wrong-network' && (
        <button className="btn btn-danger-outline btn-sm" onClick={switchNetwork} style={{ marginRight: 8 }}>Wrong network · Switch</button>
      )}
      <button className="wallet-btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <img className="avatar" src="/brand/hedgora-mark.png" alt="" aria-hidden width={18} height={18} /><span className="wallet-address">{shortAddr(address)}</span><IChevronDown size={14} />
      </button>
      {open && (
        <div className="menu" role="menu">
          <div style={{ padding: '8px 10px 12px' }} className="stack-sm">
            <span className="tiny muted">Connected wallet</span>
            <span className="wallet-address small" style={{ wordBreak: 'break-all' }}>{address}</span>
            {source === 'live' ? (
              <div className="kv tiny" style={{ marginTop: 4 }}>
                <div><dt>USDC · also pays gas</dt><dd>{live.gas !== null ? fmtAmt(live.gas, 4) : '—'}</dd></div>
                <div><dt>EURC</dt><dd>{live.eurc !== null ? fmtAmt(live.eurc, 2) : '—'}</dd></div>
                <div><dt>Block</dt><dd>{live.block?.toString() ?? '—'}{live.status === 'error' && <span className="t-warning"> · stale</span>}</dd></div>
              </div>
            ) : <span className="tiny t-warning">Not on {net.label}. Balances are not read.</span>}
          </div>
          <hr className="divider" />
          <button role="menuitem" className="menu-item" onClick={() => { navigator.clipboard?.writeText(address); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>
            <ICopy size={16} />{copied ? 'Copied' : 'Copy address'}
          </button>
          <a role="menuitem" className="menu-item" href={explorerAddress(net, address)} target="_blank" rel="noreferrer"><IExternal size={16} />View on explorer</a>
          {source === 'live' && <button role="menuitem" className="menu-item" onClick={refresh}><IRefresh size={16} />Refresh balances</button>}
          {source === 'wrong-network' && <button role="menuitem" className="menu-item" onClick={switchNetwork}><IChevron size={16} />Switch wallet to {net.label}</button>}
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
  const { walletError } = useApp();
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
          </div>
          <button className="nav-item" style={{ width: '100%' }} onClick={toggle} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-pressed={collapsed}>
            <span className="nav-code">{collapsed ? '»' : '«'}</span><span className="nav-label">Collapse</span>
          </button>
        </div>
      </aside>
      <div className="app-main">
        <header className="app-topbar">
          <nav className="breadcrumb" aria-label="Breadcrumb">
            <span className="desktop-only t-primary">{crumb.code}</span>
            {crumb.group !== crumb.label && <><span className="desktop-only">{crumb.group}</span><span className="desktop-only">/</span></>}
            <span aria-current="page">{crumb.label}</span>
          </nav>
          <div className="topbar-actions">
            <span className="desktop-only"><NetworkSwitch /></span>
            <span className="desktop-only"><SourcePill /></span>
            <ThemeToggle />
            <WalletMenu />
          </div>
        </header>
        {walletError && <div className="page-container" style={{ paddingBottom: 0 }}><div className="notice notice-danger" role="alert">{walletError}</div></div>}
        <main id="main" style={{ flex: 1 }}>{children}</main>
      </div>
      <BottomBar onMore={() => setMobileOpen(true)} />
      <Drawer open={mobileOpen} onClose={() => setMobileOpen(false)} title="Hedgora" side="left">
        <div style={{ margin: '-24px -12px' }}><NavList onNavigate={() => setMobileOpen(false)} moreOpen /><div className="sidebar-status" style={{ padding: '8px 22px' }}><NetworkSwitch /></div></div>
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
