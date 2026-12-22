'use client';

import type { ReactNode } from 'react';
import { PageHeader } from '@/components/app-shell';
import { SimArt } from '@/components/art';
import { IArrowRight, IGauge, ITrendDown, IVault } from '@/components/icons';
import { PageHero } from '@/components/page-intro';
import { RiskSimulator } from '@/components/simulator';
import { fmtTok, priceWad, toWadUnits } from '@/components/hedgora-ui';
import { SKIP_TEXT } from '@/lib/hedgora';
import { usePortfolio } from '@/lib/portfolio';
import { fmtHf } from '@/lib/risk';
import type { Policy, Position } from '@/lib/types';

export default function SimulatorPage() {
  const { data } = usePortfolio();
  const positions: Position[] = [];
  const policies: Policy[] = [];
  const onchain: Record<string, ReactNode> = {};

  // Live positions of the connected wallet become starting points. Nothing is shown without a wallet.
  for (const p of data?.positions ?? []) {
    if (p.debt === 0n && p.collateral === 0n) continue;
    const dec = 6;
    const id = p.market.key;
    positions.push({
      id, protocol: p.market.mock ? `${p.market.label} (testnet mock)` : p.market.label, adapter: p.market.mock ? 'mock' : 'morpho',
      collateral: { symbol: p.market.collateral.symbol, color: 'var(--accent)', quantity: toWadUnits(p.collateral, p.market.collateral.decimals), price: priceWad(p) },
      debt: { symbol: p.market.debt, color: 'var(--accent)', amount: toWadUnits(p.debt, dec) },
      lt: p.lt, supported: true, updatedBlock: data!.block.toString(),
    });
    const pol = data!.policies.find((x) => x.id === p.livePolicyId);
    if (!pol) continue;
    policies.push({
      id: Number(pol.id), positionId: id, status: pol.status === 'active' && !pol.expired ? 'active' : pol.status === 'paused' ? 'paused' : 'expired',
      version: pol.version, trigger: pol.params.trigger, target: pol.params.target,
      maxPerExecution: toWadUnits(pol.params.maxPerExecution, dec), dailyLimit: toWadUnits(pol.params.dailyLimit, dec),
      spentWindow: toWadUnits(pol.params.dailyLimit - pol.remainingDaily, dec), cooldownMin: Math.round(pol.params.cooldown / 60),
      expiry: new Date(pol.params.expiry * 1000).toISOString(), allocation: toWadUnits(pol.allocation, dec),
      tipBps: pol.params.tipBps, tipMax: toWadUnits(pol.params.tipMax, dec),
    });
    const q = pol.quote;
    onchain[id] = q ? (
      <>
        <div className="between"><strong className="tiny">On-chain quote() · policy #{pol.id.toString()}</strong><span className="badge">block {data!.block.toString()}</span></div>
        <p className="tiny m-0">
          {q.skip === 'None'
            ? <>The keeper would repay <strong>{fmtTok(q.amount, dec, 6)} {p.market.debt}</strong> now (target needs {fmtTok(q.desired, dec, 6)}). HF {fmtHf(q.hf)}.</>
            : <>{SKIP_TEXT[q.skip]}</>}
        </p>
        <p className="tiny muted m-0">This is what the contract itself computes; the estimate above uses the same arithmetic and rounding.</p>
      </>
    ) : null;
  }

  return (
    <div className="page-container">
      <PageHeader title="Risk Simulator" sub="See what a price move does to a loan and what your protection would repay. Nothing here sends a transaction." />
      <PageHero id="sim-hero" title="Try a price fall before it happens" art={<SimArt />}
        body="Move the price and compare the same loan with and without a repayment." />
      <RiskSimulator positions={positions} policies={policies} onchain={onchain} />
      <section className="card" aria-labelledby="sim-flow">
        <h2 id="sim-flow" className="card-title mb-4">What the simulator follows</h2>
        <ol className="list-plain flow-row">
          <li><span className="icon-tile is-danger" aria-hidden><ITrendDown size={20} /></span><b>The price falls</b><span>Your collateral is worth less.</span></li>
          <li className="flow-arrow" aria-hidden><IArrowRight size={20} /></li>
          <li><span className="icon-tile is-warning" aria-hidden><IGauge size={20} /></span><b>The trigger is reached</b><span>The health factor hits the level you set.</span></li>
          <li className="flow-arrow" aria-hidden><IArrowRight size={20} /></li>
          <li><span className="icon-tile is-success" aria-hidden><IVault size={20} /></span><b>The reserve repays</b><span>Within your limits, so the debt is smaller.</span></li>
        </ol>
      </section>
      <details className="card fold">
        <summary>How the estimate is computed</summary>
        <p className="small secondary measure mt-2">Health factor = collateral × price × liquidation threshold ÷ debt, for one collateral, with the same integer arithmetic and rounding as the ProtectionManager contract.
          &quot;Start from&quot; lists the connected wallet&apos;s loans; for a protected loan the contract&apos;s own quote is shown next to the estimate. Other lending protocols follow their own risk model.</p>
      </details>
    </div>
  );
}
