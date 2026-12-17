'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { PageHeader } from '@/components/app-shell';
import { ActivityIntro } from '@/components/page-intro';
import { SourceGate } from '@/components/source-gate';
import { LiveData, savedTz } from '@/components/hedgora-ui';
import { Button, EmptyState, ErrorState, Notice, Skeleton } from '@/components/ui';
import { IFilter, IPulse, IRefresh } from '@/components/icons';
import { useApp } from '@/lib/app-state';
import type { ActivityItem } from '@/lib/hedgora';
import { usePortfolio } from '@/lib/portfolio';
import { ActivityList, activityAsset, activityGroup, type ActivityGroup } from '@/components/activity-list';

export default function ActivityPage() {
  return (
    <div className="page-container">
      <PageHeader title="Activity" sub="Loans, protection, reserve and repayments for this wallet, read from contract events." />
      <SourceGate what="your activity" intro={<ActivityIntro />} live={<LiveData what="your activity"><ActivityLive /></LiveData>} />
    </div>
  );
}

const GROUPS: [ActivityGroup | 'all', string][] = [['all', 'All'], ['repayment', 'Repayments'], ['policy', 'Protection'], ['reserve', 'Reserve'], ['loan', 'Loan'], ['liquidation', 'Liquidations']];
const ASSETS = [['all', 'All assets'], ['USDC', 'USDC'], ['EURC', 'EURC']] as const;
const PERIODS = [[0, 'All time'], [1, 'Last 24 hours'], [7, 'Last 7 days'], [30, 'Last 30 days']] as const;

/** Items grouped by day in the chosen time zone, newest first, in the order the source returned them. */
function byDay(items: ActivityItem[], utc: boolean): { day: string; items: ActivityItem[] }[] {
  const out: { day: string; items: ActivityItem[] }[] = [];
  for (const i of items) {
    const day = i.time ? new Date(i.time * 1000).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', ...(utc ? { timeZone: 'UTC' } : {}) }) : 'Time unknown';
    const last = out[out.length - 1];
    if (last && last.day === day) last.items.push(i); else out.push({ day, items: [i] });
  }
  return out;
}

function ActivityLive() {
  const { net } = useApp();
  const { data, activity, activityStatus, activityError, loadActivity } = usePortfolio();
  const [group, setGroup] = useState<ActivityGroup | 'all'>('all');
  const [asset, setAsset] = useState<'all' | 'USDC' | 'EURC'>('all');
  const [days, setDays] = useState(0);
  const ready = !!data;
  useEffect(() => { if (ready) loadActivity(); }, [ready, loadActivity]);
  const items = activity?.items;
  const now = data?.blockTime ?? 0;
  const shown = useMemo(() => (items ?? []).filter((i) => (group === 'all' || activityGroup(i) === group)
    && (asset === 'all' || activityAsset(i, net) === asset)
    && (days === 0 || (i.time !== null && now - i.time <= days * 86400))), [items, group, asset, days, net, now]);
  const grouped = useMemo(() => byDay(shown, savedTz() === 'utc'), [shown]);
  const filtered = group !== 'all' || asset !== 'all' || days !== 0;
  const clear = () => { setGroup('all'); setAsset('all'); setDays(0); };

  return (
    <div className="stack">
      <div className="toolbar">
        <div className="segmented" role="group" aria-label="Event type">
          {GROUPS.map(([k, label]) => <button key={k} type="button" aria-pressed={group === k} onClick={() => setGroup(k)}>{label}</button>)}
        </div>
        <select className="form-field toolbar-select" aria-label="Asset" value={asset} onChange={(e) => setAsset(e.target.value as typeof asset)}>
          {ASSETS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <select className="form-field toolbar-select" aria-label="Period" value={days} onChange={(e) => setDays(Number(e.target.value))}>
          {PERIODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <Button className="ml-auto" variant="secondary" onClick={() => loadActivity(true)} loading={activityStatus === 'loading'} loadingLabel="Reading…"><IRefresh size={16} />Refresh</Button>
      </div>
      {activity?.source === 'rpc' && items && items.length > 0 && <Notice tone="warning" title="Some older events may be missing">The Arc explorer limits how often it can be read. Refresh in half an hour to load them; this browser then keeps them.</Notice>}
      {activityStatus === 'error' && items && <Notice tone="warning" role="alert" title="Could not refresh; these are the last events read">{activityError}</Notice>}
      {!items && (activityStatus === 'error'
        ? <div className="card"><ErrorState title="Could not read events" error={activityError} onRetry={() => loadActivity(true)} /></div>
        : <div className="card"><Skeleton lines={6} label="Reading events" /></div>)}
      {items && items.length === 0 && (
        <div className="card"><EmptyState icon={<IPulse />} title={activity!.source === 'rpc' ? 'No events in the blocks read' : 'No activity yet'}
          body={activity!.source === 'rpc' ? 'The Arc explorer limits how often it can be read, so only the most recent blocks were searched. Older events may exist.' : 'Deposits, policy changes and keeper repayments for this wallet will appear here.'}
          action={net.readOnly ? undefined : <Link className="btn btn-primary" href="/protect">Protect a loan</Link>} /></div>
      )}
      {items && items.length > 0 && shown.length === 0 && (
        <div className="card"><EmptyState icon={<IFilter />} title="Nothing matches these filters" body={`${items.length} ${items.length === 1 ? 'event is' : 'events are'} hidden.`} action={<button className="btn btn-secondary" onClick={clear}>Clear filters</button>} /></div>
      )}
      {grouped.map((g) => (
        <section key={g.day} className="stack-sm" aria-label={g.day}>
          <h2 className="label">{g.day}</h2>
          <div className="card act-card"><ActivityList items={g.items} net={net} /></div>
        </section>
      ))}
      {filtered && shown.length > 0 && <button className="btn btn-ghost btn-sm justify-self-start" onClick={clear}>Clear filters</button>}
    </div>
  );
}
