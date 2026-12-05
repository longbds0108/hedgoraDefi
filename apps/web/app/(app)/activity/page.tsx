'use client';

import { PageHeader } from '@/components/app-shell';
import { SourceGate } from '@/components/source-gate';

export default function ActivityPage() {
  return (
    <div className="page-container">
      <PageHeader title="Activity" sub="Proof of protection. Confirmed transactions link to the Arc explorer; failed receipts and keeper skips are labelled apart." />
      <SourceGate what="your protection history" />
    </div>
  );
}
