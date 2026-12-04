'use client';

import { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { PageHeader } from '@/components/app-shell';
import { PositionDrawer, PositionTable } from '@/components/positions';
import { SourceGate } from '@/components/source-gate';
import { DemoTag, Metric } from '@/components/ui';
import { useApp } from '@/lib/app-state';
import { viewPosition } from '@/lib/derive';
import { fmtAmt, w } from '@/lib/risk';

export default function PositionsPage() {
  return (
    <div className="page-container">
      <PageHeader title="Positions" sub="Lending positions found through compatible adapters. Select one for details." />
      <SourceGate what="your lending positions"><Suspense><DemoPositions /></Suspense></SourceGate>
    </div>
  );
}

function DemoPositions() {
  const { positions, policies } = useApp();
  const router = useRouter();
  const params = useSearchParams();
  const [filter, setFilter] = useState<'all' | 'protected' | 'attention' | 'unsupported'>('all');
  const views = positions.map((p) => viewPosition(p, policies));
  const attention = (v: (typeof views)[number]) => v.p.supported && v.r.hf !== null && v.r.hf <= (v.policy?.trigger ?? w('1.3')) + w('0.2') && v.policy?.status !== 'active';
  const shown = views.filter((v) => filter === 'all' || (filter === 'protected' ? v.policy?.status === 'active' : filter === 'unsupported' ? !v.p.supported : attention(v)));
  const selected = views.find((v) => v.p.id === params.get('id')) ?? null;
  const debtIn = (a: string) => views.filter((v) => v.p.supported && v.p.debt.symbol === a).reduce((s, v) => s + v.p.debt.amount, 0n);

  return (
    <>
      <div className="metric-grid">
        <Metric label="Total positions" value={views.length} tag={<DemoTag>demo</DemoTag>} foot="Mock lending adapter" />
        <Metric label="Protected" value={views.filter((v) => v.policy?.status === 'active').length} foot="Active policy confirmed" />
        <Metric label="Need attention" value={views.filter(attention).length} foot="Near trigger, no active policy" />
        <Metric label="USDC debt" value={fmtAmt(debtIn('USDC'))} foot={`plus ${fmtAmt(debtIn('EURC'))} EURC · supported debt`} />
      </div>
      <div className="card">
        <div className="card-header">
          <div className="chip-row" role="group" aria-label="Filter positions">
            {(['all', 'protected', 'attention', 'unsupported'] as const).map((f) => (
              <button key={f} className="chip" aria-pressed={filter === f} onClick={() => setFilter(f)}>{f === 'attention' ? 'Needs attention' : f[0].toUpperCase() + f.slice(1)}</button>
            ))}
          </div>
        </div>
        {shown.length ? <PositionTable rows={shown} onSelect={(id) => router.push(`/positions?id=${id}`, { scroll: false })} />
          : <p className="muted small" style={{ padding: '24px 0' }}>No positions match this filter.</p>}
      </div>
      <PositionDrawer view={selected} onClose={() => router.push('/positions', { scroll: false })} />
    </>
  );
}
