'use client';

import Link from 'next/link';
import { useEffect } from 'react';
import { PageHeader } from '@/components/app-shell';
import { SourceGate } from '@/components/source-gate';
import { ActivityTable } from '@/components/activity-table';
import { GetStarted } from '@/components/get-started';
import { BlockStamp, LiveData, TxPanel, fmtDate, fmtTok } from '@/components/hedgora-ui';
import { EmptyState, HfValue, Metric, Notice, Pair, PolicyBadge, RiskBadge } from '@/components/ui';
import { FUNDS_ALMOST_EMPTY, MIN_MAX_PER_EXECUTION_DISPLAY, fundsAlmostEmpty } from '@/lib/presets';
import { IGauge, IList, IPlus, IWallet } from '@/components/icons';
import { useApp } from '@/lib/app-state';
import { READ_ONLY_REASON, STABLES } from '@/lib/chain';
import { usePortfolio } from '@/lib/portfolio';
import { fmtHf } from '@/lib/risk';

export default function Dashboard() {
  const { source, net } = useApp();
  const live = source === 'live' && net.deployed;
  const why = net.readOnly ? READ_ONLY_REASON : net.deployed ? 'Connect a wallet on this network first' : `Requires a deployed Hedgora contract on ${net.label}`;
  // First visit without a wallet: a welcome with two clear choices, and no Deposit / Create protection buttons.
  if (source === 'disconnected') {
    return (
      <div className="page-container">
        <PageHeader title="Portfolio overview" sub="Connect a wallet to load your portfolio" />
        <Welcome />
      </div>
    );
  }
  return (
    <div className="page-container">
      <PageHeader title="Portfolio overview"
        sub={source === 'live' ? `${net.label} · live reads${net.deployed ? '' : ' · Hedgora not deployed here'}` : `Switch your wallet to ${net.label} to load your portfolio`}
        actions={source === 'wrong-network' ? undefined : live && !net.readOnly ? <>
          <BlockStamp />
          <Link className="btn btn-secondary" href="/reserve"><IWallet size={16} />Deposit</Link>
          <Link className="btn btn-primary" href="/protection"><IPlus size={16} />Create protection</Link>
        </> : <>
          <button className="btn btn-secondary" disabled title={why}><IWallet size={16} />Deposit</button>
          <button className="btn btn-primary" disabled title={why}><IPlus size={16} />Create protection</button>
        </>} />
      <SourceGate what="your portfolio" live={<LiveData what="your portfolio"><DashboardLive /></LiveData>} />
    </div>
  );
}

function Welcome() {
  const { net, connect, connecting } = useApp();
  return (
    <section className="card stack" aria-labelledby="welcome-title">
      <div>
        <h2 id="welcome-title" className="card-title" style={{ fontSize: 20 }}>Welcome to Hedgora</h2>
        <p className="card-sub">Loan protection on Arc: a USDC or EURC reserve repays part of a loan when its health factor reaches your trigger. Pick how to start.</p>
      </div>
      <div className="grid-2">
        <div className="inset stack-sm">
          <div className="row-wrap" style={{ gap: 8 }}><IGauge size={18} /><strong>Try the simulator</strong></div>
          <p className="small muted">See how the reserve repays part of a loan in a hypothetical scenario. No wallet needed.</p>
          <Link className="btn btn-primary" href="/simulator" style={{ justifySelf: 'start' }}>Try the simulator</Link>
        </div>
        <div className="inset stack-sm">
          <div className="row-wrap" style={{ gap: 8 }}><IWallet size={18} /><strong>Connect wallet</strong></div>
          <p className="small muted">Continue with your wallet&apos;s positions, reserve and policies on {net.label}.</p>
          <button className="btn btn-secondary" onClick={connect} disabled={connecting} style={{ justifySelf: 'start' }}>{connecting ? 'Connecting…' : 'Connect wallet'}</button>
        </div>
      </div>
    </section>
  );
}

