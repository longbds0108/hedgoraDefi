/**
 * Which price a policy uses, and whether it is fresh, in words the page can show.
 * Up to three sources per market, in priority order (ProtectionManager.sourcesOf): the primary is the Pyth Pro relay feed,
 * then Chainlink (the automatic fallback when the primary is stale or unreadable), then Chronicle (a cross-check, used
 * when it is fresh). The first fresh source in that order is the one in use. With no list, the market's own feed is the
 * only source.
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

/** The Hedgora ChroniclePriceAdapter contracts on Arc Testnet (v5 manifest): the reference the protection reads. */
export const CHRONICLE_ADAPTERS: readonly string[] = [
  '0x2e4e1017699eece3251503d4081fc8c52f63b9a9', // CIRBTC/USD adapter
  '0x3b639b5824f9add76b5cbe52d150f4825f3e6ff7', // CIRBTC/EUR adapter
];

export type SourceRole = 'Pyth Pro' | 'Chainlink' | 'Chronicle' | 'Source';

const ZERO = '0x0000000000000000000000000000000000000000';

/**
 * The name of one source for the user. A Chronicle feed or adapter is 'Chronicle'. Otherwise the position decides: the
 * first source is the Pyth Pro relay feed (primary), the second is Chainlink (the fallback, by design).
 */
export function roleOf(feed: string, index: number): SourceRole {
  const f = feed.toLowerCase();
  if (CHRONICLE_FEEDS[f] || CHRONICLE_ADAPTERS.includes(f)) return 'Chronicle';
  if (index === 0) return 'Pyth Pro';
  if (index === 1) return 'Chainlink';
  return 'Source';
}

/** Name of a feed address for the user (kept for the Chronicle feed labels on the protect page). */
export function sourceName(feed: string): string {
  return CHRONICLE_FEEDS[feed.toLowerCase()] ?? 'Hedgora feed (Pyth Pro relay)';
}

/** The sources a market uses, in priority order. An empty list means one source: the market's own feed. */
export function orderedSources(list: readonly string[], marketFeed: string): string[] {
  const kept = list.filter((a) => a && a !== ZERO);
  return kept.length > 0 ? kept : [marketFeed];
}

/**
 * Index of the source in use: the first one that is fresh (age at most maxAgeSec). -1 when none is fresh.
 * A source that could not be read has ageSec null and is never used.
 */
export function sourceInUse(entries: readonly { ageSec: number | null }[], maxAgeSec: number | null): number {
  return entries.findIndex((e) => e.ageSec !== null && (maxAgeSec === null || e.ageSec <= maxAgeSec));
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
  /** Largest spread between two fresh sources, in bps (null when fewer than two are fresh). */
  spreadBps?: number | null; maxDeviationBps?: number | null;
}): SourceNotice | null {
  if (o.deviation) {
    return { tone: 'danger', title: 'The price sources disagree', body: 'Nothing is repaid until they agree again. The keeper has been alerted.' };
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
      title: 'The price sources disagree',
      body: `They are ${o.spreadBps} bps apart; the limit is ${o.maxDeviationBps} bps. Repayments wait until they agree again.`,
    };
  }
  return null;
}

/** Warning when the source in use is not the primary: the primary is stale or unreadable. null when the primary is used. */
export function fallbackNotice(inUse: number, role: SourceRole): SourceNotice | null {
  if (inUse <= 0) return null;
  return {
    tone: 'warning',
    title: `Using the ${role} price`,
    body: `The primary price (Pyth Pro) is stale or unavailable, so protection uses the ${role} price until it recovers.`,
  };
}

/** Warning when the Chronicle cross-check is stale. It does not block protection; it is simply not compared. */
export function chronicleStaleNotice(stale: boolean): SourceNotice | null {
  if (!stale) return null;
  return {
    tone: 'warning',
    title: 'The Chronicle cross-check is stale',
    body: 'It is not compared until it updates again. Protection still runs on the sources that are fresh.',
  };
}

/** Whole minutes, at least 1, for a short age in seconds. */
export function minutes(sec: number): string {
  const m = Math.max(1, Math.round(sec / 60));
  return `${m} min`;
}
