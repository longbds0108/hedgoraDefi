'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { shortAddr, useApp } from '@/lib/app-state';
import { explorerAddress, networkByChainId } from '@/lib/chain';
import { fmtBlock, useNetworkStatus } from '@/lib/network';
import { fmtTok } from './hedgora-ui';
import { BrandMark, NetworkSwitch } from './network-switch';
import { ThemeToggle } from './theme-toggle';
import { Toaster, copyText } from './toast';
import { TxFloat } from './tx-float';
import { Drawer, Kv, Notice } from './ui';
import { useDismiss } from './use-dismiss';
import {
  IBook, IBridge, IChevronDown, ICog, ICollapse, ICopy, IExternal, IFlask, IGrid, ILayers, IMarkets, IMenu, IPulse, IRefresh, IShield, ISpark, ISwitch, IVault, IWallet, IClose,
} from './icons';

type NavIcon = (p: { size?: number }) => ReactNode;
type NavEntry = readonly [href: string, label: string, icon: NavIcon];
/** Every page, in four groups; nothing is hidden behind a "More" entry on desktop. */
const NAV: readonly { label: string; items: readonly NavEntry[] }[] = [
  { label: 'Overview', items: [['/home', 'Dashboard', IGrid], ['/markets', 'Markets', IMarkets]] },
  { label: 'Management', items: [['/positions', 'My Positions', ILayers], ['/protect', 'Protect Loan', IShield], ['/reserve', 'Reserve Vault', IVault], ['/topup', 'Top Up', IBridge]] },
  { label: 'Tools', items: [['/simulator', 'Risk Simulator', IFlask], ['/assistant', 'AI Assistant', ISpark], ['/activity', 'Activity', IPulse]] },
  { label: 'System', items: [['/docs', 'Documentation', IBook], ['/settings', 'Settings', ICog]] },
];
/** Phones: the four places used most; Menu opens the full list. */
const TABS: readonly NavEntry[] = [['/home', 'Home', IGrid], ['/protect', 'Protect', IShield], ['/positions', 'Positions', ILayers], ['/activity', 'Activity', IPulse]];

function findCrumb(path: string) {
  for (const g of NAV) for (const [href, label] of g.items) if (path.startsWith(href)) return { group: g.label, label };
  return null;
}

function NavList({ onNavigate }: { onNavigate?: () => void }) {
  const path = usePathname();
  return (
    <nav className="sidebar-nav" aria-label="App">
      {NAV.map((g) => (
        <div key={g.label} className="nav-group" role="group" aria-label={g.label}>
          <span className="nav-group-label" aria-hidden>{g.label}</span>
          {g.items.map(([href, label, Icon]) => (
            <Link key={href} href={href} className="nav-item" aria-label={label} aria-current={path.startsWith(href) ? 'page' : undefined} onClick={onNavigate}
              prefetch={href === '/docs' ? false : undefined}>
              <Icon size={19} /><span className="nav-label">{label}</span><span className="nav-tip" aria-hidden>{label}</span>
            </Link>
          ))}
        </div>
      ))}
    </nav>
  );
}

function BottomBar({ onMenu, menuOpen }: { onMenu: () => void; menuOpen: boolean }) {
  const path = usePathname();
  const inTabs = TABS.some(([h]) => path.startsWith(h));
  return (
    <nav className="bottom-nav" aria-label="App sections">
      {TABS.map(([href, label, Icon]) => (
        <Link key={href} href={href} aria-current={path.startsWith(href) ? 'page' : undefined}><Icon size={21} />{label}</Link>
      ))}
      <button type="button" onClick={onMenu} aria-expanded={menuOpen} aria-current={inTabs ? undefined : 'page'}><IMenu size={21} />Menu</button>
    </nav>
  );
}

/** What the selected network's public RPC answered last. Nothing here is a claim about the keeper or the contracts. */
function SystemStatus() {
  const { net } = useApp();
  const st = useNetworkStatus(net.id);
  return (
    <div className="sys-status">
      <div><span>{net.label} RPC</span><b><span className={`status-dot ${st.state === 'online' ? '' : st.state === 'offline' ? 'is-danger' : 'is-idle'}`} />{st.state === 'online' ? 'Online' : st.state === 'offline' ? 'Offline' : 'Checking'}</b></div>
      <div><span>Latest block</span><b className="num">{fmtBlock(st.block)}</b></div>
    </div>
  );
}

