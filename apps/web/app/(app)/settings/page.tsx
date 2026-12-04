'use client';

import { useEffect, useState } from 'react';
import { PageHeader } from '@/components/app-shell';
import { IntegrationBadge, Kv, Notice, Switch } from '@/components/ui';
import { useApp } from '@/lib/app-state';
import { ARC_TESTNET_ID, CCTP_DOMAIN_ARC, CONTRACTS_DEPLOYED, DEPLOYMENT, ECOSYSTEM, EURC_ERC20, EXPLORER, NOT_DEPLOYED_REASON, USDC_ERC20, arcTestnet, explorerAddress } from '@/lib/chain';

const TABS = ['General', 'Wallet & Network', 'Security', 'Notifications', 'Developer'] as const;

export default function SettingsPage() {
  const [tab, setTab] = useState<(typeof TABS)[number]>('General');
  const { theme, toggleTheme, demo, setDemo, address, chainId, switchNetwork, source } = useApp();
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
            <div className="card-title">Network</div>
            <Kv items={[
              ['Chain', `${arcTestnet.name} (${ARC_TESTNET_ID})`], ['RPC', arcTestnet.rpcUrls.default.http[0]], ['Explorer', EXPLORER],
              ['Gas token', 'USDC (native, 18 decimals)'], ['USDC ERC-20', `${USDC_ERC20.address.slice(0, 6)}… (6 decimals)`],
              ['EURC ERC-20', `${EURC_ERC20.address.slice(0, 6)}…${EURC_ERC20.address.slice(-4)} (6 decimals)`], ['CCTP domain', String(CCTP_DOMAIN_ARC)],
            ]} />
            <p className="tiny muted">Verified against docs.arc.io on 2026-12-04. RPC can be overridden with NEXT_PUBLIC_ARC_RPC_URL.</p>
          </div>
          <div className="card stack">
            <div className="card-title">Wallet</div>
            {address ? <>
              <Kv items={[['Address', <a key="a" className="link mono" href={explorerAddress(address)} target="_blank" rel="noreferrer">{address.slice(0, 10)}…{address.slice(-6)} ↗</a>], ['Connected chain', String(chainId)], ['Status', source === 'wrong-network' ? 'Wrong network' : 'Arc Testnet']]} />
              {chainId !== ARC_TESTNET_ID && <button className="btn btn-primary" onClick={switchNetwork}>Switch to Arc Testnet</button>}
            </> : <p className="muted small">No wallet connected.</p>}
          </div>
        </div>
      )}

      {tab === 'Security' && (
        <div className="card stack" role="tabpanel" style={{ maxWidth: 760 }}>
          <Notice tone="warning" title="Nothing to manage yet">{NOT_DEPLOYED_REASON} Policy authorisations and token allowances will appear here, each with a revoke action that requires your signature.</Notice>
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
              ['ProtectionManager', DEPLOYMENT.protectionManager || 'Not deployed'], ['ReserveVault', DEPLOYMENT.reserveVault || 'Not deployed'],
              ['ABI version', CONTRACTS_DEPLOYED ? 'v0.1' : 'None, interface is a design draft'], ['Environment', 'Arc Testnet · frontend only'],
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
