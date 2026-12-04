/**
 * DEMO DATA — illustrative only, taken from Blueprint §4 example.
 * Shown exclusively in Demo mode behind a persistent "Demo · simulated data" banner.
 * Contains no transaction hashes and no on-chain addresses on purpose.
 */
import type { Stable } from './chain';
import { divW, w } from './risk';

export type PolicyStatus = 'active' | 'paused' | 'expired' | 'revoked';
export interface Position {
  id: string;
  protocol: string;
  adapter: 'mock' | 'aave-v4' | 'morpho';
  /** Oracle price of one collateral unit, quoted in the debt asset (USD for USDC debt, EUR for EURC debt). */
  collateral: { symbol: string; color: string; quantity: bigint; price: bigint };
  debt: { symbol: Stable; color: string; amount: bigint };
  lt: bigint;
  supported: boolean;
  unsupportedReason?: string;
  updatedBlock: string;
}
export interface Policy {
  id: number;
  positionId: string;
  status: PolicyStatus;
  version: number;
  trigger: bigint;
  target: bigint;
  maxPerExecution: bigint;
  dailyLimit: bigint;
  spentToday: bigint;
  cooldownMin: number;
  expiry: string;
  allocation: bigint;       // currently allocated (remaining)
  lastExecution?: string;
}
export type EventKind = 'repayment' | 'deposit' | 'withdrawal' | 'policy' | 'failed' | 'monitoring';
export interface ActivityEvent {
  id: string;
  kind: EventKind;
  title: string;
  time: string;
  positionId?: string;
  policyId?: number;
  amount?: bigint;
  asset?: Stable;           // defaults to USDC
  status: 'simulated' | 'skipped' | 'simulated-failure';
  detail?: { hfBefore?: bigint; hfAfter?: bigint; debtBefore?: bigint; debtAfter?: bigint; trigger?: string; oracle?: string; reason?: string };
}

export const DEMO_BLOCK = 'demo';
/** Mock EUR/USD rate used only to quote demo cirBTC in euros and to sum portfolio value. Not an oracle. */
export const DEMO_EURUSD = w('1.08');

export const demoPositions: Position[] = [
  {
    id: 'mock-1', protocol: 'Mock Lending', adapter: 'mock',
    collateral: { symbol: 'cirBTC', color: '#f7931a', quantity: w('0.1'), price: w('60000') },
    debt: { symbol: 'USDC', color: '#2775ca', amount: w('3000') },
    lt: w('0.8'), supported: true, updatedBlock: DEMO_BLOCK,
  },
  {
    id: 'mock-2', protocol: 'Mock Lending', adapter: 'mock',
    collateral: { symbol: 'WETH', color: '#627eea', quantity: w('2.5'), price: w('3000') },
    debt: { symbol: 'USDC', color: '#2775ca', amount: w('4600') },
    lt: w('0.825'), supported: true, updatedBlock: DEMO_BLOCK,
  },
  {
    id: 'mock-3', protocol: 'Mock Lending', adapter: 'mock',
    collateral: { symbol: 'cirBTC', color: '#f7931a', quantity: w('0.05'), price: divW(w('60000'), DEMO_EURUSD) },
    debt: { symbol: 'EURC', color: '#1e40af', amount: w('1500') },
    lt: w('0.8'), supported: true, updatedBlock: DEMO_BLOCK,
  },
];

export const demoPolicies: Policy[] = [
  {
    id: 1, positionId: 'mock-1', status: 'active', version: 1,
    trigger: w('1.3'), target: w('1.6'), maxPerExecution: w('1000'), dailyLimit: w('1500'),
    spentToday: w('1000'), cooldownMin: 60, expiry: '2027-03-03', allocation: w('500'),
    lastExecution: '2026-12-03 14:22 UTC',
  },
];

export interface ReserveLedger { totalDeposited: bigint; totalWithdrawn: bigint; usedForRepayments: bigint; walletBalance: bigint }
/** One ledger per stablecoin. A policy only spends the reserve of its own debt asset — no FX inside a repayment. */
export const demoReserves: Record<Stable, ReserveLedger> = {
  USDC: { totalDeposited: w('2500'), totalWithdrawn: 0n, usedForRepayments: w('1000'), walletBalance: w('4250') },
  EURC: { totalDeposited: w('600'), totalWithdrawn: 0n, usedForRepayments: 0n, walletBalance: w('900') },
};

export const demoActivity: ActivityEvent[] = [
  { id: 'e6', kind: 'repayment', title: 'Protection executed', time: '2026-12-03 14:22 UTC', positionId: 'mock-1', policyId: 1, amount: w('1000'), status: 'simulated',
    detail: { hfBefore: w('1.2'), hfAfter: w('1.6'), debtBefore: w('4000'), debtAfter: w('3000'), trigger: 'HF 1.20 ≤ trigger 1.30', oracle: 'Mock price feed · cirBTC $60,000' } },
  { id: 'e5', kind: 'monitoring', title: 'Price update (mock controller)', time: '2026-12-03 14:21 UTC', positionId: 'mock-1', status: 'simulated',
    detail: { trigger: 'cirBTC $80,000 → $60,000', oracle: 'Mock price feed, demo environment only' } },
  { id: 'e4', kind: 'monitoring', title: 'Keeper check — above trigger', time: '2026-12-03 14:00 UTC', positionId: 'mock-1', policyId: 1, status: 'skipped',
    detail: { hfBefore: w('1.6'), reason: 'HF 1.60 > trigger 1.30. No action. Off-chain skip, no transaction.' } },
  { id: 'e3', kind: 'policy', title: 'Policy #1 created', time: '2026-12-03 13:41 UTC', positionId: 'mock-1', policyId: 1, amount: w('1500'), status: 'simulated',
    detail: { trigger: 'Trigger 1.30 · Target 1.60 · Max 1,000 / exec · 1,500 / day' } },
  { id: 'e2b', kind: 'deposit', title: 'Reserve deposit', time: '2026-12-03 13:37 UTC', amount: w('600'), asset: 'EURC', status: 'simulated' },
  { id: 'e2', kind: 'deposit', title: 'Reserve deposit', time: '2026-12-03 13:35 UTC', amount: w('2500'), status: 'simulated' },
  { id: 'e1', kind: 'failed', title: 'Deposit rejected in wallet', time: '2026-12-03 13:33 UTC', amount: w('2500'), status: 'simulated-failure',
    detail: { reason: 'User rejected the signature request. No state changed.' } },
];

/** Illustrative HF series for the demo chart (Blueprint §4 scenario). Not price history. */
export const demoHfSeries = [
  { t: '13:40', hf: 1.6 }, { t: '13:50', hf: 1.6 }, { t: '14:00', hf: 1.6 }, { t: '14:05', hf: 1.52 },
  { t: '14:10', hf: 1.44 }, { t: '14:15', hf: 1.33 }, { t: '14:21', hf: 1.2 }, { t: '14:22', hf: 1.6 },
  { t: '14:30', hf: 1.6 }, { t: '14:40', hf: 1.6 },
];
