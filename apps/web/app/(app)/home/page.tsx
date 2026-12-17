'use client';

/**
 * Dashboard: totals, the riskiest loan on a chart, what protects it, one card per loan, and the last few events. A
 * wallet that is not connected sees the three steps to protect a loan. Figures come from the chain; a read error shows
 * as an error.
 */
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { PageHeader } from '@/components/app-shell';
import { SourceGate } from '@/components/source-gate';
import { BlockStamp, LiveData, TxPanel, fmtDate, fmtTok } from '@/components/hedgora-ui';
import { ActivityList } from '@/components/activity-list';
import { ShieldArt } from '@/components/art';
import { ActionCard, ChartCard, InfoCard, MetricCard } from '@/components/cards';
import { HealthGauge } from '@/components/charts';
import { DailyLimitNotice, LoanHealthChart, SmallRepayNotice, byRisk, policyOf, protectionStatus, usedUpToday, useTotals } from '@/components/loan-view';
import { EmptyState, HealthBadge, HealthBar, HfValue, Kv, Notice, Pair, PolicyBadge, Skeleton, Stepper, healthLabel } from '@/components/ui';
import { InfoTip } from '@/components/info-tip';
import { IArrowRight, IDebt, IFlask, IGauge, ILayers, IPause, IPlay, IPlus, IPulse, IShield, ISliders, IVault, IWallet } from '@/components/icons';
import { TopUpModal } from '@/components/policy-manage';
import { TestLoan } from '@/components/test-loan';
import { PreviousVersion } from '@/components/previous-version';
import { protectionManagerAbi } from '@/lib/abi';
import { useApp } from '@/lib/app-state';
import { READ_ONLY_REASON, explorerTx, type Stable } from '@/lib/chain';
import type { ActivityItem, PolicyLive, PositionLive } from '@/lib/hedgora';
import { exactAmount } from '@/lib/borrow';
import { usePortfolio } from '@/lib/portfolio';
import {
  assetName, distanceToLiquidationPct, fmtMoney, fundsAlmostEmpty, liquidationPrice, liquidationPriceForDebt, priceAt, repaymentsCovered,
} from '@/lib/presets';
import { policyReach } from '@/lib/repay-floor';
import { fmtHf } from '@/lib/risk';

const WEEK = 7 * 86400;

export default function HomePage() {
  const { source } = useApp();
  return (
    <div className="page-container">
      <PageHeader title="Dashboard" sub="What you owe, how safe each loan is, and what protects it." actions={source === 'live' ? <BlockStamp /> : undefined} />
      <SourceGate what="your loans" intro={<Welcome />} live={<LiveData what="your loans"><HomeLive /></LiveData>} />
    </div>
  );
}

const GET_STARTED = [
  { label: 'Connect wallet', sub: 'Your loans are read from the chain. Nothing is signed.' },
  { label: 'Choose a loan', sub: 'No loan yet? Open one on a Hedgora test market, on Arc Testnet.' },
  { label: 'Protect it', sub: 'Pick a preset, set funds aside, sign once.' },
];

/** The three steps to a protected loan; nothing once all three are done. */
function GetStarted({ loans, protectedCount }: { loans: number; protectedCount: number }) {
  const current = [true, loans > 0, protectedCount > 0].filter(Boolean).length;
  if (current === 3) return null;
  return (
    <section className="card" aria-labelledby="get-started-title">
      <h2 id="get-started-title" className="card-title mb-4">Get started</h2>
      <Stepper label="Get started" current={current} steps={GET_STARTED} />
    </section>
  );
}

