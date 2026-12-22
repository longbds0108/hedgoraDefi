/**
 * Domain types shared by the risk engine, simulator and (once contracts are deployed) live reads.
 * There is no sample data in this app: positions, policies and reserves come from chain reads only.
 */
import type { Stable } from './chain';

export type PolicyStatus = 'active' | 'paused' | 'expired' | 'revoked';

export interface Position {
  id: string;
  protocol: string;
  adapter: 'aave-v4' | 'morpho' | 'mock';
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
  spentWindow: bigint;      // repaid and tipped in the last 24 hours (the rolling limit counts these)
  cooldownMin: number;
  expiry: string;
  allocation: bigint;       // currently allocated (remaining)
  tipBps: number;
  tipMax: bigint;
  lastExecution?: string;
}

