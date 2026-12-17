'use client';

import { useState } from 'react';
import { NETWORKS, NETWORK_IDS, type NetworkId } from '@/lib/chain';
import { fmtBlock, setSelectedNetwork, useNetworkStatus, useSelectedNetwork } from '@/lib/network';
import { ICheck, IChevronDown } from './icons';
import { useDismiss } from './use-dismiss';

export function BrandMark({ compact = false }: { compact?: boolean }) {
  return (
    <span className="brand-mark">
      <img className="brand-mark-img" src="/brand/hedgora-mark.png" alt="" aria-hidden width={28} height={28} />
      {!compact && <span className="brand-text">Hedgora</span>}
    </span>
  );
}

/** Arc logo with the live state of that network's public RPC on its corner. */
export function NetLogo({ id }: { id: NetworkId }) {
  const { state } = useNetworkStatus(id);
  return (
    <span className="net-logo" aria-hidden>
      <img src="/eco/arc.png" alt="" width={20} height={20} />
      <span className={`status-dot ${state === 'online' ? '' : state === 'offline' ? 'is-danger' : 'is-idle'}`} />
    </span>
  );
}

function NetworkOption({ id, active, onPick }: { id: NetworkId; active: boolean; onPick: () => void }) {
  const st = useNetworkStatus(id);
  return (
    <button role="menuitemradio" aria-checked={active} className="net-option" onClick={onPick}>
      <NetLogo id={id} />
      <span className="net-option-name">{NETWORKS[id].label}<small>Chain {NETWORKS[id].chainId} · {st.state === 'online' ? `block ${fmtBlock(st.block)}` : st.state === 'offline' ? 'RPC not answering' : 'checking'}{NETWORKS[id].readOnly ? ' · read-only' : ''}</small></span>
      {active && <ICheck size={17} />}
    </button>
  );
}

/** The network Hedgora reads from. The wallet's own network is shown apart from it, in the wallet menu. */
export function NetworkSwitch() {
  const id = useSelectedNetwork();
  const st = useNetworkStatus(id);
  const [open, setOpen] = useState(false);
  const ref = useDismiss(open, () => setOpen(false));
  return (
    <div className="net-switch" ref={ref} data-network={id}>
      <button className="net-switch-btn" aria-haspopup="menu" aria-expanded={open} aria-label={`Network: ${NETWORKS[id].label}. Change network`} onClick={() => setOpen((o) => !o)}>
        <span className="net-status"><NetLogo id={id} /><span className="net-long">{NETWORKS[id].label}</span><span className="net-short">{NETWORKS[id].short}</span>
          {st.state === 'offline' && <span className="t-danger">offline</span>}<span className="net-caret" aria-hidden><IChevronDown size={15} /></span></span>
      </button>
      {open && (
        <div className="net-menu" role="menu" aria-label="Choose network">
          {NETWORK_IDS.map((n) => <NetworkOption key={n} id={n} active={n === id} onPick={() => { setSelectedNetwork(n); setOpen(false); }} />)}
        </div>
      )}
    </div>
  );
}
