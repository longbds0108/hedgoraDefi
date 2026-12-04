'use client';

import { PageHeader } from '@/components/app-shell';
import { RiskSimulator } from '@/components/simulator';
import { useApp } from '@/lib/app-state';

export default function SimulatorPage() {
  const { source, positions, policies } = useApp();
  return (
    <div className="page-container">
      <PageHeader title="Risk simulator" sub="Stress-test a position and policy with the same deterministic maths as the policy preview. Estimates only, never a transaction." />
      <RiskSimulator variant="full" positions={source === 'demo' ? positions : []} policies={source === 'demo' ? policies : []} />
      <p className="tiny muted">Single-collateral model: HF = collateral × price × LT / debt; the simulator uses USDC debt at $1. EURC positions follow the same maths with EUR-quoted prices. Real adapters must follow each protocol’s own risk model and rounding.</p>
    </div>
  );
}
