'use client';

import { PageHeader } from '@/components/app-shell';
import { SourceGate } from '@/components/source-gate';

export default function ReservePage() {
  return (
    <div className="page-container">
      <PageHeader title="Reserve vault" sub="USDC and EURC set aside for automatic repayments. One owner-scoped ledger per stablecoin: free plus allocated." />
      <SourceGate what="your reserve balance" />
    </div>
  );
}
