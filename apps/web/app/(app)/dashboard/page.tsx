'use client';

import { PageHeader } from '@/components/app-shell';
import { SourceGate } from '@/components/source-gate';
import { IPlus, IWallet } from '@/components/icons';
import { useApp } from '@/lib/app-state';

export default function Dashboard() {
  const { source, net } = useApp();
  const why = net.deployed ? 'Not available in the app yet: the contracts are live, the app flow is not built.' : `Requires a deployed Hedgora contract on ${net.label}`;
  return (
    <div className="page-container">
      <PageHeader title="Portfolio overview"
        sub={source === 'live' ? `${net.label} · live reads` : 'Connect a wallet to load your portfolio'}
        actions={<>
          <button className="btn btn-secondary" disabled title={why}><IWallet size={16} />Deposit</button>
          <button className="btn btn-primary" disabled title={why}><IPlus size={16} />Create protection</button>
        </>} />
      <SourceGate what="your portfolio" />
    </div>
  );
}