function Welcome() {
  const { connect, connecting } = useApp();
  return (
    <>
      <section className="card is-featured welcome" aria-labelledby="welcome-title">
        <div className="stack">
          <h2 id="welcome-title" className="welcome-title">Protect a loan from liquidation</h2>
          <p className="secondary fs-lg measure">
            Set aside a little USDC or EURC. If BTC falls, it repays part of your loan before the loan can be
            liquidated. <InfoTip term="Liquidation">A loan is liquidated when its health factor drops below 1.00: the collateral is sold to repay the debt, and the borrower keeps what is left.</InfoTip>
          </p>
          <div className="row-wrap">
            <button className="btn btn-primary btn-lg" onClick={connect} disabled={connecting} aria-busy={connecting}><IWallet size={18} />{connecting ? 'Connecting…' : 'Connect wallet'}</button>
            <Link className="btn btn-secondary btn-lg" href="/simulator"><IFlask size={18} />Explore the simulator</Link>
          </div>
        </div>
        <div className="welcome-art"><ShieldArt /></div>
      </section>
      <section className="card" aria-label="Three steps"><Stepper label="Get started" current={0} steps={GET_STARTED} /></section>
      <div className="grid-3">
        <InfoCard icon={<ISliders size={20} />} title="Your rules">You set when a repayment starts, how much it may use and for how long.</InfoCard>
        <InfoCard icon={<IVault size={20} />} title="Your reserve" tone="success">Funds stay in your own reserve until a repayment. Unused funds come back when you stop.</InfoCard>
        <InfoCard icon={<IGauge size={20} />} title="Your health factor" tone="warning">Below 1.00 a loan can be liquidated. A repayment lifts it back to the level you chose.</InfoCard>
      </div>
    </>
  );
}

function HomeLive() {
  const { net } = useApp();
  const { data, activity, activityStatus, activityError, loadActivity } = usePortfolio();
  const ready = !!data;
  useEffect(() => { if (ready) loadActivity(); }, [ready, loadActivity]);
  const d = data!;
  const loans = d.positions.filter((p) => p.debt > 0n).sort(byRisk);
  const protectedCount = loans.filter((p) => p.livePolicyId > 0n).length;
  const adminPaused = d.pausedUntil > d.blockTime;

  return (
    <div className="stack">
      <TxPanel />
      {adminPaused && (
        <Notice tone="warning" role="status" title={`New protection is paused until ${fmtDate(d.pausedUntil)}`}>
          The admin paused new protection and top-ups. Existing protection keeps repaying, and you can still stop it and take funds back.
        </Notice>
      )}
      {!net.readOnly && <GetStarted loans={loans.length} protectedCount={protectedCount} />}
      <Overview loans={loans} />
      {loans.length === 0 ? <TestLoan /> : <RiskRow loans={loans} protectedCount={protectedCount} />}
      {!net.readOnly && <div className="grid-4">
        <ActionCard href="/protect" icon={<IShield size={20} />} title="Protect a loan" text="Set or change the rules" />
        <ActionCard href="/reserve" icon={<IVault size={20} />} title="Add to the reserve" text="USDC or EURC" tone="success" />
        <ActionCard href={loans.length ? `/positions?manage=${loans[0].market.key}&op=repay` : '/positions'} icon={<IDebt size={20} />} title="Repay a loan" text="Lower the debt yourself" tone="warning" />
        <ActionCard href="/simulator" icon={<IFlask size={20} />} title="Simulate risk" text="Try a price fall" tone="neutral" />
      </div>}
      {loans.length > 0 && (
        <section className="stack" aria-labelledby="loan-health-title">
          <div className="section-head"><h2 id="loan-health-title">My loans</h2><Link className="btn btn-ghost btn-sm" href="/positions">All positions<IArrowRight size={16} /></Link></div>
          <div className="grid-2 items-start">
            {loans.map((p) => {
              const pol = policyOf(p, d.policies);
              return pol ? <ProtectedCard key={p.market.key} pos={p} pol={pol} net={net} /> : <UnprotectedCard key={p.market.key} pos={p} net={net} />;
            })}
          </div>
        </section>
      )}
      <RecentActivity items={activity?.items ?? []} partial={activity?.source === 'rpc'} status={activityStatus} error={activityError} net={net} />
      <PreviousVersion />
    </div>
  );
}

