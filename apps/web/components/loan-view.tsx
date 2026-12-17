'use client';

/** How one loan is drawn across the app: its health chart, its figures, and amounts kept apart per stablecoin. */
import type { ReactNode } from 'react';
import { HealthChart, type Rule, type Series } from './charts';
import { useApp } from '@/lib/app-state';
import type { PolicyLive, PositionLive } from '@/lib/hedgora';
import { STABLES, type Stable } from '@/lib/chain';
import { MAX_UINT, assetName, fmtMoney, fundsAlmostEmpty, previewLocal, priceAt, type Terms } from '@/lib/presets';
import { limitBlocksToday, nextLimitReset, policyReach, type Reach } from '@/lib/repay-floor';
import { fmtHf, riskTier, toNum } from '@/lib/risk';
import { fmtDate } from './hedgora-ui';
import { Notice } from './ui';

/** The policy that protects a loan now, if any. */
export const policyOf = (p: PositionLive, policies: PolicyLive[]) => (p.livePolicyId > 0n ? policies.find((x) => x.id === p.livePolicyId) : undefined);

/** Lowest health factor first; loans without debt last. */
export const byRisk = (a: PositionLive, b: PositionLive) => {
  const x = a.hf ?? MAX_UINT, y = b.hf ?? MAX_UINT;
  return x < y ? -1 : x > y ? 1 : 0;
};
/** Nothing more can be repaid today: what is left of the daily limit is too little for a repayment. */
export const usedUpToday = (p: PositionLive, pol: PolicyLive) =>
  limitBlocksToday(p.debt, pol.params, pol.allocation, pol.remainingDaily, 6); // both stablecoins have 6 decimals

/** What a loan's badge says. "Active" only when the policy could send a repayment today. */
export function protectionStatus(p: PositionLive | undefined, pol: PolicyLive | undefined): 'none' | 'expired' | 'paused' | 'empty' | 'limit' | 'active' {
  if (!pol) return 'none';
  if (pol.expired) return 'expired';
  if (pol.status === 'paused') return 'paused';
  if (pol.allocation === 0n) return 'empty';
  return p && usedUpToday(p, pol) ? 'limit' : 'active';
}

/** A loan at or below its trigger, close to liquidation, or whose protection cannot act. */
export function needsAttention(p: PositionLive, pol: PolicyLive | undefined) {
  if (p.hf === null) return false;
  const tier = riskTier(p.hf, pol?.params.trigger);
  if (tier === 'risk' || tier === 'critical') return true;
  if (!pol) return false;
  if (pol.expired || pol.status === 'paused' || pol.allocation === 0n) return true;
  if (fundsAlmostEmpty(pol.allocation, 6, pol.params) && pol.allocation < p.debt) return true;
  if (usedUpToday(p, pol)) return true;
  const reach = policyReach(p, pol.params, pol.allocation, 6); // both stablecoins have 6 decimals
  return reach.tooSmall === 'funds' || (reach.tooSmall === 'levels' && reach.startHf === null);
}

/**
 * Says when a small loan makes protection start lower than its trigger: the repayment there would be under 2.00, which
 * the contract does not send. `action` is what the reader can do about it on this screen.
 */
export function SmallRepayNotice({ reach, pos, trigger, action }: { reach: Reach; pos: PositionLive; trigger: bigint; action?: ReactNode }) {
  if (reach.tooSmall !== 'levels') return null;
  const asset = assetName(pos.market.collateral.symbol);
  const money = (x: bigint) => fmtMoney(x, pos.market.debt, pos.feedDecimals);
  const below = reach.pv.hf !== 0n ? money(priceAt(pos.price, (trigger * 10n ** 18n) / reach.pv.hf)) : null;
  return (
    <Notice tone="warning" role="status" title={reach.startHf === null ? 'This protection cannot act in time' : 'Repayments start lower than the trigger'}>
      With {fmtMoney(pos.debt, pos.market.debt, 6, 2)} owed, the repayment at the trigger{below ? ` (${asset} at ${below})` : ''} would be under 2.00, and the contract does not send one that small.{' '}
      {reach.startHf === null ? 'The loan would reach liquidation first.' : <>The first repayment comes when {asset} falls below <strong>{money(reach.startPrice!)}</strong> (health factor {fmtHf(reach.startHf)}).</>}
      {action ? <> {action}</> : null}
    </Notice>
  );
}

