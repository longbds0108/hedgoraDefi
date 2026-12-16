'use client';

import { useEffect, useMemo, useState } from 'react';
import { PageHeader } from '@/components/app-shell';
import { SourceGate } from '@/components/source-gate';
import { LiveData } from '@/components/hedgora-ui';
import { Button, EmptyState, Notice } from '@/components/ui';
import { IList, IRefresh } from '@/components/icons';
import { useApp } from '@/lib/app-state';
import type { ActivityItem } from '@/lib/hedgora';
import { usePortfolio } from '@/lib/portfolio';
import { ActivityTable, activityGroup, type ActivityGroup } from '@/components/activity-table';

export default function ActivityPage() {
  return (
    <div className="page-container">
      <PageHeader title="Activity" sub="Every reserve and policy event for this wallet, decoded from Hedgora contract logs." />
      <SourceGate what="your activity" live={<LiveData what="your activity"><ActivityLive /></LiveData>} />
    </div>
  );
}

const FILTERS: [ActivityGroup | 'all', string][] = [['all', 'All'], ['repayment', 'Repayments'], ['policy', 'Policy'], ['reserve', 'Reserve'], ['liquidation', 'Liquidations']];
/** Items grouped by local day, newest first, in the order the source returned them. */
function byDay(items: ActivityItem[]): { day: string; items: ActivityItem[] }[] {
  const out: { day: string; items: ActivityItem[] }[] = [];
  for (const i of items) {
    const day = i.time ? new Date(i.time * 1000).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : 'Time unknown';
    const last = out[out.length - 1];
    if (last && last.day === day) last.items.push(i); else out.push({ day, items: [i] });
  }
  return out;
}

function ActivityLive() {
  const { net } = useApp();
  const { data, activity, activityStatus, activityError, loadActivity } = usePortfolio();
  const [filter, setFilter] = useState<ActivityGroup | 'all'>('all');
  const ready = !!data;
  useEffect(() => { if (ready) loadActivity(); }, [ready, loadActivity]);
  const items = activity?.items ?? [];
  const shown = useMemo(() => (filter === 'all' ? items : items.filter((i) => activityGroup(i) === filter)), [items, filter]);
  const groups = useMemo(() => byDay(shown), [shown]);

  return (
    <div className="stack">
      <div className="card">
        <div className="card-header">
          <div><div className="card-title">Events</div><div className="card-sub">{activity?.source === 'rpc' ? 'Read from RPC' : 'Read through the Arc explorer API'}</div></div>
          <Button variant="secondary" size="sm" onClick={() => loadActivity(true)} loading={activityStatus === 'loading'} loadingLabel="Reading…"><IRefresh size={14} />Refresh</Button>
        </div>
        {activity && items.length > 0 && (
          <div className="segmented mb-4" role="group" aria-label="Filter events">
            {FILTERS.map(([k, label]) => <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)}>{label}</button>)}
          </div>
        )}
        {activityStatus === 'error' && <Notice tone="danger" role="alert" title="Could not read events">{activityError}</Notice>}
        {!activity && activityStatus !== 'error' && <div className="stack-sm" aria-busy="true" aria-label="Reading events"><div className="skeleton-loader" /><div className="skeleton-loader" /><div className="skeleton-loader" /></div>}
        {activity && items.length === 0 && activity.source === 'rpc' && <EmptyState icon={<IList />} title="No events in the blocks read" body="The explorer is unavailable, so only the most recent blocks were searched. Older events may exist." />}
        {activity && items.length === 0 && activity.source !== 'rpc' && <EmptyState icon={<IList />} title="No activity yet" body="Deposits, policy changes and keeper repayments for this wallet will appear here." />}
        {activity && items.length > 0 && shown.length === 0 && <EmptyState icon={<IList />} title="Nothing in this filter" body="Choose All to see every event." />}
      </div>
      {groups.map((g) => (
        <section key={g.day} className="stack-sm" aria-label={g.day}>
          <h2 className="tiny muted m-0">{g.day}</h2>
          <div className="card">
            <ActivityTable items={g.items} net={net} />
          </div>
        </section>
      ))}
    </div>
  );
}
