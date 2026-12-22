'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { PageHeader } from '@/components/app-shell';
import { SettingsArt } from '@/components/art';
import { PageHero } from '@/components/page-intro';
import { TZ_KEY, fmtTok, savedTz, type Tz } from '@/components/hedgora-ui';
import { IBell, IBook, ICheck, IClock, ICode, ICopy, IExternal, ICog, IShield, ISun, IWallet } from '@/components/icons';
import { NetLogo } from '@/components/network-switch';
import { copyText, toast } from '@/components/toast';
import { EmptyState, IntegrationBadge, Kv, Notice } from '@/components/ui';
import { useApp } from '@/lib/app-state';
import { chainName } from '@/lib/chain-names';
import { limitCopy } from '@/lib/limit-rule';
import { CCTP_DOMAIN_ARC, ECOSYSTEM, NETWORKS, STABLES, VISIBLE_NETWORK_IDS, explorerAddress, type NetworkId } from '@/lib/chain';
import { fmtBlock, useNetworkStatus } from '@/lib/network';
import { usePortfolio } from '@/lib/portfolio';

const TABS = [
  ['general', 'General', <ICog key="i" size={18} />], ['appearance', 'Appearance', <ISun key="i" size={18} />], ['network', 'Wallet & Network', <IWallet key="i" size={18} />],
  ['security', 'Security', <IShield key="i" size={18} />], ['notifications', 'Notifications', <IBell key="i" size={18} />], ['developer', 'Developer', <ICode key="i" size={18} />],
] as const;
type Tab = (typeof TABS)[number][0];

export default function SettingsPage() {
  const [tab, setTab] = useState<Tab>('general');
  useEffect(() => { const h = window.location.hash.slice(1); if (TABS.some(([k]) => k === h)) setTab(h as Tab); }, []);
  const pick = (t: Tab) => { setTab(t); history.replaceState(null, '', `#${t}`); };
  const move = (e: React.KeyboardEvent) => {
    const d = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const i = (TABS.findIndex(([k]) => k === tab) + d + TABS.length) % TABS.length;
    pick(TABS[i][0]);
    document.getElementById(`tab-${TABS[i][0]}`)?.focus();
  };
  return (
    <div className="page-container">
      <PageHeader title="Settings" sub="Preferences are kept in this browser." />
      <PageHero id="settings-hero" title="Set Hedgora up your way" body="Time zone, theme and the network Hedgora reads. Nothing here sends a transaction." art={<SettingsArt />} />
      <div className="settings">
        <div className="settings-nav" role="tablist" aria-label="Settings sections" onKeyDown={move}>
          {TABS.map(([k, label, icon]) => <button key={k} id={`tab-${k}`} role="tab" aria-selected={tab === k} aria-controls="settings-panel" tabIndex={tab === k ? 0 : -1} onClick={() => pick(k)}>{icon}{label}</button>)}
        </div>
        <div id="settings-panel" role="tabpanel" aria-labelledby={`tab-${tab}`} className="stack">
          {tab === 'general' && <General />}
          {tab === 'appearance' && <Appearance />}
          {tab === 'network' && <WalletNetwork />}
          {tab === 'security' && <Security />}
          {tab === 'notifications' && (
            <section className="card"><EmptyState icon={<IBell />} title="Notifications are coming soon" body="Email, Telegram and webhook alerts will appear here once they can be delivered. Until then, check the dashboard or Activity." /></section>
          )}
          {tab === 'developer' && <Developer />}
        </div>
      </div>
    </div>
  );
}

function General() {
  const [tz, setTz] = useState<Tz>('local');
  useEffect(() => setTz(savedTz()), []);
  return (
    <section className="card">
      <h2 className="card-title">General</h2>
      <Row icon={<IBook size={20} />} title="Language" desc="English is the only language for now.">
        <select aria-label="Language" className="form-field field-w-sm" value="en" disabled><option value="en">English</option></select>
      </Row>
      <Row icon={<IClock size={20} />} title="Time zone" desc={`For dates in the app. ${limitCopy().sentence}`}>
        <select aria-label="Time zone" className="form-field field-w-sm" value={tz} onChange={(e) => { const v = e.target.value as Tz; setTz(v); localStorage.setItem(TZ_KEY, v); toast('Time zone saved'); }}>
          <option value="local">This device</option><option value="utc">UTC</option>
        </select>
      </Row>
    </section>
  );
}

