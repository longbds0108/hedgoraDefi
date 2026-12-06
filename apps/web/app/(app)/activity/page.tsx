'use client';

import { useEffect } from 'react';
import { PageHeader } from '@/components/app-shell';
import { SourceGate } from '@/components/source-gate';
import { LiveData } from '@/components/hedgora-ui';
import { EmptyState, Notice } from '@/components/ui';
import { IList, IRefresh } from '@/components/icons';
import { useApp } from '@/lib/app-state';
import { usePortfolio } from '@/lib/portfolio';
import { ActivityTable } from '@/components/activity-table';

export default function ActivityPage() {
  return (
    <div className="page-container">
      <PageHeader title="Activity" sub="Every reserve and policy event for this wallet, decoded from Hedgora contract logs." />
      <SourceGate what="your activity" live={<LiveData what="your activity"><ActivityLive /></LiveData>} />
    </div>
  );
}

function ActivityLive() {
  const { net } = useApp();
  const { data, activity, activityStatus, activityError, loadActivity } = usePortfolio();
  const ready = !!data;
  useEffect(() => { if (ready) loadActivity(); }, [ready, loadActivity]);
  return (
    <div className="card">
      <div className="card-header">
        <div><div className="card-title">Events</div><div className="card-sub">{activity?.source === 'rpc' ? 'Read from RPC' : 'Read through the Arc explorer API'}</div></div>
        <button className="btn btn-secondary btn-sm" onClick={() => loadActivity(true)} disabled={activityStatus === 'loading'}><IRefresh size={14} />{activityStatus === 'loading' ? 'Reading…' : 'Refresh'}</button>
      </div>
      {activity?.note && <div style={{ marginBottom: 12 }}><Notice tone="warning">{activity.note}</Notice></div>}
      {activityStatus === 'error' && <Notice tone="danger" role="alert" title="Could not read events">{activityError}</Notice>}
      {!activity && activityStatus !== 'error' && <div className="stack-sm"><div className="skeleton-loader" /><div className="skeleton-loader" /><div className="skeleton-loader" /></div>}
      {activity && activity.items.length === 0 && activity.source === 'rpc' && <EmptyState icon={<IList />} title="No events in the blocks read" body="The explorer is unavailable, so only the most recent blocks were read from RPC. Older events may exist: press Refresh later to read the explorer again." />}
      {activity && activity.items.length === 0 && activity.source !== 'rpc' && <EmptyState icon={<IList />} title="No activity yet" body="Deposits, policy changes and keeper repayments for this wallet will appear here." />}
      {activity && activity.items.length > 0 && <ActivityTable items={activity.items} net={net} />}
    </div>
  );
}
