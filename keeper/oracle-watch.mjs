/**
 * Watches the two price sources of a market (ProtectionManager.priceSources): the primary (Chronicle) and the reference
 * (Pyth Pro relay). It only reads and alerts. It never changes what the keeper executes.
 *
 * Alerts:
 *  - oracle-stale: a feed's latest update is older than ORACLE_ALERT_AGE_SEC (default 30 minutes), or it cannot be read
 *  - oracle-deviation: the two prices are further apart than the manager's maxDeviationBps
 */
import { parseAbi } from 'viem';

export const ORACLE_ABI = parseAbi([
  'function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)',
  'function decimals() view returns (uint8)',
]);

export const DEFAULT_ORACLE_ALERT_AGE_SEC = 1800;

/** "primary:reference,primary:reference" -> [{ primary, reference }] with lower-case addresses. */
export function parseOraclePairs(raw) {
  return String(raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const [primary, reference] = s.split(':').map((x) => (x ?? '').trim().toLowerCase());
      if (!/^0x[0-9a-f]{40}$/.test(primary) || !/^0x[0-9a-f]{40}$/.test(reference)) {
        throw new Error(`ORACLE_PAIRS entry must be primary:reference addresses, got "${s}"`);
      }
      return { primary, reference };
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

/**
 * Pure: the readings and the alerts they produce.
 * readings: { primary, reference } where each is { price: bigint, decimals: number, updatedAt: number } or null (unreadable).
 */
export function evaluateOracle({ readings, now, maxAgeSec, maxDeviationBps }) {
  const alerts = [];
  const out = { primaryAgeSec: null, referenceAgeSec: null, deviationBps: null, alerts };
  for (const [name, r] of [['primary', readings.primary], ['reference', readings.reference]]) {
    if (!r) {
      alerts.push({ type: 'oracle-stale', name, summary: `${name} feed cannot be read` });
      continue;
    }
    const age = now - r.updatedAt;
    out[`${name}AgeSec`] = age;
    if (age > maxAgeSec) alerts.push({ type: 'oracle-stale', name, summary: `${name} feed is ${age}s old, the alert limit is ${maxAgeSec}s`, ageSec: age });
  }
  const { primary, reference } = readings;
  if (primary && reference) {
    out.deviationBps = deviationBps(primary.price, primary.decimals, reference.price, reference.decimals);
    if (out.deviationBps > maxDeviationBps) {
      alerts.push({ type: 'oracle-deviation', summary: `the two prices are ${out.deviationBps} bps apart, the limit is ${maxDeviationBps} bps`, deviationBps: out.deviationBps });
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
