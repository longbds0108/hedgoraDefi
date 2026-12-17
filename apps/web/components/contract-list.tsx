'use client';

import { useState } from 'react';
import { NETWORKS, explorerAddress } from '@/lib/chain';
import { ICheck, ICopy, IExternal } from './icons';

/** Copies `text` and says so on the button itself. */
export function CopyButton({ text, label, className = 'icon-btn' }: { text: string; label: string; className?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" className={className} aria-label={done ? 'Copied' : label} title={done ? 'Copied' : label}
      onClick={() => { navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }).catch(() => undefined); }}>
      {done ? <ICheck size={17} className="t-success" /> : <ICopy size={17} />}<span className="sr-only" role="status">{done ? 'Copied' : ''}</span>
    </button>
  );
}

/** Contracts with their role, address, copy and explorer link. Used on the landing page and in the docs. */
export function ContractList({ rows, network = 'testnet' }: { rows: readonly { name: string; address: string; role: string }[]; network?: 'testnet' | 'mainnet' }) {
  return (
    <ul className="contract-list">
      {rows.map((c) => (
        <li key={c.address}>
          <span><b>{c.name}</b><span className="tiny muted block">{c.role}</span></span>
          <span className="contract-addr"><code title={c.address}>{c.address.slice(0, 8)}…{c.address.slice(-6)}</code>
            <CopyButton text={c.address} label={`Copy the ${c.name} address`} />
            <a className="icon-btn" href={explorerAddress(NETWORKS[network], c.address)} target="_blank" rel="noreferrer" aria-label={`Open ${c.name} in the explorer`}><IExternal size={17} /></a></span>
        </li>
      ))}
    </ul>
  );
}