function Appearance() {
  const { theme, toggleTheme } = useApp();
  return (
    <section className="card stack">
      <h2 className="card-title">Theme</h2>
      <div className="grid-2 gap-4" role="radiogroup" aria-label="Theme">
        {(['dark', 'light'] as const).map((t) => (
          <button key={t} type="button" role="radio" aria-checked={theme === t} className="option-card theme-card" onClick={() => { if (theme !== t) toggleTheme(); }}>
            <span className="theme-preview" data-theme={t} aria-hidden><i className="tp-side" /><i className="tp-a" /><i className="tp-b" /><i className="tp-c" /></span>
            <span className="between"><strong>{t === 'dark' ? 'Dark' : 'Light'}</strong>{theme === t && <ICheck size={18} className="t-primary" />}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

function WalletNetwork() {
  const { address, chainId, switchNetwork, net, network, setNetwork, walletNetwork } = useApp();
  return (
    <>
      <section className="card stack">
        <div><h2 className="card-title">Hedgora reads from</h2><div className="card-sub">Which network your loans and reserve are read from. Your wallet keeps its own network.</div></div>
        <div className="grid-2 gap-4" role="radiogroup" aria-label="Hedgora network">
          {VISIBLE_NETWORK_IDS.map((id) => <NetCard key={id} id={id} selected={network === id} onPick={() => setNetwork(id)} />)}
        </div>
      </section>
      <section className="card stack">
        <h2 className="card-title">Wallet</h2>
        {address ? <>
          <Kv items={[
            ['Address', <span key="a" className="row gap-2 justify-end"><span className="mono">{address.slice(0, 10)}…{address.slice(-6)}</span><button className="icon-btn is-sm" aria-label="Copy address" onClick={() => copyText(address, 'Address copied')}><ICopy size={16} /></button></span>],
            ['Wallet network', walletNetwork ? `${walletNetwork.label} (${chainId})` : chainName(chainId)],
            ['Matches Hedgora', chainId === net.chainId ? 'Yes' : `No, Hedgora reads ${net.label}`],
          ]} />
          {chainId !== net.chainId && <button className="btn btn-primary self-start" onClick={switchNetwork}>Switch wallet to {net.label}</button>}
        </> : <p className="muted small">No wallet connected.</p>}
      </section>
    </>
  );
}

function NetCard({ id, selected, onPick }: { id: NetworkId; selected: boolean; onPick: () => void }) {
  const n = NETWORKS[id];
  const st = useNetworkStatus(id);
  return (
    <button type="button" role="radio" aria-checked={selected} className="option-card" onClick={onPick}>
      <span className="between"><span className="row gap-2"><NetLogo id={id} /><strong>{n.label}</strong></span>{n.readOnly && <span className="badge">Read-only</span>}</span>
      <span className="value-sm">{st.state === 'online' ? `Block ${fmtBlock(st.block)}` : st.state === 'offline' ? 'Not reachable' : 'Connecting…'}</span>
      <span className="tiny muted">Chain {n.chainId}{st.latency !== null ? `, answers in ${st.latency} ms` : ''}</span>
    </button>
  );
}

function Security() {
  const { net, address } = useApp();
  const { data } = usePortfolio();
  const live = data?.policies.filter((p) => p.status === 'active' || p.status === 'paused');
  return (
    <>
      <section className="card stack">
        <div><h2 className="card-title">What this wallet has allowed</h2><div className="card-sub">{net.label}, read from the contracts</div></div>
        {!address ? <p className="muted small">Connect a wallet to see its permissions.</p> : (
          <Kv items={[
            ['Protection policies', data ? `${live!.length} live` : '…'],
            ...STABLES.map((s) => [`${s} the Reserve Vault may take`, data ? `${fmtTok(data.reserves[s].allowance, data.reserves[s].decimals, 2)} ${s}` : '…'] as [string, string]),
          ]} />
        )}
        <p className="small secondary">Hedgora asks for exact amounts only. To revoke a policy, open Protect Loan and stop the protection; to change a token approval, use your wallet.</p>
      </section>
      <section className="card stack">
        <h2 className="card-title">What others can do</h2>
        <ul className="list-check">
          <li><strong>Anyone</strong> may send a repayment you set up, only within the limits you signed and only once the trigger is reached.</li>
          <li><strong>The admin</strong> can pause new protection for at most 7 days at a time. Existing protection, stops and withdrawals keep working.</li>
          <li><strong>This app</strong> never shows or stores private keys or seed phrases.</li>
        </ul>
        <Notice tone="warning" title="The contracts are unaudited">No independent security review has been completed.</Notice>
      </section>
    </>
  );
}

function Developer() {
  const { net } = useApp();
  return (
    <>
      <section className="card stack">
        <h2 className="card-title">{net.label}</h2>
        <Kv items={[
          ['Chain ID', String(net.chainId)], ['RPC', <span key="r" className="mono">{net.rpc.replace('https://', '')}</span>],
          ['Explorer', <a key="e" className="link" href={net.explorer} target="_blank" rel="noreferrer">{net.explorer.replace('https://', '')}&nbsp;↗</a>],
          ['Gas token', 'USDC, the same balance as the ERC-20 interface'], ['CCTP domain', String(CCTP_DOMAIN_ARC)],
        ]} />
      </section>
      <section className="card stack">
        <h2 className="card-title">Addresses</h2>
        <div className="addr-list">
          {VISIBLE_NETWORK_IDS.map((id) => <Addr key={`pm-${id}`} net={id} label="ProtectionManager" a={NETWORKS[id].deployment.protectionManager} />)}
          {VISIBLE_NETWORK_IDS.map((id) => <Addr key={`rv-${id}`} net={id} label="ReserveVault" a={NETWORKS[id].deployment.reserveVault} />)}
          {(['USDC', 'EURC', 'cirBTC'] as const).map((t) => <Addr key={t} net={net.id} label={`${t}, ${net.tokens[t].decimals} decimals`} a={net.tokens[t].address} />)}
        </div>
      </section>
      <section className="card stack">
        <h2 className="card-title">Integration status</h2>
        <ul className="idle-list">
          {ECOSYSTEM.map((e) => <li key={e.name}><span className="row gap-3"><img src={e.logo} alt="" width={28} height={28} className="eco-logo" /><span><b className="fw-500">{e.name}</b><span className="tiny muted block">{e.note}</span></span></span><IntegrationBadge status={e.status} /></li>)}
        </ul>
      </section>
    </>
  );
}

function Addr({ net, label, a }: { net: NetworkId; label: string; a: string }) {
  const n = NETWORKS[net];
  return (
    <div className="addr-row">
      <span><b className="fw-500">{label}</b><span className="tiny muted block">{n.label}</span></span>
      {a ? <span className="row gap-1"><code>{a.slice(0, 10)}…{a.slice(-6)}</code>
        <button className="icon-btn is-sm" aria-label={`Copy the ${label} address on ${n.label}`} onClick={() => copyText(a, 'Address copied')}><ICopy size={16} /></button>
        <a className="icon-btn is-sm" aria-label={`Open ${label} on the ${n.label} explorer`} href={explorerAddress(n, a)} target="_blank" rel="noreferrer"><IExternal size={16} /></a></span>
        : <span className="muted small">Not deployed</span>}
    </div>
  );
}

function Row({ icon, title, desc, children }: { icon: ReactNode; title: string; desc: string; children: ReactNode }) {
  return <div className="settings-row"><span className="icon-tile" aria-hidden>{icon}</span><div><div className="fw-500">{title}</div><div className="small muted">{desc}</div></div>{children}</div>;
}
