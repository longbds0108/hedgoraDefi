'use client';

/** Home: one card per loan, prices first. Protected, not protected, or recently acted; warnings only when they apply. */
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { PageHeader } from '@/components/app-shell';
import { SourceGate } from '@/components/source-gate';
import { BlockStamp, LiveData, TxPanel, fmtDate } from '@/components/hedgora-ui';
import { HfValue, Notice, Pair, PolicyBadge } from '@/components/ui';
import { InfoTip } from '@/components/info-tip';
import { IGauge, IPause, IPlay, IPlus, IShield, IWallet } from '@/components/icons';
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

function Welcome() {
  const { net, connect, connecting } = useApp();
  return (
    <section className="card stack" aria-labelledby="welcome-title">
      <div>
        <h2 id="welcome-title" className="card-title" style={{ fontSize: 20 }}>Protect a loan from liquidation</h2>
        <p className="card-sub">Set aside a little USDC or EURC. If BTC falls, it repays part of your loan before the loan can be liquidated.</p>
      </div>
      <div className="grid-2">
        <div className="inset stack-sm">
          <div className="row-wrap" style={{ gap: 8 }}><IWallet size={18} /><strong>Connect wallet</strong></div>
          <p className="small muted">See your loans on {net.label} and protect one.</p>
          <button className="btn btn-primary" onClick={connect} disabled={connecting} style={{ justifySelf: 'start' }}>{connecting ? 'Connecting…' : 'Connect wallet'}</button>
        </div>
        <div className="inset stack-sm">
          <div className="row-wrap" style={{ gap: 8 }}><IGauge size={18} /><strong>Try the simulator</strong></div>
          <p className="small muted">See how a repayment moves the liquidation price. No wallet needed.</p>
          <Link className="btn btn-secondary" href="/simulator" style={{ justifySelf: 'start' }}>Try the simulator</Link>
        </div>
      </div>
    </section>
  );
}

function HomeLive() {
  const { data, activity, loadActivity } = usePortfolio();
  const ready = !!data;
  useEffect(() => { if (ready) loadActivity(); }, [ready, loadActivity]);
  const d = data!;
  const loans = d.positions.filter((p) => p.debt > 0n);
  const adminPaused = d.pausedUntil > d.blockTime;

  return (
    <div className="stack">
      <TxPanel />
      {adminPaused && (
        <Notice tone="warning" role="status" title={`New protection is paused until ${fmtDate(d.pausedUntil)}`}>
          The admin paused new protection and top-ups. Existing protection keeps repaying, and you can still stop it and take funds back.
        </Notice>
      )}
      <PreviousVersion />
      {loans.length === 0 ? <TestLoan /> : (
        <div className="grid-2">
          {loans.map((p) => {
            const pol = p.livePolicyId > 0n ? d.policies.find((x) => x.id === p.livePolicyId) : undefined;
            return pol ? <ProtectedCard key={p.market.key} pos={p} pol={pol} items={activity?.items ?? []} /> : <UnprotectedCard key={p.market.key} pos={p} />;
          })}
        </div>
      )}
    </div>
  );
}

