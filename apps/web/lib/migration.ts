/**
 * Terms carried from a legacy policy (v4) to a new one on the active core (v5).
 *
 * The rule the contract enforces: a repayment is at least 2.00 and repayment + tip fits in the budget, so
 *   maxPerExecution − tip(maxPerExecution) ≥ 2.00.
 * When the old limit breaks that rule, the limit is raised to the smallest value that keeps it (minRepayBudget, the
 * same function the form uses). Everything else is carried over unchanged, and `adjusted` says what moved.
 *
 * Imports carry the .ts extension so `node --test` can load this file (tests/migration.test.ts).
 */
import { minRepayBudget } from './presets.ts';
import { tipFor } from './tip.ts';

/** The fields of a policy the form can prefill. Amounts are base units of the debt token. */
export interface PolicyTerms {
  trigger: bigint;
  target: bigint;
  maxPerExecution: bigint;
  dailyLimit: bigint;
  cooldown: number;
  expiryDays: number;
  tipBps: number;
  tipMax: bigint;
  /** Funds to set aside (the legacy allocation). */
  funds: bigint;
}

export interface MigratedTerms extends PolicyTerms {
  /** True when maxPerExecution was raised to keep maxPer − tip ≥ 2.00. */
  adjusted: boolean;
  /** The smallest maxPerExecution that keeps maxPer − tip ≥ 2.00 under these tip terms. */
  floor: bigint;
}

export function migrateTerms(old: PolicyTerms, decimals: number): MigratedTerms {
  const floor = minRepayBudget(decimals, old.tipBps, old.tipMax);
  const adjusted = old.maxPerExecution - tipFor(old.maxPerExecution, old.tipBps, old.tipMax) < 2n * 10n ** BigInt(decimals);
  const maxPerExecution = adjusted ? floor : old.maxPerExecution;
  return { ...old, maxPerExecution, adjusted, floor };
}

/** The prefill saved by the migration banner, as strings (bigint values cannot be JSON). */
export interface StoredPrefill {
  adapter: string;
  /** bytes32 position id, hex. */
  positionId: string;
  trigger: string; target: string; maxPerExecution: string; dailyLimit: string;
  cooldown: number; expiryDays: number; tipBps: number; tipMax: string; funds: string;
  version: number;
  savedAt: number;
}

export const PREFILL_KEY = 'hedgora:v5-prefill';

/** Reads saved prefills, ignoring anything malformed. */
export function parsePrefills(raw: string | null): StoredPrefill[] {
  if (!raw) return [];
  try {
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list.filter((x) => x && typeof x.adapter === 'string' && typeof x.positionId === 'string') : [];
  } catch { return []; }
}

/** Prefill for one loan, matched by adapter and position id. */
export function prefillFor(list: StoredPrefill[], adapter: string, positionId: string): StoredPrefill | null {
  return list.find((x) => sameLoan(x, adapter, positionId)) ?? null;
}
const sameLoan = (x: { adapter: string; positionId: string }, adapter: string, positionId: string) =>
  x.adapter.toLowerCase() === adapter.toLowerCase() && x.positionId.toLowerCase() === positionId.toLowerCase();

/** Saves a prefill, replacing the one for the same loan. */
export function savePrefill(list: StoredPrefill[], next: StoredPrefill): StoredPrefill[] {
  return [...list.filter((x) => !sameLoan(x, next.adapter, next.positionId)), next];
}
