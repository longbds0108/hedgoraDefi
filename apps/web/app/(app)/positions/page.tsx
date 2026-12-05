'use client';

import { PageHeader } from '@/components/app-shell';
import { SourceGate } from '@/components/source-gate';

export default function PositionsPage() {
  return (
    <div className="page-container">
      <PageHeader title="Positions" sub="Lending positions found through compatible adapters. Select one for details." />
      <SourceGate what="your lending positions" />
    </div>
  );
}
