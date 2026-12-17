'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { useApp } from '@/lib/app-state';
import { explorerAddress, notDeployedReason } from '@/lib/chain';
import { fmtTok } from './hedgora-ui';
import { Button, EmptyState, Kv, Notice } from './ui';
import { IAlert, ILayers, IRefresh, IWallet } from './icons';

/**
 * Decides what a page may show: wallet connect, network mismatch, or the honest live state.
 * There is no sample data: when nothing can be read from chain, the page says so.
 */
export function SourceGate({ live, what = 'your positions' }: { live?: ReactNode; what?: string }) {
  const { source, connect, connecting, hasProvider, switchNetwork, net, walletNetwork, setNetwork } = useApp();
  if (source === 'disconnected') {
    return (
      <div className="grid-main">
        <div className="card">
          <EmptyState icon={<IWallet />} title="Connect a wallet"
            body={<>Connect a wallet on {net.label} to load {what}. Nothing is shown until real on-chain data is read.{!hasProvider && <><br />No browser wallet was detected.</>}</>}
            action={<>
              <button className="btn btn-primary" onClick={connect} disabled={connecting} aria-busy={connecting}><IWallet size={17} />{connecting ? 'Connecting…' : 'Connect wallet'}</button>
              <Link className="btn btn-secondary" href="/simulator">Open simulator</Link>
            </>} />
        </div>
        <DeploymentCard />
      </div>
    );
  }
  if (source === 'wrong-network') {
    return (
      <div className="card">
        <EmptyState icon={<IAlert />} tone="warning" title="Wrong network"
          body={walletNetwork
            ? <>Hedgora is set to {net.label}, but your wallet is on {walletNetwork.label}. Switch either side; balances are only read when both match.</>
            : <>Hedgora is set to {net.label} (chain {net.chainId}). Switch networks in your wallet to continue. Nothing is read from other chains.</>}
          action={<>
            <button className="btn btn-primary" onClick={switchNetwork}>Switch wallet to {net.label}</button>
            {walletNetwork && <button className="btn btn-secondary" onClick={() => setNetwork(walletNetwork.id)}>Use {walletNetwork.label} in Hedgora</button>}
          </>} />
      </div>
    );
  }
  return <>{live ?? <NotDeployed what={what} />}</>;
}

/** Where Hedgora's own contracts stand on the selected network. */
function DeploymentCard() {
  const { net } = useApp();
  return (
    <div className="card stack-sm self-start">
      <h2 className="card-title mb-2">Hedgora on {net.label}</h2>
      <Kv items={[
        ['Protection Manager', net.deployment.protectionManager ? 'Configured' : 'Not deployed'],
        ['Reserve Vault', net.deployment.reserveVault ? 'Configured' : 'Not deployed'],
        ['Keeper', net.deployed ? 'Operator-run script · uptime not monitored' : 'None'],
      ]} />
      <p className="tiny muted mt-2">{net.deployed ? 'Addresses are configured; reads appear once your wallet is connected.' : notDeployedReason(net)}</p>
    </div>
  );
}

export function LiveWalletCard() {
  const { live, refresh, address, net } = useApp();
  const stale = live.status === 'error';
  return (
    <div className="card">
      <div className="card-header">
        <div><h2 className="card-title">Wallet on {net.label}</h2><div className="card-sub">Read directly from RPC at a fixed block</div></div>
        <Button variant="secondary" size="sm" onClick={refresh} loading={live.status === 'loading'} loadingLabel="Reading…"><IRefresh size={16} />Refresh</Button>
      </div>
      {live.status === 'loading' && live.usdc === null ? (
        <div className="stack-sm"><div className="skeleton-loader" /><div className="skeleton-loader" /><div className="skeleton-loader" /></div>
      ) : (
        <Kv items={[
          ['USDC · one balance, also pays gas', live.gas !== null ? `${fmtTok(live.gas, 18, 4)} USDC` : '—'],
          ['EURC', live.eurc !== null ? `${fmtTok(live.eurc, 18, 2)} EURC` : '—'],
          ['Block', live.block?.toString() ?? '—'],
          ['Read at', live.at ? new Date(live.at).toLocaleTimeString() : '—'],
          ['Token contracts', <span key="u" className="row-wrap gap-3 justify-end">
            <a className="link" href={explorerAddress(net, net.tokens.USDC.address)} target="_blank" rel="noreferrer">USDC&nbsp;↗</a>
            <a className="link" href={explorerAddress(net, net.tokens.EURC.address)} target="_blank" rel="noreferrer">EURC&nbsp;↗</a></span>],
        ]} />
      )}
      {live.status !== 'loading' && live.gas !== null && (
        <p className="tiny muted mt-3">On Arc, native USDC (18 dp, gas) and the ERC-20 interface (6 dp) are the same money, shown once here.</p>
      )}
      {stale && <div className="mt-3"><Notice tone="warning" role="alert" title="RPC unavailable, showing last values as stale">{live.error}</Notice></div>}
      {address && !net.realFunds && (live.gas === 0n || live.eurc === 0n) && <p className="tiny muted mt-3">No testnet {live.gas === 0n && live.eurc === 0n ? 'USDC or EURC' : live.gas === 0n ? 'USDC' : 'EURC'} yet? The <a className="link" href={net.funding.url} target="_blank" rel="noreferrer">Circle faucet&nbsp;↗</a> sends both on Arc Testnet.</p>}
    </div>
  );
}

export function NotDeployed({ what }: { what: string }) {
  const { net } = useApp();
  return (
    <div className="grid-main">
      <div className="card">
        {net.deployed ? (
          <EmptyState icon={<ILayers />} title={`Reading ${what} is not built yet`}
            body={<>Hedgora addresses are configured for {net.label}, but this screen does not read them yet. Nothing is shown in their place.</>}
            action={<Link className="btn btn-secondary" href="/simulator">Open simulator</Link>} />
        ) : (
          <EmptyState icon={<ILayers />} title="No Hedgora deployment found"
            body={<>{notDeployedReason(net)} Without a verified Protection Manager, Reserve Vault and lending adapter, {what} cannot be read. Nothing is shown in their place.</>}
            action={<Link className="btn btn-secondary" href="/simulator">Open simulator</Link>} />
        )}
      </div>
      <LiveWalletCard />
    </div>
  );
}