/** Says that today's limit is too far used for another repayment, until when, and what helps before then. */
export function DailyLimitNotice({ pos, left, limit, blockTime, action }: { pos: PositionLive; left: bigint; limit: bigint; blockTime: number; action: ReactNode }) {
  const cash = (x: bigint) => fmtMoney(x, pos.market.debt, 6, 2);
  return (
    <Notice tone="warning" role="status" title="No repayment can be sent today">
      {left > 0n ? <>Only {cash(left)} of the {cash(limit)} daily limit is left, and a repayment must be at least 2.00 plus its fee.</> : <>The daily limit of {cash(limit)} is used up.</>}{' '}
      It starts again on {fmtDate(nextLimitReset(blockTime))}. {action}
    </Notice>
  );
}

/** USDC and EURC amounts side by side: there is no exchange rate here, so they are never added together. */
export function useTotals() {
  const { net } = useApp();
  return (get: (s: Stable) => bigint): { main: ReactNode; rest: string | null; any: boolean } => {
    const parts = STABLES.map((s) => ({ s, x: get(s) })).filter((p) => p.x > 0n).map(({ s, x }) => ({ s, t: fmtMoney(x, s, net.tokens[s].decimals, 2) }));
    if (!parts.length) return { main: fmtMoney(0n, 'USDC', 6, 2), rest: null, any: false };
    return { main: parts[0].t, rest: parts[1] ? `and ${parts[1].t} in ${parts[1].s}` : null, any: true };
  };
}

/** HF is linear in the collateral price, so the curve is the current reading scaled; with a policy, the loan after one repayment is drawn too. */
export function LoanHealthChart({ pos, pol, height }: { pos: PositionLive; pol?: { params: Terms; allocation: bigint }; height?: number }) {
  if (pos.hf === null || pos.price === 0n) return null;
  const hf = toNum(pos.hf);
  const price = Number(pos.price) / 10 ** pos.feedDecimals;
  const sign = pos.market.debt === 'EURC' ? '€' : '$';
  const fmt = (p: number) => `${sign}${Math.round(p).toLocaleString('en-US')}`;
  const liq = price / hf;
  const pv = pol ? previewLocal(pos, pol.params, pol.allocation) : null;
  const trigger = pol ? toNum(pol.params.trigger) : null;
  const trigPrice = trigger ? Math.min(price, (price * trigger) / hf) : 0;
  const lift = pv && pv.repayAtTrigger > 0n && pv.repayAtTrigger < pos.debt ? Number(pos.debt) / Number(pos.debt - pv.repayAtTrigger) : null;
  const from = Math.max(0, Math.min(liq * 0.8, price * 0.6)), to = price * 1.15;
  const series: Series[] = [
    { key: 'now', label: lift ? 'Without a repayment' : 'Health factor', kind: lift ? 'ref' : '1', f: (p) => (hf * p) / price },
    ...(lift ? [{ key: 'after', label: 'After one repayment', kind: '1' as const, f: (p: number) => (p <= trigPrice ? ((hf * p) / price) * lift : null) }] : []),
  ];
  const rules: Rule[] = [
    { value: 1, label: 'Liquidation', kind: 'liq' },
    ...(pol ? [{ value: toNum(pol.params.trigger), label: 'Trigger', kind: 'trig' as const }, { value: toNum(pol.params.target), label: 'Target', kind: 'tgt' as const }] : []),
  ];
  const yMax = Math.min(5, Math.max(2, hf * 1.25, pol ? toNum(pol.params.target) + 0.3 : 0));
  // The liquidation price and the price now come first; the left edge only when there is room for it.
  const gap = (to - from) * 0.24;
  const marks = price - liq > gap ? [liq, price] : [price];
  const ticks = marks[0] - from > gap * 1.2 ? [from + (to - from) * 0.04, ...marks] : marks;
  const asset = assetName(pos.market.collateral.symbol);
  return (
    <HealthChart from={from} to={to} step={(to - from) / 100} series={series} rules={rules} marker={price} yMax={yMax} height={height}
      xTicks={ticks} fmtX={fmt} tipTitle={(p) => `${asset} at ${fmt(p)}`}
      label={`Health factor against the ${asset} price. Now ${hf.toFixed(2)} at ${fmt(price)}; liquidation at ${fmt(liq)}${trigger ? `; trigger ${trigger.toFixed(2)}` : ''}.`} />
  );
}
