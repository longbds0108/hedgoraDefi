/**
 * What the app says about the daily limit and the two-source price check, for a testnet version.
 *
 * v4 resets its daily limit at each UTC day and has no two-source check. v5 counts the last 24 hours and has one. Every
 * label, note and error text about the limit comes from here, so a v4 screen never says "24 hours" and a v5 screen never
 * says "UTC day". Pure functions with the version passed in, so both modes are tested (tests/limit-rule.test.ts).
 */
import { ACTIVE_TESTNET_VERSION, type TestnetVersion } from './deployment.ts';
import { ROLLING_LIMIT_NOTE } from './repay-floor.ts';

export type LimitRule = 'rolling' | 'utc-day';

export const limitRuleOf = (version: TestnetVersion): LimitRule => (version >= 5 ? 'rolling' : 'utc-day');

/** The two-source note (primary and reference prices, spread, age) exists only where the core has priceSources. */
export const showsTwoSourceNote = (version: TestnetVersion): boolean => version >= 5;

export interface LimitCopy {
  /** Field label on the form and the summary rows. */
  label: string;
  /** Short form for a row label: "Most per repayment · per 24 hours". */
  short: string;
  /** A sentence about how the limit is counted, shown under the limit notice. */
  note: string;
  /** The window the limit covers, as a noun phrase: "the limit for the last 24 hours". */
  window: string;
  /** What helps when the limit is used up, as an imperative clause. */
  wait: string;
  /** Settings line about the counting window. */
  sentence: string;
}

const COPY: Record<LimitRule, LimitCopy> = {
  rolling: {
    label: 'Most per 24 hours',
    short: 'per 24 hours',
    note: ROLLING_LIMIT_NOTE,
    window: 'the last 24 hours',
    wait: 'wait for older repayments to pass 24 hours',
    sentence: 'Limits count the last 24 hours, not a calendar day.',
  },
  'utc-day': {
    label: 'Most per day (UTC)',
    short: 'per UTC day',
    note: 'Repayments since 00:00 UTC count against the limit; it resets at 00:00 UTC each day.',
    window: 'the current UTC day',
    wait: 'wait until 00:00 UTC',
    sentence: 'Limits reset at 00:00 UTC each day.',
  },
};

/** The copy for a version. Defaults to the active one, so components need no argument. */
export const limitCopy = (version: TestnetVersion = ACTIVE_TESTNET_VERSION): LimitCopy => COPY[limitRuleOf(version)];