/** Four figures. Amounts in USDC and EURC stay apart, and the health factor is one named loan, never an average. */
function Overview({ loans }: { loans: PositionLive[] }) {
  const { net } = useApp();
  const { data } = usePortfolio();
  const totals = useTotals();
  const d = data!;
  const sum = (s: Stable, f: (p: PositionLive) => bigint) => d.positions.filter((p) => p.market.debt === s).reduce((t, p) => t + f(p), 0n);
  const col = totals((s) => sum(s, (p) => p.collateralValue));
  const debt = totals((s) => sum(s, (p) => p.debt));
  const res = totals((s) => d.reserves[s].free + d.reserves[s].allocated);
  const worst = loans[0];
  const pol = worst && policyOf(worst, d.policies);
  return (
    <div className="grid-4">
      <MetricCard icon={<ILayers size={20} />} label="Total collateral" value={col.main} foot={col.rest ?? (col.any ? 'At the current oracle price' : 'No collateral deposited')} />
      <MetricCard icon={<IDebt size={20} />} label="Total debt" tone="warning" value={debt.main} foot={debt.rest ?? (debt.any ? `${loans.length} ${loans.length === 1 ? 'loan' : 'loans'}` : 'No open loan')} />
      <MetricCard icon={<IVault size={20} />} label="Reserve balance" tone="success" value={res.main} foot={res.rest ?? (res.any ? 'Available and allocated' : net.readOnly ? 'Nothing in the vault' : <Link className="link" href="/reserve">Add funds</Link>)} />
      <MetricCard icon={<IGauge size={20} />} label="Health factor" tone="neutral"
        tip={<InfoTip term="Health factor">Collateral value × liquidation threshold ÷ debt. Below 1.00 the loan can be liquidated; higher is safer.</InfoTip>}
        value={worst ? <HfValue hf={worst.hf} trigger={pol?.params.trigger} /> : '—'}
        foot={worst ? <>{loans.length > 1 ? 'Riskiest loan' : 'Your loan'}: {assetName(worst.market.collateral.symbol)} / {worst.market.debt} · {healthLabel(worst.hf, pol?.params.trigger)}</> : 'Shown once a loan has debt'} />
    </div>
  );
}

function RiskRow({ loans, protectedCount }: { loans: PositionLive[]; protectedCount: number }) {
  const { data } = usePortfolio();
  const totals = useTotals();
  const [key, setKey] = useState<string | null>(null);
  const d = data!;
  const pos = loans.find((p) => p.market.key === key) ?? loans[0];
  const pol = policyOf(pos, d.policies);
  const dec = d.reserves[pos.market.debt].decimals;
  const cash = (x: bigint) => fmtMoney(x, pos.market.debt, dec, 2);
  const liq = liquidationPrice(pos.price, pos);
  const pct = distanceToLiquidationPct(pos.price, liq);
  const asset = assetName(pos.market.collateral.symbol);
  const allocated = totals((s) => d.reserves[s].allocated);
  const name = (p: PositionLive) => `${p.market.collateral.symbol} / ${p.market.debt}`;
  return (
    <div className="grid-main">
      <ChartCard featured title="Risk overview" sub={<>{pct !== null && liq ? <>{asset} can fall {pct.toFixed(1)} % to {fmtMoney(liq, pos.market.debt, pos.feedDecimals)} before this loan can be liquidated.</> : 'Health factor against the collateral price.'}</>}
        aside={loans.length > 1 ? (
          <div className="segmented" role="group" aria-label="Loan on the chart">
            {loans.map((p) => <button key={p.market.key} type="button" aria-pressed={p === pos} onClick={() => setKey(p.market.key)}>{name(p)}</button>)}
          </div>
        ) : undefined}>
        <LoanHealthChart pos={pos} pol={pol} height={300} />
      </ChartCard>
      <section className="card stack" aria-labelledby="prot-title">
        <div className="card-header mb-0">
          <div><h2 id="prot-title" className="card-title">Protection</h2><div className="card-sub">{protectedCount} of {loans.length} {loans.length === 1 ? 'loan' : 'loans'} protected</div></div>
          <PolicyBadge status={protectionStatus(pos, pol)} />
        </div>
        <HealthGauge hf={pos.hf} trigger={pol?.params.trigger} size={210} />
        {pol ? (
          <Kv items={[
            ['Loan', name(pos)],
            ['Trigger and target', `${fmtHf(pol.params.trigger)} → ${fmtHf(pol.params.target)}`],
            ['Set aside for this loan', cash(pol.allocation)],
            ['Set aside in total', <>{allocated.main}{allocated.rest ? ` ${allocated.rest}` : ''}</>],
            ['Limit per repayment', cash(pol.params.maxPerExecution)],
            ['Left of today’s limit', cash(pol.remainingDaily)],
          ]} />
        ) : (
          <p className="small secondary">Nothing repays the {name(pos)} loan if {asset} falls. Set a trigger and a limit to protect it.</p>
        )}
        <Link className="btn btn-primary btn-block" href={`/protect?loan=${pos.market.key}`}><IShield size={17} />{pol ? 'Manage protection' : 'Protect this loan'}</Link>
      </section>
    </div>
  );
}

