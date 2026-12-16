'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { shortAddr, useApp } from '@/lib/app-state';
import { explorerAddress } from '@/lib/chain';
import { fmtAmt } from '@/lib/risk';
import { BrandMark, NetworkStatus, NetworkSwitch } from './landing-parts';
import { ThemeToggle } from './theme-toggle';
import { Drawer } from './ui';
import { ICollapse, IActivityIcon, IAssistantIcon, IDashboardIcon, IMarketsIcon, IMenu, IPositionsIcon, IProtectionIcon, IReserveIcon, ISettingsIcon, ISimulatorIcon, IChevron, IChevronDown, ICopy, IExternal, IRefresh, IWallet } from './nav-icons';
import { IBolt, IList } from './icons';

/** Four places: Home, Protect, Activity, and More (everything else). Old routes redirect (next.config.mjs). Each has an icon, no numbers. */
type NavIcon = (p: { size?: number }) => ReactNode;
export const NAV_MAIN = [['/home', 'Home', IDashboardIcon], ['/protect', 'Protect', IProtectionIcon], ['/activity', 'Activity', IActivityIcon]] as const;
export const NAV_MORE = [
  ['/reserve', 'Reserve', IReserveIcon], ['/positions', 'Positions', IPositionsIcon], ['/simulator', 'Simulator', ISimulatorIcon], ['/markets', 'Markets', IMarketsIcon],
  ['/topup', 'Top up (CCTP)', IBolt], ['/assistant', 'Assistant', IAssistantIcon], ['/settings', 'Settings', ISettingsIcon], ['/docs', 'Docs', IList],
] as const;
export const NAV_GROUPS = [{ label: 'Main', items: NAV_MAIN }, { label: 'More', items: NAV_MORE }] as const;

function findCrumb(path: string) {
  for (const g of NAV_GROUPS) for (const [href, label] of g.items) if (path.startsWith(href)) return { group: g.label, label };
  return { group: 'App', label: '' };
}

function NavLink({ href, label, icon: Icon, onNavigate }: { href: string; label: string; icon: NavIcon; onNavigate?: () => void }) {
  const path = usePathname();
  return (
    <Link href={href} className="nav-item" aria-current={path.startsWith(href) ? 'page' : undefined} title={label} onClick={onNavigate}>
      <span className="nav-code" aria-hidden><Icon size={18} /></span><span className="nav-label">{label}</span>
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
        {NAV_MAIN.map(([href, label, icon]) => <NavLink key={href} href={href} label={label} icon={icon} onNavigate={onNavigate} />)}
        <button type="button" className="nav-item w-full" aria-expanded={open} aria-controls="nav-more" onClick={() => setOpen((o) => !o)}>
          <span className="nav-code" aria-hidden><IMenu size={18} /></span><span className="nav-label">More</span>
        </button>
      </div>
      {open && (
        <div className="nav-group" id="nav-more" aria-label="More">
          {NAV_MORE.map(([href, label, icon]) => <NavLink key={href} href={href} label={label} icon={icon} onNavigate={onNavigate} />)}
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

/** Quiet: a secondary button, used on Home where the page itself carries the one primary Connect action. */
/** hideWhenDisconnected: on pages whose content already offers the one Connect wallet button, the header omits its own. */
function WalletMenu({ hideWhenDisconnected = false }: { hideWhenDisconnected?: boolean }) {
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
    if (hideWhenDisconnected) return null;
    return (
      <button className="btn btn-primary btn-sm" onClick={connect} disabled={connecting} aria-busy={connecting}>
        <IWallet size={16} />{connecting ? 'Connecting…' : 'Connect wallet'}
      </button>
    );
  }
  return (
    <div className="relative" ref={ref}>
      {source === 'wrong-network' && (
        <button className="btn btn-danger-outline btn-sm mr-2" onClick={switchNetwork}>Wrong network · Switch</button>
      )}
      <button className="wallet-btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <img className="avatar" src="/brand/hedgora-mark.png" alt="" aria-hidden width={18} height={18} /><span className="wallet-address">{shortAddr(address)}</span><IChevronDown size={14} />
      </button>
      {open && (
        <div className="menu" role="menu">
          <div className="stack-sm menu-head">
            <span className="tiny muted">Connected wallet</span>
            <span className="wallet-address small break-all">{address}</span>
            {source === 'live' ? (
              <div className="kv tiny mt-1">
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
          <hr className="divider my-1" />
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
            <div className="technical-label mb-2">Network</div>
            <NetworkStatus variant="inline" />
          </div>
          <button className="nav-item w-full" onClick={toggle} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-pressed={collapsed}>
            <span className="nav-code" aria-hidden><ICollapse size={18} /></span><span className="nav-label">{collapsed ? 'Expand sidebar' : 'Collapse sidebar'}</span>
          </button>
        </div>
      </aside>
      <div className="app-main">
        <header className="app-topbar">
          <nav className="breadcrumb" aria-label="Breadcrumb">
            <span aria-current="page">{crumb.label}</span>
          </nav>
          <div className="topbar-actions">
            <span className="desktop-only"><NetworkSwitch /></span>
            <span className="desktop-only"><SourcePill /></span>
            <ThemeToggle />
            <WalletMenu hideWhenDisconnected={path === '/home' || path === '/protect'} />
          </div>
        </header>
        {walletError && <div className="page-container pb-0"><div className="notice notice-danger" role="alert">{walletError}</div></div>}
        <main className="flex-1" id="main">{children}</main>
        <footer className="app-footer">Hedgora · Unaudited</footer>
      </div>
      <BottomBar onMore={() => setMobileOpen(true)} />
      <Drawer open={mobileOpen} onClose={() => setMobileOpen(false)} title="Hedgora" side="left">
        <div className="drawer-nav"><NavList onNavigate={() => setMobileOpen(false)} moreOpen /><div className="sidebar-status drawer-nav-status"><NetworkSwitch /></div></div>
      </Drawer>
    </div>
  );
}

export function PageHeader({ title, sub, actions }: { title: string; sub?: ReactNode; actions?: ReactNode }) {
  const crumb = findCrumb(usePathname());
  return (
    <div className="page-header">
      <div><h1>{title}</h1>{sub && <p>{sub}</p>}</div>
      {actions && <div className="actions">{actions}</div>}
    </div>
  );
}
