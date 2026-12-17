'use client';

/** How one loan is drawn across the app: its health chart, its figures, and amounts kept apart per stablecoin. */
import type { ReactNode } from 'react';
import { HealthChart, type Rule, type Series } from './charts';
import { useApp } from '@/lib/app-state';
import type { PolicyLive, PositionLive } from '@/lib/hedgora';
import { STABLES, type Stable } from '@/lib/chain';
import { MAX_UINT, assetName, fmtMoney, previewLocal, type Terms } from '@/lib/presets';
import { riskTier, toNum } from '@/lib/risk';

/** The policy that protects a loan now, if any. */
export const policyOf = (p: PositionLive, policies: PolicyLive[]) => (p.livePolicyId > 0n ? policies.find((x) => x.id === p.livePolicyId) : undefined);

/** Lowest health factor first; loans without debt last. */
export const byRisk = (a: PositionLive, b: PositionLive) => {
  const x = a.hf ?? MAX_UINT, y = b.hf ?? MAX_UINT;
  return x < y ? -1 : x > y ? 1 : 0;
};
/** A loan at or below its trigger, close to liquidation, or whose protection cannot act. */
export function needsAttention(p: PositionLive, pol: PolicyLive | undefined) {
  if (p.hf === null) return false;
  const tier = riskTier(p.hf, pol?.params.trigger);
  return tier === 'risk' || tier === 'critical' || (!!pol && (pol.expired || pol.status === 'paused' || pol.allocation === 0n));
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
  const asset = assetName(pos.market.collateral.symbol);
  return (
    <HealthChart from={from} to={to} step={(to - from) / 100} series={series} rules={rules} marker={price} yMax={yMax} height={height}
      xTicks={[from + (to - from) * 0.04, liq, price].filter((x, i, a) => i === 0 || x - a[i - 1] > (to - from) * 0.16)} fmtX={fmt} tipTitle={(p) => `${asset} at ${fmt(p)}`}
      label={`Health factor against the ${asset} price. Now ${hf.toFixed(2)} at ${fmt(price)}; liquidation at ${fmt(liq)}${trigger ? `; trigger ${trigger.toFixed(2)}` : ''}.`} />
  );
}
