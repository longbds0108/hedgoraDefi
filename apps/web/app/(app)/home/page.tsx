'use client';

/**
 * Home: one card per loan with its health, the next action, and the last few events. A wallet that is not connected
 * sees the three steps to protect a loan. Figures come from the chain; a read error shows as an error.
 */
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { PageHeader } from '@/components/app-shell';
import { SourceGate } from '@/components/source-gate';
import { BlockStamp, LiveData, TxPanel, fmtDate, fmtTok } from '@/components/hedgora-ui';
import { ActivityTable } from '@/components/activity-table';
import { EmptyState, HealthBadge, HealthBar, HfValue, Notice, Pair, PolicyBadge, Skeleton, Stepper } from '@/components/ui';
import { InfoTip } from '@/components/info-tip';
import { IGauge, IList, IPause, IPlay, IPlus, IShield, IWallet } from '@/components/icons';
import { TopUpModal } from '@/components/policy-manage';
import { TestLoan } from '@/components/test-loan';
import { PreviousVersion } from '@/components/previous-version';
import { protectionManagerAbi } from '@/lib/abi';
import { useApp } from '@/lib/app-state';
import { READ_ONLY_REASON, explorerTx } from '@/lib/chain';
import type { ActivityItem, PolicyLive, PositionLive } from '@/lib/hedgora';
import { usePortfolio } from '@/lib/portfolio';
import {
  assetName, distanceToLiquidationPct, fmtMoney, fundsAlmostEmpty, liquidationPrice, liquidationPriceForDebt, previewLocal, priceAt, repaymentsCovered,
} from '@/lib/presets';

const WEEK = 7 * 86400;

export default function HomePage() {
  const { source } = useApp();
  return (
    <div className="page-container">
      <PageHeader title="Home" sub="Your loans, what protects them, and what happened last." actions={source === 'live' ? <BlockStamp /> : undefined} />
      {source === 'disconnected' ? <Welcome /> : <SourceGate what="your loans" live={<LiveData what="your loans"><HomeLive /></LiveData>} />}
    </div>
  );
}

/** The three steps, in order. The connect button is the one primary action on the page while the wallet is not connected. */
function GetStarted({ connected, loans, protectedCount, onConnect, connecting }: { connected: boolean; loans: number; protectedCount: number; onConnect?: () => void; connecting?: boolean }) {
  const done = [connected, loans > 0, protectedCount > 0];
  const current = done.filter(Boolean).length;
  if (current === 3) return <p className="small muted">Get started: 3 of 3 done.</p>;
  return (
    <section className="stack-sm" aria-labelledby="get-started-title">
      <h2 id="get-started-title" className="card-title">Get started</h2>
      <Stepper label="Get started" current={current} steps={[
        { label: 'Connect wallet', sub: 'Your loans on Arc Testnet are read from the chain.' },
        { label: 'Borrow a test loan', sub: 'Hedgora’s test market takes Circle’s testnet cirBTC, or mcirBTC when no cirBTC is held.' },
        { label: 'Protect it', sub: 'Choose a preset and sign once. Protection funds stay in your reserve until a repayment.' },
      ]} />
      {!connected && onConnect && (
        <button className="btn btn-primary justify-self-start" onClick={onConnect} disabled={connecting} aria-busy={connecting}>
          <IWallet size={16} />{connecting ? 'Connecting…' : 'Connect wallet'}
        </button>
      )}
    </section>
  );
}

function Welcome() {
  const { connect, connecting } = useApp();
  return (
    <section className="card stack" aria-labelledby="welcome-title">
      <div>
        <h2 id="welcome-title" className="card-title card-title-lg">Protect a loan from liquidation</h2>
        <p className="card-sub">
          Set aside a little USDC or EURC. If BTC falls, it repays part of your loan before the loan can be
          liquidated. <InfoTip term="Liquidation">A loan is liquidated when its health factor drops below 1.00: the collateral is sold to repay the debt, and the borrower keeps what is left.</InfoTip>
        </p>
      </div>
      <GetStarted connected={false} loans={0} protectedCount={0} onConnect={connect} connecting={connecting} />
      <p className="small muted">
        <IGauge size={14} /> Want to see the numbers first? <Link className="link" href="/simulator">Try the simulator</Link>, no wallet needed.
      </p>
    </section>
  );
}

function HomeLive() {
  const { net } = useApp();
  return <HomeLoans net={net} />;
}

