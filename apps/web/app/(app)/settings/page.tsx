'use client';

import { useEffect, useState } from 'react';
import { PageHeader } from '@/components/app-shell';
import { IntegrationBadge, Kv, Notice, Switch } from '@/components/ui';
import { useApp } from '@/lib/app-state';
import { CCTP_DOMAIN_ARC, ECOSYSTEM, NETWORKS, NETWORK_IDS, explorerAddress, type NetworkId } from '@/lib/chain';
import { fmtBlock, useNetworkStatus } from '@/lib/network';

const TABS = ['Network', 'Appearance', 'About'] as const;

export default function SettingsPage() {
  const [tab, setTab] = useState<(typeof TABS)[number]>('Network');
  const { theme, toggleTheme, address, chainId, switchNetwork, source, net, network, setNetwork, walletNetwork } = useApp();
  const [tz, setTz] = useState('utc');
  useEffect(() => { setTz(localStorage.getItem('hedgora:tz') || 'utc'); }, []);

  return (
    <div className="page-container">
      <PageHeader title="Settings" sub="Preferences are stored in this browser. On-chain permissions always need a wallet signature." />
      <div className="tabs" role="tablist" aria-label="Settings sections">
        {TABS.map((t) => <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{t}</button>)}
      </div>

      {tab === 'Appearance' && (
        <div className="card stack panel-narrow" role="tabpanel">
          <Row title="Dark theme" desc="Switch between dark and light semantic themes."><Switch checked={theme === 'dark'} onChange={toggleTheme} label="Dark theme" /></Row>
          <Row title="Language" desc="Only English is available at the moment.">
            <select aria-label="Language" className="form-field field-w-sm" value="en" disabled><option value="en">English</option></select>
          </Row>
          <Row title="Timezone" desc="Daily limits always use the UTC calendar day, whatever is shown here.">
            <select aria-label="Timezone" className="form-field field-w-sm" value={tz} onChange={(e) => { setTz(e.target.value); localStorage.setItem('hedgora:tz', e.target.value); }}>
              <option value="utc">UTC</option><option value="local">Browser local time</option>
            </select>
          </Row>
        </div>
      )}

      {tab === 'Network' && (
        <div className="grid-2" role="tabpanel">
          <div className="card stack">
            <div className="between"><div className="card-title">Network</div>
              <div className="segmented" role="radiogroup" aria-label="Hedgora network">
                {NETWORK_IDS.map((id) => <button key={id} role="radio" aria-checked={network === id} aria-pressed={network === id} onClick={() => setNetwork(id)}>{NETWORKS[id].short}{id === 'mainnet' ? ' · Read-only' : ''}</button>)}
              </div>
            </div>
            <Kv items={[
              ['Chain', `${net.label} (${net.chainId})`], ['RPC', net.rpc], ['Explorer', net.explorer.replace('https://', '')],
              ['Gas', 'USDC, the same balance as the ERC-20 interface'], ['USDC ERC-20', `${net.tokens.USDC.address.slice(0, 6)}… (6 decimals)`],
              ['EURC ERC-20', `${net.tokens.EURC.address.slice(0, 6)}…${net.tokens.EURC.address.slice(-4)} (6 decimals)`],
              ['cirBTC', `${net.tokens.cirBTC.address.slice(0, 6)}…${net.tokens.cirBTC.address.slice(-4)} (8 decimals)`], ['CCTP domain', String(CCTP_DOMAIN_ARC)],
            ]} />
            <p className="tiny muted">Tokens read on-chain and contracts checked for bytecode on 2026-12-04. RPCs can be overridden with NEXT_PUBLIC_ARC_RPC_URL and NEXT_PUBLIC_ARC_MAINNET_RPC_URL.</p>
          </div>
          <div className="stack-lg">
          <div className="card stack">
            <div className="card-title">Both networks, live</div>
            <div className="grid-2 gap-3">{NETWORK_IDS.map((id) => <NetHeartbeat key={id} id={id} selected={network === id} />)}</div>
            <p className="tiny muted">Each network is polled on its own, side by side. Switching only changes which one Hedgora reads your wallet from.</p>
          </div>
          <div className="card stack">
            <div className="card-title">Wallet</div>
            {address ? <>
              <Kv items={[['Address', <a key="a" className="link mono" href={explorerAddress(net, address)} target="_blank" rel="noreferrer">{address.slice(0, 10)}…{address.slice(-6)} ↗</a>], ['Wallet chain', walletNetwork ? `${walletNetwork.label} (${chainId})` : String(chainId)], ['Status', source === 'wrong-network' ? `Does not match ${net.label}` : net.label]]} />
              {chainId !== net.chainId && <button className="btn btn-primary" onClick={switchNetwork}>Switch wallet to {net.label}</button>}
            </> : <p className="muted small">No wallet connected.</p>}
          </div>
          </div>
        </div>
      )}

      {tab === 'About' && (
        <div className="stack" role="tabpanel" aria-label="About">
        <div className="card stack panel-narrow">
          <div className="card-title">Security</div>
          <Kv items={[['Policy authorisations', 'None on-chain'], ['USDC / EURC allowance to ReserveVault', 'None (no vault address)'], ['Keeper permissions', 'Bounded executeProtection only, by design']]} />
          <p className="tiny muted">Hedgora never shows or stores private keys, seed phrases or RPC secrets.</p>
        </div>


              <div className="card panel-narrow">
          <div className="card-title">Notifications</div>
          <Notice tone="neutral" title="No notification channels are active">Email, Telegram and webhook alerts are planned. They will only appear here once delivery actually works, so you never rely on an alert that cannot arrive.</Notice>
        </div>

              <div className="grid-2">
          <div className="card stack">
            <div className="card-title">Contracts</div>
            <Kv items={[
              ...NETWORK_IDS.flatMap((id) => [
                [`ProtectionManager · ${NETWORKS[id].short}`, NETWORKS[id].deployment.protectionManager || 'Not deployed'],
                [`ReserveVault · ${NETWORKS[id].short}`, NETWORKS[id].deployment.reserveVault || 'Not deployed'],
              ] as [string, string][]),
              ['ABI version', net.deployed ? 'v0.1' : 'None, interface is a design draft'], ['Environment', `${net.label} selected · frontend only`],
            ]} />
          </div>
          <div className="card stack">
            <div className="card-title">Integration status</div>
            <div className="stack-sm">
              {ECOSYSTEM.map((e) => <div key={e.name} className="between small"><span>{e.name} <span className="muted">· {e.note}</span></span><IntegrationBadge status={e.status} /></div>)}
            </div>
          </div>
        </div>
        </div>
      )}
    </div>
  );
}

function Row({ title, desc, children }: { title: string; desc: string; children: React.ReactNode }) {
  return (
    <div className="between settings-row">
      <div><div className="fw-500">{title}</div><div className="small muted">{desc}</div></div>
      {children}
    </div>
  );
}

function NetHeartbeat({ id, selected }: { id: NetworkId; selected: boolean }) {
  const n = NETWORKS[id];
  const st = useNetworkStatus(id);
  return (
    <div className="inset stack-sm" data-selected={selected}>
      <div className="between small"><span className="row gap-2"><span className={`status-dot ${st.state === 'online' ? 'is-monitoring' : st.state === 'offline' ? 'is-danger' : 'is-idle'}`} />{n.label}</span>{selected && <span className="badge badge-accent">Selected</span>}</div>
      <div className="mono fs-xl">{st.state === 'online' ? `#${fmtBlock(st.block)}` : st.state === 'offline' ? 'Unreachable' : '…'}</div>
      <div className="tiny muted">Chain {n.chainId} · {st.latency !== null ? `${st.latency} ms` : 'no response yet'} · {n.realFunds ? 'real funds' : 'test funds'}</div>
    </div>
  );
}
