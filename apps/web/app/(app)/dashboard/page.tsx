'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { PageHeader } from '@/components/app-shell';
import { AllocationBar, HfLineChart } from '@/components/charts';
import { PositionTable } from '@/components/positions';
import { SourceGate } from '@/components/source-gate';
import { AnimatedNumber, DemoTag, Metric, Notice, PolicyBadge, RiskBadge, TokenIcon } from '@/components/ui';
import { IGauge, ILayers, IPlus, IVault, IWallet } from '@/components/icons';
import { useApp } from '@/lib/app-state';
import { DEMO_EURUSD, demoHfSeries } from '@/lib/demo';
import { policiesIn, reserveSummary, viewPosition } from '@/lib/derive';
import { fmtAmt, fmtHf, mulW, toNum, w } from '@/lib/risk';

export default function Dashboard() {
  const { source, net } = useApp();
  return (
    <div className="page-container">
      <PageHeader title="Portfolio overview"
        sub={source === 'demo' ? 'Demo snapshot · illustrative values from the blueprint example' : source === 'live' ? `${net.label} · live reads` : 'Connect a wallet to load your portfolio'}
        actions={<>
          <Link className="btn btn-secondary" href="/reserve?deposit=1"><IWallet size={16} />Deposit</Link>
          <Link className="btn btn-primary" href="/protection?new=1"><IPlus size={16} />Create protection</Link>
        </>} />
      <SourceGate what="your portfolio"><DemoDashboard /></SourceGate>
    </div>
  );
}

