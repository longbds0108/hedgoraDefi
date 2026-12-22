/**
 * Watches the price sources of each market (ProtectionManager.sourcesOf), in priority order: the primary (Pyth Pro relay),
 * then Chainlink (the fallback), then Chronicle (the cross-check). It only reads and alerts. It never changes what executes.
 *
 * The contract uses the first source that is fresh (younger than maxOracleAge), and compares every pair of fresh sources.
 * This module reports the same rules:
 *  - oracle-stale: the primary is older than ORACLE_ALERT_AGE_SEC (default 30 minutes) or cannot be read
 *  - oracle-fallback: the primary is not fresh, so a fallback is the source in use
 *  - oracle-none: no source is fresh, so nothing can execute
 *  - oracle-deviation: two fresh sources are further apart than the manager's maxDeviationBps (default 200)
 * A stale Chronicle or Chainlink feed alone raises no alert: it does not block anything.
 */
import { parseAbi } from 'viem';

export const ORACLE_ABI = parseAbi([
  'function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)',
  'function decimals() view returns (uint8)',
]);

export const DEFAULT_ORACLE_ALERT_AGE_SEC = 1800;

export const MAX_SOURCES = 3;
const ADDRESS = /^0x[0-9a-f]{40}$/;

/** "a:b:c,d:e" -> [{ sources: [a, b, c] }, { sources: [d, e] }], lower-case, in priority order (the primary first). */
export function parseOracleGroups(raw) {
  return String(raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const sources = s.split(':').map((x) => (x ?? '').trim().toLowerCase());
      if (sources.length > MAX_SOURCES || !sources.every((a) => ADDRESS.test(a))) {
        throw new Error(`ORACLE_PAIRS entry must be 1 to ${MAX_SOURCES} addresses separated by ':', primary first, got "${s}"`);
      }
      return { sources };
    });
}

/** |a - b| / min(a, b) in bps, after scaling both to the same decimals. */
export function deviationBps(a, aDec, b, bDec) {
  const top = Math.max(aDec, bDec);
  const x = a * 10n ** BigInt(top - aDec);
  const y = b * 10n ** BigInt(top - bDec);
  const diff = x > y ? x - y : y - x;
  const min = x < y ? x : y;
  if (min === 0n) return Number.MAX_SAFE_INTEGER;
  return Number((diff * 10_000n) / min);
}

/** The largest |a - b| / min(a, b) in bps over every pair of the given readings (each { price, decimals }). */
function widestDeviationBps(list) {
  let widest = 0;
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      widest = Math.max(widest, deviationBps(list[i].price, list[i].decimals, list[j].price, list[j].decimals));
    }
  }
  return widest;
}

/**
 * Pure: the readings and the alerts they produce, for one market's sources in priority order.
 * readings: array, index 0 = primary; each entry { price: bigint, decimals, updatedAt } or null (unreadable).
 * now: chain time. maxAgeSec: the primary's alert age (ORACLE_ALERT_AGE_SEC). useAgeSec: the contract's maxOracleAge, the
 * age under which a source counts as fresh (the contract uses it; the watch follows it). maxDeviationBps: the contract's limit.
 */
export function evaluateOracle({ readings, now, maxAgeSec, useAgeSec, maxDeviationBps }) {
  const alerts = [];
  const ages = readings.map((r) => (r ? now - r.updatedAt : null));
  const fresh = [];
  readings.forEach((r, i) => {
    if (r && ages[i] >= 0 && ages[i] <= useAgeSec) fresh.push(i);
  });
  const inUse = fresh.length ? fresh[0] : -1;
  const out = { ages, inUse, deviationBps: null, alerts };

  if (!readings[0] || ages[0] > maxAgeSec) {
    const summary = readings[0] ? `primary feed is ${ages[0]}s old, the alert limit is ${maxAgeSec}s` : 'primary feed cannot be read';
    alerts.push({ type: 'oracle-stale', summary, ageSec: ages[0] });
  }
  if (inUse > 0) {
    alerts.push({ type: 'oracle-fallback', summary: `the primary is not fresh: source ${inUse + 1} is in use`, index: inUse });
  }
  if (inUse < 0) {
    alerts.push({ type: 'oracle-none', summary: 'no price source is fresh: nothing can execute until one updates' });
  }
  if (fresh.length > 1) {
    out.deviationBps = widestDeviationBps(fresh.map((i) => readings[i]));
    if (out.deviationBps > maxDeviationBps) {
      alerts.push({ type: 'oracle-deviation', summary: `two fresh price sources are ${out.deviationBps} bps apart, the limit is ${maxDeviationBps} bps`, deviationBps: out.deviationBps });
    }
  }
  return out;
}

/** Reads one feed at a block. null when the read fails (the caller alerts). */
export async function readOracle(pub, feed, blockNumber, decimalsCache = new Map()) {
  try {
    const [, answer, , updatedAt] = await pub.readContract({ address: feed, abi: ORACLE_ABI, functionName: 'latestRoundData', blockNumber });
    if (answer <= 0n) return null;
    let decimals = decimalsCache.get(feed);
    if (decimals === undefined) {
      decimals = Number(await pub.readContract({ address: feed, abi: ORACLE_ABI, functionName: 'decimals' }));
      decimalsCache.set(feed, decimals);
    }
    return { price: answer, decimals, updatedAt: Number(updatedAt) };
  } catch {
    return null;
  }
}