function RecentActivity({ items, partial, status, error, net }: { items: ActivityItem[]; partial: boolean; status: 'idle' | 'loading' | 'ok' | 'error'; error?: string | null; net: ReturnType<typeof useApp>['net'] }) {
  const recent = items.slice(0, 5);
  return (
    <section className="card" aria-labelledby="recent-activity-title">
      <div className="card-header">
        <h2 id="recent-activity-title" className="card-title">Recent activity</h2>
        <Link className="btn btn-ghost btn-sm" href="/activity">View all<IArrowRight size={16} /></Link>
      </div>
      {status === 'error' && <Notice tone="danger" role="alert" title="Could not read events">{error ?? 'The events could not be read.'}</Notice>}
      {status !== 'error' && status !== 'ok' && items.length === 0 && <Skeleton lines={3} label="Reading events" />}
      {status === 'ok' && items.length === 0 && <EmptyState icon={<IPulse />} title={partial ? 'No recent events found' : 'No activity yet'} body={partial ? 'The Arc explorer did not answer, so only the latest blocks were read. Older events may exist.' : 'Deposits, policy changes and repayments for this wallet show up here.'} action={net.readOnly ? undefined : <Link className="btn btn-secondary" href="/reserve">Add to the reserve</Link>} />}
      {recent.length > 0 && <ActivityList items={recent} net={net} />}
    </section>
  );
}

function CardHead({ pos, badge }: { pos: PositionLive; badge: React.ReactNode }) {
  return (
    <div className="card-header mb-0">
      <Pair c={{ symbol: pos.market.collateral.symbol, color: 'var(--btc)' }} d={{ symbol: pos.market.debt, color: 'var(--usdc)' }} sub={pos.market.label} />
      {badge}
    </div>
  );
}

function StalePrice({ pos }: { pos: PositionLive }) {
  const { data } = usePortfolio();
  const age = data!.blockTime - pos.priceUpdatedAt;
  if (age <= data!.maxOracleAge) return null;
  return <Notice tone="warning" role="status" title={`The ${assetName(pos.market.collateral.symbol)} price is out of date`}>Last update {fmtDate(pos.priceUpdatedAt)}. Repayments wait until the price updates again; nothing for you to do.</Notice>;
}

/** The figures every loan card shows, in the same order. */
function LoanFigures({ pos, net, children }: { pos: PositionLive; net: ReturnType<typeof useApp>['net']; children?: React.ReactNode }) {
  const stable = pos.market.debt;
  const dec = net.tokens[stable].decimals;
  return (
    <dl className="figures is-3">
      <div><dt>Debt</dt><dd>{fmtMoney(pos.debt, stable, dec, 2)}</dd></div>
      <div><dt>Collateral</dt><dd>{fmtMoney(pos.collateralValue, stable, dec, 2)}<small>{exactAmount(pos.collateral, pos.market.collateral.decimals, 4)} {assetName(pos.market.collateral.symbol)}</small></dd></div>
      {children}
    </dl>
  );
}