function DemoDashboard() {
  const router = useRouter();
  const { positions, policies, reserves, activity } = useApp();
  const views = positions.map((p) => viewPosition(p, policies));
  const usdcViews = views.filter((v) => v.p.supported);
  // EURC-quoted collateral is converted at the mock demo rate only to add the portfolio up in dollars.
  const totalCollateral = views.reduce((s, v) => s + (v.p.debt.symbol === 'EURC' ? mulW(v.r.collateralValue, DEMO_EURUSD) : v.r.collateralValue), 0n);
  const debtOf = (a: string) => views.filter((v) => v.p.debt.symbol === a).reduce((s, v) => s + v.p.debt.amount, 0n);
  const usdcDebt = debtOf('USDC');
  const eurcDebt = debtOf('EURC');
  const worst = views.filter((v) => v.r.hf !== null).sort((a, b) => (a.r.hf! < b.r.hf! ? -1 : 1))[0];
  const res = reserveSummary(reserves.USDC, policiesIn('USDC', policies, positions));
  const resE = reserveSummary(reserves.EURC, policiesIn('EURC', policies, positions));
  const active = policies.filter((p) => p.status === 'active');

  return (
    <>
      <div className="metric-grid">
        <Metric label="Collateral value" icon={<ILayers size={15} />} tag={<DemoTag>demo</DemoTag>}
          value={<AnimatedNumber value={toNum(totalCollateral)} format={(n) => `$${Math.round(n).toLocaleString('en-US')}`} />}
          foot={`${views.length} positions · mock prices · EUR at mock ${fmtHf(DEMO_EURUSD)}`} />
        <Metric label="Outstanding debt" icon={<IWallet size={15} />}
          value={<AnimatedNumber value={toNum(usdcDebt)} format={(n) => `${Math.round(n).toLocaleString('en-US')}`} />}
          foot={<>USDC{eurcDebt > 0n && <> · plus {fmtAmt(eurcDebt)} EURC</>}</>} />
        <Metric label="Reserve" icon={<IVault size={15} />}
          value={<AnimatedNumber value={toNum(res.current)} format={(n) => `${Math.round(n).toLocaleString('en-US')}`} />}
          foot={`USDC · plus ${fmtAmt(resE.current)} EURC · never summed across currencies`} />
        <Metric label="Worst health factor" icon={<IGauge size={15} />}
          value={worst ? fmtHf(worst.r.hf) : '—'}
          foot={worst ? <span className="row" style={{ gap: 8 }}><RiskBadge hf={worst.r.hf} trigger={worst.policy?.trigger} /><span>{worst.p.collateral.symbol}/{worst.p.debt.symbol}</span></span> : 'No debt'} />
      </div>

      <div className="grid-2-1">
        <div className="chart-panel">
          <div className="card-header">
            <div><div className="card-title">Health factor · cirBTC/USDC</div><div className="card-sub">Illustrative scenario from the blueprint, not historical data</div></div>
            <DemoTag>Illustrative</DemoTag>
          </div>
          <HfLineChart data={demoHfSeries.map((d) => ({ x: d.t, y: d.hf }))} trigger={1.3} target={1.6} yMin={1} yMax={1.8}
            events={[{ index: 7, label: 'auto-repay 1,000' }]} caption="Illustrative health factor for cirBTC/USDC: 1.60 falling to 1.20, restored to 1.60 by a 1,000 USDC repayment." />
        </div>
        <div className="card stack">
          <div className="card-header" style={{ marginBottom: 0 }}><div><div className="card-title">Protection status</div><div className="card-sub">Policy state and monitoring are reported separately</div></div></div>
          <div className="kv">
            <div><dt>Active policies</dt><dd>{active.length} / {policies.filter((p) => p.status !== 'revoked').length}</dd></div>
            <div><dt>Protected positions</dt><dd>{usdcViews.filter((v) => v.policy?.status === 'active').length} of {usdcViews.length} eligible</dd></div>
            <div><dt>Allocated reserve</dt><dd>{fmtAmt(res.allocated)} USDC · {fmtAmt(resE.allocated)} EURC</dd></div>
          </div>
          <div className="inset stack-sm">
            <div className="between"><span className="row small"><span className="status-dot is-idle" />Automation</span><span className="badge">Simulated in demo</span></div>
            <span className="tiny muted">No keeper is running. On testnet this row reports the keeper heartbeat, independently of policy status.</span>
          </div>
          <div className="inset stack-sm">
            <span className="tiny muted">Last execution</span>
            <span className="small">Policy #1 · repaid 1,000 USDC · HF 1.20 → 1.60</span>
            <span className="tiny t-warning">Demo record with no transaction hash</span>
          </div>
          {active.map((p) => <div key={p.id} className="between small"><span>Policy #{p.id} · {p.positionId}</span><PolicyBadge status={p.status} /></div>)}
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div><div className="card-title">Positions</div><div className="card-sub">Mock lending market · clearly labelled testnet demo</div></div>
          <Link className="btn btn-ghost btn-sm" href="/positions">View all</Link>
        </div>
        <PositionTable rows={views} compact onSelect={(id) => router.push(`/positions?id=${id}`)} />
      </div>

      <div className="grid-2">
        <div className="card">
          <div className="card-header"><div><div className="card-title">Alerts & recent events</div></div><Link className="btn btn-ghost btn-sm" href="/activity">Activity</Link></div>
          <div className="stack">
            {views.filter((v) => v.p.supported && !v.policy && v.r.hf !== null && v.r.hf <= w('1.5')).map((v) => (
              <Notice key={v.p.id} tone="warning" title={`${v.p.collateral.symbol}/${v.p.debt.symbol} has no protection`}>
                HF {fmtHf(v.r.hf)} is close to a typical 1.30 trigger. <Link className="link" href={`/protection?new=${v.p.id}`}>Enable protection</Link>
              </Notice>
            ))}
            <ol className="timeline">
              {activity.slice(0, 4).map((e) => (
                <li key={e.id} data-tone={e.kind === 'repayment' ? 'success' : e.kind === 'failed' ? 'warning' : 'info'}>
                  <span className="t-title">{e.title}</span>
                  <span className="t-meta">{e.time} · {e.status === 'skipped' ? 'off-chain skip' : e.status === 'simulated-failure' ? 'failed (simulated)' : 'simulated'}</span>
                </li>
              ))}
            </ol>
          </div>
        </div>
        <div className="card">
          <div className="card-header"><div><div className="card-title">Reserve allocation</div><div className="card-sub">One ledger per stablecoin · each policy spends its own debt asset</div></div><Link className="btn btn-ghost btn-sm" href="/reserve">Manage</Link></div>
          <div className="stack-lg">
            {(['USDC', 'EURC'] as const).map((a) => {
              const r = a === 'USDC' ? res : resE;
              return (
                <div key={a} className="stack-sm">
                  <div className="between small"><span className="row" style={{ gap: 8 }}><TokenIcon symbol={a} size={20} />{a}</span><span className="mono">{fmtAmt(r.current)} <span className="muted">· {fmtAmt(reserves[a].usedForRepayments)} used</span></span></div>
                  <AllocationBar total={toNum(r.current)} unit={a} segments={[
                    ...policiesIn(a, policies, positions).filter((p) => p.status === 'active' || p.status === 'paused').map((p, i) => ({ label: `Policy #${p.id}`, value: toNum(p.allocation), color: i % 2 ? 'var(--accent)' : 'var(--primary)' })),
                    { label: 'Free', value: toNum(r.free), color: 'var(--border-strong)' },
                  ]} />
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </>
  );
}
