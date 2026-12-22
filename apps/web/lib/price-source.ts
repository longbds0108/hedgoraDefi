/**
 * Which price a policy uses, and whether it is fresh, in words the page can show.
 * Two sources per market (ProtectionManager.priceSources): the primary is the feed the market prices with, the second
 * is an independent feed for the same price. With no second source, the market's own feed is the only one.
 *
 * Imports carry the .ts extension so `node --test` can load this file (tests/price-source.test.ts).
 */

/** Chronicle feeds on Arc Testnet (docs.chroniclelabs.org/Developers/testnet, verified on chain 2026-12-22). */
export const CHRONICLE_FEEDS: Readonly<Record<string, string>> = {
  '0x791cdfe4251b55d89081a45a1cbbea521767097d': 'Chronicle CIRBTC/USD',
  '0xa86aa49c9533f87da825a37635afca2e53f6df28': 'Chronicle CIRBTC/EUR',
  '0xad1c417c4bc9f037fc61dc3fbdc999e501155960': 'Chronicle CIRBTC/USDC',
  '0x4640b2af58f6efc32b524c61e59c99d3845ad7c1': 'Chronicle EURC/USD',
};

const ZERO = '0x0000000000000000000000000000000000000000';

/** Name of a feed address for the user. Anything not a known Chronicle feed is a Hedgora feed (Pyth Pro relay). */
export function sourceName(feed: string): string {
  return CHRONICLE_FEEDS[feed.toLowerCase()] ?? 'Hedgora feed (Pyth Pro relay)';
}

/** The sources a market uses, from ProtectionManager.priceSources. A zero pair means one source: the market's feed. */
export function sourcesOf(primary: string, reference: string, marketFeed: string): { primary: string; reference: string | null } {
  if (primary === ZERO || reference === ZERO) return { primary: marketFeed, reference: null };
  return { primary, reference };
}

/** Spread of two prices in bps: |a - b| / min(a, b), both scaled to the same decimals. Infinite-like when one is zero. */
export function spreadBps(a: bigint, aDec: number, b: bigint, bDec: number): number {
  const top = Math.max(aDec, bDec);
  const x = a * 10n ** BigInt(top - aDec);
  const y = b * 10n ** BigInt(top - bDec);
  const min = x < y ? x : y;
  if (min <= 0n) return Number.MAX_SAFE_INTEGER;
  const diff = x > y ? x - y : y - x;
  return Number((diff * 10_000n) / min);
}

export interface SourceNotice { tone: 'warning' | 'danger'; title: string; body: string }

/**
 * What to tell the user about the price now. null = nothing to say (fresh, and the sources agree or there is one).
 * ageSec: seconds since the price was updated (chain time). maxAgeSec: ProtectionManager.maxOracleAge.
 * deviation: true when the last quote skipped with OracleDeviation.
 */
export function sourceNotice(o: {
  ageSec: number; maxAgeSec: number | null; deviation: boolean;
  /** Live spread of the two sources in bps (null when there is one source or a feed cannot be read). */
  spreadBps?: number | null; maxDeviationBps?: number | null;
}): SourceNotice | null {
  if (o.deviation) {
    return { tone: 'danger', title: 'The two price sources disagree', body: 'Nothing is repaid until they agree again. The keeper has been alerted.' };
  }
  if (o.maxAgeSec !== null && o.ageSec > o.maxAgeSec) {
    return {
      tone: 'warning',
      title: 'The price is out of date',
      body: `It was updated ${minutes(o.ageSec)} ago; the limit is ${minutes(o.maxAgeSec)}. Repayments wait until a fresh price arrives.`,
    };
  }
  if (o.spreadBps != null && o.maxDeviationBps != null && o.spreadBps > o.maxDeviationBps) {
    return {
      tone: 'warning',
      title: 'The two price sources disagree',
      body: `They are ${o.spreadBps} bps apart; the limit is ${o.maxDeviationBps} bps. Repayments wait until they agree again.`,
    };
  }
  return null;
}

/** Whole minutes, at least 1, for a short age in seconds. */
export function minutes(sec: number): string {
  const m = Math.max(1, Math.round(sec / 60));
  return `${m} min`;
}