function HomeLoans({ net }: { net: ReturnType<typeof useApp>['net'] }) {
  const { data, activity, activityStatus, activityError, loadActivity } = usePortfolio();
  const ready = !!data;
  useEffect(() => { if (ready) loadActivity(); }, [ready, loadActivity]);
  const d = data!;
  const loans = d.positions.filter((p) => p.debt > 0n);
  const protectedCount = loans.filter((p) => p.livePolicyId > 0n).length;
  const adminPaused = d.pausedUntil > d.blockTime;
  const items = activity?.items ?? [];

  return (
    <div className="stack">
      <TxPanel />
      {adminPaused && (
        <Notice tone="warning" role="status" title={`New protection is paused until ${fmtDate(d.pausedUntil)}`}>
          The admin paused new protection and top-ups. Existing protection keeps repaying, and you can still stop it and take funds back.
        </Notice>
      )}
      {loans.length === 0 ? (
        <>
          <GetStarted connected loans={0} protectedCount={0} />
          <TestLoan />
        </>
      ) : (
        <>
          <GetStarted connected loans={loans.length} protectedCount={protectedCount} />
          <section className="stack-sm" aria-labelledby="loan-health-title">
            <h2 id="loan-health-title" className="card-title">Loan health <InfoTip term="Health factor">Collateral value × liquidation threshold ÷ debt. Below 1.00 the loan can be liquidated; higher is safer.</InfoTip></h2>
            <div className="grid-2">
              {loans.map((p) => {
                const pol = p.livePolicyId > 0n ? d.policies.find((x) => x.id === p.livePolicyId) : undefined;
                return pol
                  ? <ProtectedCard key={p.market.key} pos={p} pol={pol} net={net} />
                  : <UnprotectedCard key={p.market.key} pos={p} net={net} />;
              })}
            </div>
          </section>
        </>
      )}
      <RecentActivity items={items} status={activityStatus} error={activityError} net={net} />
      <PreviousVersion />
    </div>
  );
}

