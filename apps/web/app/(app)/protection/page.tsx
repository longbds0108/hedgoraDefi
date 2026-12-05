'use client';

import { PageHeader } from '@/components/app-shell';
import { SourceGate } from '@/components/source-gate';
import { IPlus } from '@/components/icons';
import { useApp } from '@/lib/app-state';

export default function ProtectionPage() {
  const { net } = useApp();
  return (
    <div className="page-container">
      <PageHeader title="Protection" sub="Create and manage bounded auto-repay policies. Every limit is enforced on-chain."
        actions={<button className="btn btn-primary" disabled title={net.deployed ? 'Not available in the app yet' : `Requires a deployed Protection Manager on ${net.label}`}><IPlus size={16} />Create policy</button>} />
      <p className="tiny muted" style={{ marginTop: -12 }}>{net.deployed
        ? `Contracts are live on ${net.label} (unaudited). Creating a policy from the app is not available yet.`
        : `Create policy is unavailable: no verified Hedgora deployment on ${net.label}.`}</p>
      <SourceGate what="your protection policies" />
    </div>
  );
}
