'use client';

import { useState } from 'react';
import { NETWORKS, explorerAddress, explorerTx } from '@/lib/chain';
import { IExternal } from './icons';
import { CORE_CONTRACTS, PROOF_TX, REPO } from './landing-proof-data';

type Row = { name: string; address: string; role: string };

const repoFile = (path: string) => `${REPO}/blob/main/${path}`;
const short = (hash: string) => `${hash.slice(0, 10)}…`;

function TxLink({ hash }: { hash: string }) {
  return (
    <a className="proof-tx link" href={explorerTx(NETWORKS.testnet, hash)} target="_blank" rel="noreferrer" aria-label={`Transaction ${hash} on the Arc Testnet explorer`}>
      {short(hash)}<IExternal size={12} />
    </a>
  );
}

/** Two loans with the same price path: one protected, one not. Each step is what the chain recorded. */
export function ProofV4() {
  return (
    <div className="proof">
      <div className="proof-grid">
        <article className="proof-col is-protected">
          <header><span className="technical-label">Protected</span><span className="proof-sub">USDC loan, policy #1</span></header>
          <ol className="proof-steps">
            <li><span className="proof-hf">HF 1.60</span><span>Start.</span></li>
            <li><span className="proof-hf">HF 1.15</span><span>Keeper repays 2.25 after 3 s. HF 1.4154. <TxLink hash={PROOF_TX.protected1} /></span></li>
            <li><span className="proof-hf">HF 1.1692</span><span>Price falls again to 1.1692. Keeper repays 2.25, 2 s after the 60 s cooldown. HF <b>1.52</b>. <TxLink hash={PROOF_TX.protected2} /></span></li>
            <li><span className="proof-hf">NotLiquidatable</span><span>Liquidation call reverts.</span></li>
          </ol>
        </article>
        <article className="proof-col">
          <header><span className="technical-label">Unprotected</span><span className="proof-sub">USDC loan, no policy</span></header>
          <ol className="proof-steps">
            <li><span className="proof-hf">HF 1.60</span><span>Start.</span></li>
            <li><span className="proof-hf">HF 1.15</span><span>Price falls. No action.</span></li>
            <li><span className="proof-hf">HF 0.95</span><span>Liquidated, 6.00 repaid. <TxLink hash={PROOF_TX.unprotected} /></span></li>
          </ol>
        </article>
      </div>
      <dl className="proof-bench">
        <div><dt>Automatic repayments</dt><dd><b>12 of 12</b> by the hosted keeper · p50 2 s, p95 3 s</dd></div>
        <div><dt>Without the keeper</dt><dd><b>5 of 5</b> by a wallet with no role · p50 1 s</dd></div>
      </dl>
      <p className="proof-caption">
        Run on Hedgora’s test market on Arc Testnet. <a className="link" href={repoFile('bench/results/2026-12-10-v4/summary.md')} target="_blank" rel="noreferrer">Benchmark summary</a>
        {' · '}<a className="link" href={repoFile('bench/results/2026-12-10/proof-v4.md')} target="_blank" rel="noreferrer">Full record: proof-v4.md</a>
      </p>
    </div>
  );
}

export function CopyAddress({ address }: { address: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" className="btn btn-secondary btn-sm" aria-label={`Copy ${address}`}
      onClick={() => { navigator.clipboard?.writeText(address).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }).catch(() => undefined); }}>
      {done ? 'Copied' : 'Copy'}
    </button>
  );
}

/** Contract cards: name, role, shortened address, copy and explorer link. Used on the landing page and in the docs. */
export function AddressCards({ rows, network = 'testnet' }: { rows: readonly Row[]; network?: 'testnet' | 'mainnet' }) {
  const net = NETWORKS[network];
  return (
    <ul className="contract-list">
      {rows.map((c) => (
        <li key={c.address} className="contract">
          <div className="contract-head">
            <span className="contract-name">{c.name}</span>
            <span className="badge badge-success">Source-verified</span>
          </div>
          <p className="contract-role">{c.role}</p>
          <code className="contract-address" title={c.address}>{c.address.slice(0, 10)}…{c.address.slice(-6)}</code>
          <div className="contract-actions">
            <CopyAddress address={c.address} />
            <a className="btn btn-ghost btn-sm" href={explorerAddress(net, c.address)} target="_blank" rel="noreferrer">Explorer <IExternal size={12} /></a>
          </div>
        </li>
      ))}
    </ul>
  );
}

export function ContractsBlock() {
  return (
    <div className="contracts">
      <AddressCards rows={CORE_CONTRACTS} />
      <p className="tiny muted mt-3">
        Arc Testnet, deploy block 76,541,139. <a className="link" href="/docs#addresses">All addresses in the docs</a> · <a className="link" href={repoFile('contracts/deployments/arc-testnet.json')} target="_blank" rel="noreferrer">deployment manifest</a>
      </p>
    </div>
  );
}