function DashboardLive() {
  const { net } = useApp();
  const { data, activity, loadActivity } = usePortfolio();
  const ready = !!data;
  useEffect(() => { if (ready) loadActivity(); }, [ready, loadActivity]);
  const d = data!;
  const withDebt = d.positions.filter((p) => p.debt > 0n);
  const lowest = withDebt.reduce<bigint | null>((m, p) => (p.hf !== null && (m === null || p.hf < m) ? p.hf : m), null);
  const active = d.policies.filter((p) => p.status === 'active' && !p.expired);
  const lastExec = activity?.items.find((i) => i.kind === 'ProtectionExecuted');
  const ready2 = active.filter((p) => p.quote?.skip === 'None').length;
  const lowFunds = d.policies.filter((p) => p.status !== 'revoked' && fundsAlmostEmpty(p.allocation, net.tokens[p.stable ?? 'USDC'].decimals));

  return (
    <div className="stack">
      <TxPanel />
      <GetStarted />
      {lowFunds.map((p) => {
        const sym = p.stable ?? 'USDC';
        return (
          <Notice key={p.id.toString()} tone="warning" role="status" title={FUNDS_ALMOST_EMPTY}>
            <div className="row-wrap" style={{ justifyContent: 'space-between', gap: 10 }}>
              <span>Policy #{p.id.toString()} has {fmtTok(p.allocation, net.tokens[sym].decimals, 2)} {sym} left, under {MIN_MAX_PER_EXECUTION_DISPLAY} {sym}: the next repayment would be small or impossible.</span>
              <Link className="btn btn-primary btn-sm" href="/protection">Top up</Link>
            </div>
          </Notice>
        );
      })}
      <div className="metric-grid">
        {STABLES.map((s) => {
          const r = d.reserves[s];
          return <Metric key={s} label={`${s} reserve`} value={fmtTok(r.free + r.allocated, r.decimals, 2)} foot={`${fmtTok(r.allocated, r.decimals, 2)} allocated · ${fmtTok(r.free, r.decimals, 2)} free`} />;
        })}
        <Metric label="Lowest health factor" value={<HfValue hf={lowest} />} foot={withDebt.length ? `${withDebt.length} position${withDebt.length > 1 ? 's' : ''} with debt` : 'No debt'} />
        <Metric label="Active policies" value={String(active.length)} foot={ready2 ? `${ready2} executable now` : lastExec?.time ? `Last repayment ${fmtDate(lastExec.time)}` : 'No keeper repayment yet'} />
      </div>

      <div className="grid-2-1">
        <div className="card">
          <div className="card-header"><div><div className="card-title">Positions</div><div className="card-sub">Markets with a registered adapter on {net.label}</div></div><Link className="link tiny" href="/positions">Manage →</Link></div>
          {d.positions.every((p) => p.collateral === 0n && p.debt === 0n) ? (
            <EmptyState icon={<IWallet />} title="No position yet"
              body={net.readOnly ? 'No borrow on this network yet. Mainnet is read-only in Hedgora, so positions here are shown, not opened.' : 'Open a test position on the mock market to try protection end to end.'}
              action={<Link className="btn btn-secondary" href={net.readOnly ? '/markets' : '/positions'}>{net.readOnly ? 'View markets' : 'Open test position'}</Link>} />
          ) : (
            <div className="data-table-wrapper"><table className="data-table">
              <thead><tr><th>Market</th><th className="r">Debt</th><th className="r">HF</th><th>Protection</th></tr></thead>
              <tbody>{d.positions.filter((p) => p.collateral > 0n || p.debt > 0n).map((p) => {
                const pol = d.policies.find((x) => x.id === p.livePolicyId);
                return (
                  <tr key={p.market.key}>
                    <td><Pair c={{ symbol: 'cirBTC', color: '#f7931a' }} d={{ symbol: p.market.debt, color: '#2775ca' }} sub={p.market.mock ? 'Mock market · testnet' : p.market.label} /></td>
                    <td className="r mono">{fmtTok(p.debt, net.tokens[p.market.debt].decimals, 2)}</td>
                    <td className="r"><RiskBadge hf={p.hf} trigger={pol?.params.trigger} showHf /></td>
                    <td>{pol ? <><PolicyBadge status={pol.expired ? 'expired' : pol.status === 'paused' ? 'paused' : 'active'} /> <span className="tiny muted">trigger {fmtHf(pol.params.trigger)}</span></> : <PolicyBadge status="none" />}</td>
                  </tr>
                );
              })}</tbody>
            </table></div>
          )}
        </div>
        <div className="card">
          <div className="card-header"><div><div className="card-title">Recent activity</div><div className="card-sub">Decoded contract events</div></div><Link className="link tiny" href="/activity">All →</Link></div>
          {!activity ? <div className="stack-sm"><div className="skeleton-loader" /><div className="skeleton-loader" /></div>
            : activity.items.length === 0 ? <EmptyState icon={<IList />} title="Nothing yet" body="Your first deposit or policy will show here." />
            : <ActivityTable items={activity.items.slice(0, 5)} net={net} compact />}
        </div>
      </div>
    </div>
  );
}