function RecentActivity({ items, status, error, net }: { items: ActivityItem[]; status: 'idle' | 'loading' | 'ok' | 'error'; error?: string | null; net: ReturnType<typeof useApp>['net'] }) {
  const recent = items.slice(0, 5);
  return (
    <section className="card stack-sm" aria-labelledby="recent-activity-title">
      <div className="card-header mb-0">
        <h2 id="recent-activity-title" className="card-title">Recent activity</h2>
        <Link className="link small" href="/activity">All activity</Link>
      </div>
      {status === 'error' && <Notice tone="danger" role="alert" title="Could not read events">{error ?? 'The events could not be read.'}</Notice>}
      {status !== 'error' && status !== 'ok' && items.length === 0 && <Skeleton lines={3} label="Reading events" />}
      {status === 'ok' && items.length === 0 && <EmptyState icon={<IList />} title="No activity yet" body="Deposits, policy changes and repayments for this wallet show up here." />}
      {recent.length > 0 && <ActivityTable items={recent} net={net} compact />}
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

/** Debt and collateral in one row each, so the card reads the same for every loan. */
function LoanFigures({ pos, net }: { pos: PositionLive; net: ReturnType<typeof useApp>['net'] }) {
  const stable = pos.market.debt;
  const dec = net.tokens[stable].decimals;
  return (
    <dl className="kv">
      <div><dt>Debt</dt><dd className="num">{fmtMoney(pos.debt, stable, dec, 2)}</dd></div>
      <div><dt>Collateral</dt><dd className="num">{fmtTok(pos.collateral, pos.market.collateral.decimals, 6)} {assetName(pos.market.collateral.symbol)}</dd></div>
    </dl>
  );
}

function UnprotectedCard({ pos, net }: { pos: PositionLive; net: ReturnType<typeof useApp>['net'] }) {
  const stable = pos.market.debt;
  const liq = liquidationPrice(pos.price, pos);
  const pct = distanceToLiquidationPct(pos.price, liq);
  return (
    <article className="card stack" aria-label={`${pos.market.label}, not protected`}>
      <CardHead pos={pos} badge={<span className="badge"><span className="glyph" aria-hidden>○</span>Not protected</span>} />
      <div className="stack-sm">
        <HealthBadge hf={pos.hf} />
        <HealthBar hf={pos.hf} />
      </div>
      <LoanFigures pos={pos} net={net} />
      <div className="stack-sm">
        <span className="tiny muted">Liquidation price</span>
        <span className="fs-2xl num">{liq ? fmtMoney(liq, stable, pos.feedDecimals) : '—'}</span>
        <span className="small">{pct !== null ? <>{assetName(pos.market.collateral.symbol)} is {pct.toFixed(1)} % above it, at {fmtMoney(pos.price, stable, pos.feedDecimals)}.</> : null}</span>
      </div>
      <StalePrice pos={pos} />
      <div className="row-wrap">
        <Link className="btn btn-primary btn-sm" href={`/protect?loan=${pos.market.key}`}><IShield size={16} />Protect this loan</Link>
      </div>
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
  const pv = previewLocal(pos, pol.params, pol.allocation);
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

  const status: 'expired' | 'paused' | 'active' = pol.expired ? 'expired' : paused ? 'paused' : 'active';

  return (
    <article className="card stack" aria-label={`${pos.market.label}, protected`}>
      <CardHead pos={pos} badge={
        outOfFunds
          ? <span className="badge badge-warning"><span className="glyph" aria-hidden>!</span>Out of funds</span>
          : <PolicyBadge status={status} />
      } />
      {recent && (
        <Notice tone="info" role="status" title={`Repaid ${cash(BigInt(recent.args.amount as bigint))} on ${fmtDate(recent.time!)}`}>
          Liquidation price moved {money(liquidationPriceForDebt(pos.price, pos, BigInt(recent.args.debtBefore as bigint)) ?? 0n)} → <strong>{money(liquidationPriceForDebt(pos.price, pos, BigInt(recent.args.debtAfter as bigint)) ?? 0n)}</strong>.{' '}
          <a className="link" href={explorerTx(net, recent.tx)} target="_blank" rel="noreferrer">See the transaction ↗</a>
        </Notice>
      )}
      <div className="stack-sm">
        <HealthBadge hf={pos.hf} trigger={pol.params.trigger} />
        <HealthBar hf={pos.hf} trigger={pol.params.trigger} target={pol.params.target} after={pv.repayAtTrigger > 0n ? pv.hfAfter : null} />
      </div>
      <LoanFigures pos={pos} net={net} />
      <div className="grid-2 gap-3">
        <div className="stack-sm"><span className="tiny muted">Acts if {assetName(pos.market.collateral.symbol)} falls below</span><span className="fs-xl num">{money(priceAt(pos.price, pv.triggerPriceRatio))}</span></div>
        <div className="stack-sm">
          <span className="tiny muted">Liquidation price {liqAfter ? 'before → after protection' : ''}</span>
          <span className="fs-xl num">{liq ? money(liq) : '—'}{liqAfter ? <> → {money(liqAfter)}</> : null}</span>
        </div>
        <div className="stack-sm"><span className="tiny muted">Protection funds</span><span>{cash(pol.allocation)}</span></div>
        <div className="stack-sm"><span className="tiny muted">Repayments covered</span><span>{covered}</span></div>
      </div>
      <span className="tiny muted">Health factor <HfValue hf={pos.hf} trigger={pol.params.trigger} /> <InfoTip term="Health factor">Collateral value × liquidation threshold ÷ debt. Below 1.00 the loan can be liquidated; higher is safer. Hedgora repays when it falls to the trigger.</InfoTip></span>
      {low && (
        <Notice tone="warning" role="status" title={outOfFunds ? 'Protection is out of funds' : 'Protection funds are almost empty'}>
          {cash(pol.allocation)} left{pv.repayAtTrigger > 0n ? <>, less than one repayment ({cash(pv.repayAtTrigger + pv.tipAtTrigger)})</> : null}{tooLittle ? ', too little for a 2.00 repayment once the fee is taken out' : ''}. Top up so the next fall is covered.
        </Notice>
      )}
      {endsSoon && <Notice tone="warning" role="status" title={`Protection ends on ${fmtDate(pol.params.expiry)}`}>Change the end date to keep it running.</Notice>}
      {pol.expired && <Notice tone="warning" role="status" title="Protection has ended">Change the end date to turn it back on.</Notice>}
      {paused && <Notice tone="warning" role="status" title="Protection is paused">Nothing repays this loan until you resume it.</Notice>}
      <StalePrice pos={pos} />
      <div className="row-wrap">
        <button className={`btn ${low ? 'btn-primary' : 'btn-secondary'} btn-sm`} disabled={busy || readOnly || adminPaused} title={readOnly ? READ_ONLY_REASON : adminPaused ? 'Top-ups are paused by the admin for now.' : undefined} onClick={() => setTopUp(true)}><IPlus size={14} />Add funds</button>
        {canExecute && (
          <button className="btn btn-secondary btn-sm" disabled={busy || readOnly}
            title={readOnly ? READ_ONLY_REASON : 'Anyone may send a repayment once the price is reached. The fee goes to whoever sends it, here you.'}
            onClick={() => send('Repay now', [{ label: `Repay ${cash(q!.amount)} from the protection funds`, call: call('executeProtection', [pol.id, pol.version]) }])}>Execute now</button>
        )}
        <Link className="btn btn-secondary btn-sm" href={`/protect?loan=${pos.market.key}`}>Change</Link>
        {paused
          ? <button className="btn btn-secondary btn-sm" disabled={busy || readOnly || pol.expired || adminPaused} onClick={() => send('Resume protection', [{ label: 'Resume protection', call: call('resumePolicy') }])}><IPlay size={14} />Resume</button>
          : <button className="btn btn-secondary btn-sm" disabled={busy || readOnly} onClick={() => send('Pause protection', [{ label: 'Pause protection', call: call('pausePolicy') }])}><IPause size={14} />Pause</button>}
      </div>
      {topUp && <TopUpModal pol={pol} onClose={() => setTopUp(false)} />}
    </article>
  );
}
