'use client';

import { useEffect, useState } from 'react';
import { PageHeader } from '@/components/app-shell';
import { IntegrationBadge, Kv, Notice, Switch } from '@/components/ui';
import { useApp } from '@/lib/app-state';
import { CCTP_DOMAIN_ARC, ECOSYSTEM, NETWORKS, NETWORK_IDS, explorerAddress, notDeployedReason, type NetworkId } from '@/lib/chain';
import { fmtBlock, useNetworkStatus } from '@/lib/network';

const TABS = ['General', 'Wallet & Network', 'Security', 'Notifications', 'Developer'] as const;

export default function SettingsPage() {
  const [tab, setTab] = useState<(typeof TABS)[number]>('General');
  const { theme, toggleTheme, demo, setDemo, address, chainId, switchNetwork, source, net, network, setNetwork, walletNetwork } = useApp();
  const [tz, setTz] = useState('utc');
  useEffect(() => { setTz(localStorage.getItem('hedgora:tz') || 'utc'); }, []);

  return (
    <div className="page-container">
      <PageHeader title="Settings" sub="Preferences are stored in this browser. On-chain permissions always need a wallet signature." />
      <div className="tabs" role="tablist" aria-label="Settings sections">
        {TABS.map((t) => <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{t}</button>)}
      </div>

      {tab === 'General' && (
        <div className="card stack" role="tabpanel" style={{ maxWidth: 760 }}>
          <Row title="Dark theme" desc="Switch between dark and light semantic themes."><Switch checked={theme === 'dark'} onChange={toggleTheme} label="Dark theme" /></Row>
          <Row title="Demo mode" desc="Show clearly labelled simulated data from the blueprint example. Never mixed with live data."><Switch checked={demo} onChange={setDemo} label="Demo mode" /></Row>
          <Row title="Language" desc="Only English is available at the moment.">
            <select aria-label="Language" className="form-field" style={{ width: 180 }} value="en" disabled><option value="en">English</option></select>
          </Row>
          <Row title="Timezone" desc="Daily limits always use the UTC calendar day, whatever is shown here.">
            <select aria-label="Timezone" className="form-field" style={{ width: 180 }} value={tz} onChange={(e) => { setTz(e.target.value); localStorage.setItem('hedgora:tz', e.target.value); }}>
              <option value="utc">UTC</option><option value="local">Browser local time</option>
            </select>
          </Row>
        </div>
      )}

      {tab === 'Wallet & Network' && (
        <div className="grid-2" role="tabpanel">
          <div className="card stack">
            <div className="between"><div className="card-title">Network</div>
              <div className="segmented" role="radiogroup" aria-label="Hedgora network">
                {NETWORK_IDS.map((id) => <button key={id} role="radio" aria-checked={network === id} aria-pressed={network === id} onClick={() => setNetwork(id)}>{NETWORKS[id].short}</button>)}
              </div>
            </div>
            <Kv items={[
              ['Chain', `${net.label} (${net.chainId})`], ['RPC', net.rpc], ['Explorer', net.explorer.replace('https://', '')],
              ['Gas', 'USDC, the same balance as the ERC-20 interface'], ['USDC ERC-20', `${net.tokens.USDC.address.slice(0, 6)}… (6 decimals)`],
              ['EURC ERC-20', `${net.tokens.EURC.address.slice(0, 6)}…${net.tokens.EURC.address.slice(-4)} (6 decimals)`],
              ['cirBTC', `${net.tokens.cirBTC.address.slice(0, 6)}…${net.tokens.cirBTC.address.slice(-4)} (8 decimals)`], ['CCTP domain', String(CCTP_DOMAIN_ARC)],
            ]} />
            {net.realFunds && <Notice tone="warning" title="Mainnet · real funds">Hedgora reads balances only. Its contracts are not deployed or audited on mainnet.</Notice>}
            <p className="tiny muted">Tokens read on-chain and contracts checked for bytecode on 2026-12-04. RPCs can be overridden with NEXT_PUBLIC_ARC_RPC_URL and NEXT_PUBLIC_ARC_MAINNET_RPC_URL.</p>
          </div>
          <div className="stack-lg">
          <div className="card stack">
            <div className="card-title">Both networks, live</div>
            <div className="grid-2" style={{ gap: 12 }}>{NETWORK_IDS.map((id) => <NetHeartbeat key={id} id={id} selected={network === id} />)}</div>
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

      {tab === 'Security' && (
        <div className="card stack" role="tabpanel" style={{ maxWidth: 760 }}>
          <Notice tone="warning" title="Nothing to manage yet">{notDeployedReason(net)} Policy authorisations and token allowances will appear here, each with a revoke action that requires your signature.</Notice>
          <Kv items={[['Policy authorisations', 'None on-chain'], ['USDC / EURC allowance to ReserveVault', 'None (no vault address)'], ['Keeper permissions', 'Bounded executeProtection only, by design']]} />
          <p className="tiny muted">Hedgora never shows or stores private keys, seed phrases or RPC secrets.</p>
        </div>
      )}

      {tab === 'Notifications' && (
        <div className="card" role="tabpanel" style={{ maxWidth: 760 }}>
          <Notice tone="neutral" title="No notification channels are active">Email, Telegram and webhook alerts are planned. They will only appear here once delivery actually works, so you never rely on an alert that cannot arrive.</Notice>
        </div>
      )}

      {tab === 'Developer' && (
        <div className="grid-2" role="tabpanel">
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
      )}
    </div>
  );
}

function Row({ title, desc, children }: { title: string; desc: string; children: React.ReactNode }) {
  return (
    <div className="between" style={{ padding: '6px 0', borderBottom: '1px dashed var(--border)', flexWrap: 'wrap' }}>
      <div><div style={{ fontWeight: 500 }}>{title}</div><div className="small muted">{desc}</div></div>
      {children}
    </div>
  );
}

function NetHeartbeat({ id, selected }: { id: NetworkId; selected: boolean }) {
  const n = NETWORKS[id];
  const st = useNetworkStatus(id);
  return (
    <div className="inset stack-sm" data-selected={selected}>
      <div className="between small"><span className="row" style={{ gap: 8 }}><span className={`status-dot ${st.state === 'online' ? 'is-monitoring' : st.state === 'offline' ? 'is-danger' : 'is-idle'}`} />{n.label}</span>{selected && <span className="badge badge-accent">Selected</span>}</div>
      <div className="mono" style={{ fontSize: 20 }}>{st.state === 'online' ? `#${fmtBlock(st.block)}` : st.state === 'offline' ? 'Unreachable' : '…'}</div>
      <div className="tiny muted">Chain {n.chainId} · {st.latency !== null ? `${st.latency} ms` : 'no response yet'} · {n.realFunds ? 'real funds' : 'test funds'}</div>
    </div>
  );
}
