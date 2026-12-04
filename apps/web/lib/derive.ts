import { compute, w, type RiskResult } from './risk';
import type { Policy, Position } from './demo';

export interface PositionView { p: Position; policy?: Policy; r: RiskResult }

export function viewPosition(p: Position, policies: Policy[]): PositionView {
  const policy = policies.find((x) => x.positionId === p.id && x.status !== 'revoked');
  const r = compute({
    quantity: p.collateral.quantity, price: p.collateral.price, debt: p.debt.amount, lt: p.lt,
    trigger: policy?.trigger ?? w('1.3'), target: policy?.target ?? w('1.6'),
    allocation: policy?.status === 'active' ? policy.allocation : 0n,
    maxPerExecution: policy?.maxPerExecution ?? 0n,
    remainingDaily: policy ? policy.dailyLimit - policy.spentToday : 0n,
  });
  return { p, policy, r };
}

/** Policies whose position borrows `asset`. Each policy draws only on the reserve of its own debt asset. */
export function policiesIn(asset: string, policies: Policy[], positions: Position[]) {
  return policies.filter((p) => positions.find((x) => x.id === p.positionId)?.debt.symbol === asset);
}

export function reserveSummary(reserve: { totalDeposited: bigint; totalWithdrawn: bigint; usedForRepayments: bigint }, policies: Policy[]) {
  const current = reserve.totalDeposited - reserve.totalWithdrawn - reserve.usedForRepayments;
  const allocated = policies.filter((p) => p.status === 'active' || p.status === 'paused').reduce((s, p) => s + p.allocation, 0n);
  return { current, allocated, free: current - allocated };
}