function UnprotectedCard({ pos, net }: { pos: PositionLive; net: ReturnType<typeof useApp>['net'] }) {
  const stable = pos.market.debt;
  const liq = liquidationPrice(pos.price, pos);
  const pct = distanceToLiquidationPct(pos.price, liq);
  return (
    <article className="card stack" aria-label={`${pos.market.label}, not protected`}>
      <CardHead pos={pos} badge={<PolicyBadge status="none" />} />
      <div className="stack-sm">
        <HealthBadge hf={pos.hf} />
        <HealthBar hf={pos.hf} />
      </div>
      <LoanFigures pos={pos} net={net}>
        <div><dt>Liquidation price</dt><dd>{liq ? fmtMoney(liq, stable, pos.feedDecimals) : '—'}{pct !== null && <small>{pct.toFixed(1)} % below now</small>}</dd></div>
      </LoanFigures>
      <StalePrice pos={pos} />
      <Link className="btn btn-primary justify-self-start" href={`/protect?loan=${pos.market.key}`}><IShield size={17} />Protect this loan</Link>
    </article>
  );
}

function ProtectedCard({ pos, pol, net }: { pos: PositionLive; pol: PolicyLive; net: ReturnType<typeof useApp>['net'] }) {
  const { data, activity, send, busy, readOnly } = usePortfolio();
  const [topUp, setTopUp] = useState(false);
  const stable = pos.market.debt;
  const dec = net.tokens[stable].decimals;
  const cash = (x: bigint) => fmtMoney(x, stable, dec, 2);
  const money = (x: bigint) => fmtMoney(x, stable, pos.feedDecimals);
  const reach = policyReach(pos, pol.params, pol.allocation, dec);
  const pv = reach.pv;
  const liq = liquidationPrice(pos.price, pos);
  const liqAfter = pv.repayAtTrigger > 0n && pv.liquidationPriceRatioAfter > 0n ? priceAt(pos.price, pv.liquidationPriceRatioAfter) : null;
  const covered = pv.repayAtTrigger > 0n ? repaymentsCovered(pol.allocation, pv.repayAtTrigger, pv.tipAtTrigger) : 0;
  const items = activity?.items ?? [];
  const last = items.find((i) => i.kind === 'ProtectionExecuted' && BigInt(i.args.id as bigint) === pol.id);
  const recent = last && last.time !== null && data!.blockTime - last.time < WEEK ? last : null;
  const pm = net.deployment.protectionManager as `0x${string}`;
  const call = (functionName: string, args: unknown[] = [pol.id]) => ({ address: pm, abi: protectionManagerAbi, functionName, args });
  const tooLittle = fundsAlmostEmpty(pol.allocation, dec, pol.params);
  const low = tooLittle || (pv.repayAtTrigger > 0n && pol.allocation < pv.repayAtTrigger + pv.tipAtTrigger);
  const endsSoon = !pol.expired && pol.params.expiry - data!.blockTime < WEEK;
  const paused = pol.status === 'paused';
  const adminPaused = data!.paused;
  const outOfFunds = pol.allocation === 0n;
  const q = pol.quote;
  const canExecute = q?.skip === 'None' && !pol.params.keeperOnly && q.amount > 0n;

  return (
    <article className="card stack" aria-label={`${pos.market.label}, protected`}>
      <CardHead pos={pos} badge={<PolicyBadge status={protectionStatus(pos, pol)} />} />
      {recent && (
        <Notice tone="info" role="status" title={`Repaid ${cash(BigInt(recent.args.amount as bigint))} on ${fmtDate(recent.time!)}`}>
          Liquidation price moved {money(liquidationPriceForDebt(pos.price, pos, BigInt(recent.args.debtBefore as bigint)) ?? 0n)} → <strong>{money(liquidationPriceForDebt(pos.price, pos, BigInt(recent.args.debtAfter as bigint)) ?? 0n)}</strong>.{' '}
          <a className="link" href={explorerTx(net, recent.tx)} target="_blank" rel="noreferrer">See the transaction&nbsp;↗</a>
        </Notice>
      )}
      <div className="stack-sm">
        <HealthBadge hf={pos.hf} trigger={pol.params.trigger} />
        <HealthBar hf={pos.hf} trigger={pol.params.trigger} target={pol.params.target} after={pv.repayAtTrigger > 0n ? pv.hfAfter : null} />
      </div>
      <LoanFigures pos={pos} net={net}>
        <div><dt>Acts if {assetName(pos.market.collateral.symbol)} falls below</dt><dd>{money(reach.startPrice ?? priceAt(pos.price, pv.triggerPriceRatio))}</dd></div>
        <div><dt>Liquidation price</dt><dd>{liq ? money(liq) : '—'}{liqAfter ? <small>{money(liqAfter)} after a repayment</small> : null}</dd></div>
        <div><dt>Protection funds</dt><dd>{cash(pol.allocation)}</dd></div>
        <div><dt>Repayments covered</dt><dd>{reach.tooSmall ? '—' : covered}</dd></div>
      </LoanFigures>
      {low && (
        <Notice tone="warning" role="status" title={outOfFunds ? 'Protection is out of funds' : 'Protection funds are almost empty'}>
          {cash(pol.allocation)} left{pv.repayAtTrigger > 0n ? <>, less than one repayment ({cash(pv.repayAtTrigger + pv.tipAtTrigger)})</> : null}{tooLittle ? ', too little for a 2.00 repayment once the fee is taken out' : ''}. Top up so the next fall is covered.
        </Notice>
      )}
      {!paused && !pol.expired && usedUpToday(pos, pol) && <DailyLimitNotice pos={pos} left={pol.remainingDaily} limit={pol.params.dailyLimit} blockTime={data!.blockTime} action="To be covered before then, raise “Most per day” with Change." />}
      <SmallRepayNotice reach={reach} pos={pos} trigger={pol.params.trigger} action="Use Change to raise the level it repays up to." />
      {endsSoon && <Notice tone="warning" role="status" title={`Protection ends on ${fmtDate(pol.params.expiry)}`}>Change the end date to keep it running.</Notice>}
      {pol.expired && <Notice tone="warning" role="status" title="Protection has ended">Change the end date to turn it back on.</Notice>}
      {paused && <Notice tone="warning" role="status" title="Protection is paused">Nothing repays this loan until you resume it.</Notice>}
      <StalePrice pos={pos} />
      <div className="row-wrap">
        <button className={`btn ${low ? 'btn-primary' : 'btn-secondary'} btn-sm`} disabled={busy || readOnly || adminPaused} title={readOnly ? READ_ONLY_REASON : adminPaused ? 'Top-ups are paused by the admin for now.' : undefined} onClick={() => setTopUp(true)}><IPlus size={16} />Add funds</button>
        {canExecute && (
          <button className="btn btn-secondary btn-sm" disabled={busy || readOnly}
            title={readOnly ? READ_ONLY_REASON : 'Anyone may send a repayment once the price is reached. The fee goes to whoever sends it, here you.'}
            onClick={() => send('Repay now', [{ label: `Repay ${cash(q!.amount)} from the protection funds`, call: call('executeProtection', [pol.id, pol.version]) }])}>Execute now</button>
        )}
        <Link className="btn btn-secondary btn-sm" href={`/protect?loan=${pos.market.key}`}>Change</Link>
        {paused
          ? <button className="btn btn-secondary btn-sm" disabled={busy || readOnly || pol.expired || adminPaused} onClick={() => send('Resume protection', [{ label: 'Resume protection', call: call('resumePolicy') }])}><IPlay size={16} />Resume</button>
          : <button className="btn btn-secondary btn-sm" disabled={busy || readOnly} onClick={() => send('Pause protection', [{ label: 'Pause protection', call: call('pausePolicy') }])}><IPause size={16} />Pause</button>}
      </div>
      {topUp && <TopUpModal pol={pol} onClose={() => setTopUp(false)} />}
    </article>
  );
}