/** Pages that open with their own introduction and Connect wallet button (components/page-intro.tsx). */
const INTRO_PAGES = new Set(['/home', '/protect', '/positions', '/reserve', '/activity']);
/** hideWhenDisconnected: on pages whose content already offers the one Connect wallet button, the header omits its own. */
function WalletMenu({ hideWhenDisconnected = false }: { hideWhenDisconnected?: boolean }) {
  const { address, chainId, connect, connecting, disconnect, source, switchNetwork, live, refresh, net } = useApp();
  const [open, setOpen] = useState(false);
  const ref = useDismiss(open, () => setOpen(false));

  if (!address) {
    if (hideWhenDisconnected) return null;
    return (
      <button className="btn btn-primary btn-sm" onClick={connect} disabled={connecting} aria-busy={connecting}>
        <IWallet size={17} />{connecting ? 'Connecting…' : 'Connect wallet'}
      </button>
    );
  }
  const wrong = source === 'wrong-network';
  const walletNet = networkByChainId(chainId)?.label ?? `Chain ${chainId ?? 'unknown'}`;
  return (
    <div className="relative row gap-2" ref={ref}>
      {wrong && <span className="desktop-only"><button className="btn btn-danger-outline btn-sm" onClick={switchNetwork}>Wrong network · Switch</button></span>}
      <button className="wallet-btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="avatar" aria-hidden>{wrong && <span className="status-dot is-warning" />}</span><span className="wallet-address">{shortAddr(address)}</span><IChevronDown size={15} />
      </button>
      {open && (
        <div className="menu" role="menu">
          <div className="menu-head">
            <span className="wallet-address small break-all">{address}</span>
            <Kv items={[
              ['Wallet network', <span key="w" className={wrong ? 't-warning' : undefined}>{walletNet}</span>],
              ['Hedgora reads', net.label],
              ...(source === 'live' ? [
                ['USDC, also pays gas', live.gas !== null ? fmtTok(live.gas, 18, 4) : '—'],
                ['EURC', live.eurc !== null ? fmtTok(live.eurc, 18, 2) : '—'],
              ] as [string, string][] : []),
            ]} />
            {live.status === 'error' && <span className="tiny t-warning">Balances could not be refreshed; the last read is shown.</span>}
          </div>
          <hr className="divider" />
          {wrong && <button role="menuitem" className="menu-item" onClick={switchNetwork}><ISwitch size={17} />Switch wallet to {net.label}</button>}
          <button role="menuitem" className="menu-item" onClick={() => { copyText(address, 'Address copied'); setOpen(false); }}><ICopy size={17} />Copy address</button>
          <a role="menuitem" className="menu-item" href={explorerAddress(net, address)} target="_blank" rel="noreferrer"><IExternal size={17} />View on explorer</a>
          {source === 'live' && <button role="menuitem" className="menu-item" onClick={refresh}><IRefresh size={17} />Refresh balances</button>}
          <button role="menuitem" className="menu-item t-danger" onClick={() => { disconnect(); setOpen(false); }}><IClose size={17} />Disconnect</button>
        </div>
      )}
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const crumb = findCrumb(path);
  const { walletError, source, net, switchNetwork } = useApp();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  useEffect(() => { setCollapsed(localStorage.getItem('hedgora:sidebar') === 'collapsed'); }, []);
  const toggle = () => setCollapsed((c) => { localStorage.setItem('hedgora:sidebar', c ? 'open' : 'collapsed'); return !c; });

  return (
    <div className="app-shell" data-collapsed={collapsed}>
      <aside className="app-sidebar" aria-label="Sidebar">
        <div className="sidebar-brand"><Link href="/" aria-label="Hedgora home page"><BrandMark /></Link></div>
        <NavList />
        <div className="sidebar-foot">
          <SystemStatus />
          <button className="nav-item collapse-btn" onClick={toggle} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-pressed={collapsed}>
            <ICollapse size={19} /><span className="nav-label">Collapse</span><span className="nav-tip" aria-hidden>Expand</span>
          </button>
        </div>
      </aside>
      <div className="app-main">
        <header className="app-topbar">
          <Link href="/" className="topbar-brand" aria-label="Hedgora home page"><BrandMark compact /></Link>
          {crumb && <nav className="breadcrumb" aria-label="Breadcrumb"><ol><li>{crumb.group}</li><li aria-current="page">{crumb.label}</li></ol></nav>}
          <div className="topbar-actions">
            <NetworkSwitch />
            <ThemeToggle />
            <WalletMenu hideWhenDisconnected={INTRO_PAGES.has(path) || (path === '/topup' && !net.realFunds && !net.readOnly)} />
          </div>
        </header>
        {walletError && <div className="page-container pb-0"><Notice tone="danger" role="alert">{walletError}</Notice></div>}
        <main id="main">{children}</main>
        <footer className="app-footer">
          <span>Hedgora · Unaudited</span>
          <span className="row gap-4"><Link href="/docs" prefetch={false}>Documentation</Link><Link href="/" prefetch={false}>About</Link></span>
        </footer>
      </div>
      <BottomBar onMenu={() => setMobileOpen(true)} menuOpen={mobileOpen} />
      <Drawer open={mobileOpen} onClose={() => setMobileOpen(false)} title={<BrandMark />} side="left">
        <NavList onNavigate={() => setMobileOpen(false)} />
        <SystemStatus />
        {source === 'wrong-network' && <button className="btn btn-secondary" onClick={switchNetwork}>Switch wallet to {net.label}</button>}
      </Drawer>
      <TxFloat />
      <Toaster />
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