function CardHead({ pos, badge }: { pos: PositionLive; badge: React.ReactNode }) {
  return (
    <div className="card-header" style={{ marginBottom: 0 }}>
      <Pair c={{ symbol: pos.market.collateral.symbol, color: '#f7931a' }} d={{ symbol: pos.market.debt, color: '#2775ca' }} sub={pos.market.label} />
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

function UnprotectedCard({ pos }: { pos: PositionLive }) {
  const stable = pos.market.debt;
  const liq = liquidationPrice(pos.price, pos);
  const pct = distanceToLiquidationPct(pos.price, liq);
  return (
    <div className="card stack">
      <CardHead pos={pos} badge={<PolicyBadge status="none" />} />
      <div className="stack-sm">
        <span className="tiny muted">Liquidation price</span>
        <span style={{ fontSize: 26, fontVariantNumeric: 'tabular-nums' }}>{liq ? fmtMoney(liq, stable, pos.feedDecimals) : '—'}</span>
        <span className="small">{pct !== null ? <>{assetName(pos.market.collateral.symbol)} is {pct.toFixed(1)} % above it, at {fmtMoney(pos.price, stable, pos.feedDecimals)}.</> : null} <span className="tiny muted">Health factor <HfValue hf={pos.hf} /> <InfoTip term="Health factor">Collateral value × liquidation threshold ÷ debt. Below 1.00 the loan can be liquidated; higher is safer.</InfoTip></span></span>
      </div>
      <StalePrice pos={pos} />
      <Link className="btn btn-primary" href={`/protect?loan=${pos.market.key}`} style={{ justifySelf: 'start' }}><IShield size={16} />Protect this loan</Link>
    </div>
  );
}

function ProtectedCard({ pos, pol, items }: { pos: PositionLive; pol: PolicyLive; items: ActivityItem[] }) {
  const { net } = useApp();
  const { data, send, busy, readOnly } = usePortfolio();
  const [topUp, setTopUp] = useState(false);
  const stable = pos.market.debt;
  const dec = net.tokens[stable].decimals;
  const cash = (x: bigint) => fmtMoney(x, stable, dec, 2);
  const money = (x: bigint) => fmtMoney(x, stable, pos.feedDecimals);
  const pv = previewLocal(pos, pol.params, pol.allocation);
  const liq = liquidationPrice(pos.price, pos);
  const covered = pv.repayAtTrigger > 0n ? repaymentsCovered(pol.allocation, pv.repayAtTrigger, pv.tipAtTrigger) : 0;
  const last = items.find((i) => i.kind === 'ProtectionExecuted' && BigInt(i.args.id as bigint) === pol.id);
  const recent = last && last.time !== null && data!.blockTime - last.time < WEEK ? last : null;
  const pm = net.deployment.protectionManager as `0x${string}`;
  const call = (functionName: string) => ({ address: pm, abi: protectionManagerAbi, functionName, args: [pol.id] });
  const tooLittle = fundsAlmostEmpty(pol.allocation, dec, pol.params);
  const low = tooLittle || (pv.repayAtTrigger > 0n && pol.allocation < pv.repayAtTrigger + pv.tipAtTrigger);
  const endsSoon = !pol.expired && pol.params.expiry - data!.blockTime < WEEK;
  const paused = pol.status === 'paused';
  const adminPaused = data!.paused;

  return (
    <div className="card stack">
      <CardHead pos={pos} badge={<PolicyBadge status={pol.expired ? 'expired' : paused ? 'paused' : 'active'} />} />
      {recent && (
        <Notice tone="info" role="status" title={`Repaid ${cash(BigInt(recent.args.amount as bigint))} on ${fmtDate(recent.time!)}`}>
          Liquidation price moved {money(liquidationPriceForDebt(pos.price, pos, BigInt(recent.args.debtBefore as bigint)) ?? 0n)} → <strong>{money(liquidationPriceForDebt(pos.price, pos, BigInt(recent.args.debtAfter as bigint)) ?? 0n)}</strong>.{' '}
          <a className="link" href={explorerTx(net, recent.tx)} target="_blank" rel="noreferrer">See the transaction ↗</a>
        </Notice>
      )}
      <div className="grid-2" style={{ gap: 12 }}>
        <div className="stack-sm"><span className="tiny muted">Acts if {assetName(pos.market.collateral.symbol)} falls below</span><span style={{ fontSize: 22, fontVariantNumeric: 'tabular-nums' }}>{money(priceAt(pos.price, pv.triggerPriceRatio))}</span></div>
        <div className="stack-sm"><span className="tiny muted">Liquidation price</span><span style={{ fontSize: 22, fontVariantNumeric: 'tabular-nums' }}>{liq ? money(liq) : '—'}</span></div>
        <div className="stack-sm"><span className="tiny muted">Protection funds</span><span>{cash(pol.allocation)}</span></div>
        <div className="stack-sm"><span className="tiny muted">Repayments covered</span><span>{covered}</span></div>
      </div>
      <span className="tiny muted">Health factor <HfValue hf={pos.hf} trigger={pol.params.trigger} /> <InfoTip term="Health factor">Collateral value × liquidation threshold ÷ debt. Below 1.00 the loan can be liquidated; higher is safer. Hedgora repays when it falls to the trigger.</InfoTip></span>
      {low && (
        <Notice tone="warning" role="status" title="Protection funds are almost empty">
          {cash(pol.allocation)} left{pv.repayAtTrigger > 0n ? <>, less than one repayment ({cash(pv.repayAtTrigger + pv.tipAtTrigger)})</> : null}{tooLittle ? ', too little for a 2.00 repayment once the fee is taken out' : ''}. Top up so the next fall is covered.
        </Notice>
      )}
      {endsSoon && <Notice tone="warning" role="status" title={`Protection ends on ${fmtDate(pol.params.expiry)}`}>Change the end date to keep it running.</Notice>}
      {pol.expired && <Notice tone="warning" role="status" title="Protection has ended">Change the end date to turn it back on.</Notice>}
      {paused && <Notice tone="warning" role="status" title="Protection is paused">Nothing repays this loan until you resume it.</Notice>}
      <StalePrice pos={pos} />
      <div className="row-wrap">
        <button className={`btn ${low ? 'btn-primary' : 'btn-secondary'} btn-sm`} disabled={busy || readOnly || adminPaused} title={readOnly ? READ_ONLY_REASON : adminPaused ? 'Top-ups are paused by the admin for now.' : undefined} onClick={() => setTopUp(true)}><IPlus size={14} />Top up</button>
        <Link className="btn btn-secondary btn-sm" href={`/protect?loan=${pos.market.key}`}>Change</Link>
        {paused
          ? <button className="btn btn-secondary btn-sm" disabled={busy || readOnly || pol.expired || adminPaused} onClick={() => send('Resume protection', [{ label: 'Resume protection', call: call('resumePolicy') }])}><IPlay size={14} />Resume</button>
          : <button className="btn btn-secondary btn-sm" disabled={busy || readOnly} onClick={() => send('Pause protection', [{ label: 'Pause protection', call: call('pausePolicy') }])}><IPause size={14} />Pause</button>}
      </div>
      {topUp && <TopUpModal pol={pol} onClose={() => setTopUp(false)} />}
    </div>
  );
}
