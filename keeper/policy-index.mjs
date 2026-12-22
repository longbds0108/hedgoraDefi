/**
 * Policy index for the keeper: which policy ids exist, read from PolicyCreated events instead of scanning 1..nextPolicyId.
 *
 * sync() reads only the blocks after the last block it scanned, in chunks. A failed chunk leaves the cursor where it
 * was, so the next round retries it and nothing is skipped. Pure apart from the injected getLogs.
 *
 * Shards: KEEPER_SHARD_COUNT instances may run in parallel. Instance KEEPER_SHARD_INDEX only sends for ids where
 * id % count == index, so two instances never send for the same policy in the same round.
 */
import { parseAbiItem } from 'viem';

export const POLICY_CREATED = parseAbiItem('event PolicyCreated(uint256 indexed id, address indexed owner, address indexed adapter, bytes32 positionId, address token)');

/**
 * @param {object} o
 * @param {bigint|number} o.fromBlock  first block to scan (inclusive)
 * @param {string} o.address           ProtectionManager address
 * @param {function} o.getLogs         async ({ address, event, fromBlock, toBlock }) => [{ args: { id } }]
 * @param {bigint} [o.chunk]           blocks per getLogs call
 */
export function createPolicyIndex({ fromBlock, address, getLogs, chunk = 5000n }) {
  const ids = new Set();
  let cursor = BigInt(fromBlock) - 1n; // last block already scanned
  const size = BigInt(chunk);
  if (size < 1n) throw new Error('chunk must be at least 1 block');
  return {
    /** Scans from the cursor up to `latest`. Returns the number of ids known. Throws (cursor unchanged for that chunk) on RPC errors. */
    async sync(latest) {
      const last = BigInt(latest);
      while (cursor < last) {
        const from = cursor + 1n;
        const to = from + size - 1n < last ? from + size - 1n : last;
        const logs = await getLogs({ address, event: POLICY_CREATED, fromBlock: from, toBlock: to });
        for (const log of logs) ids.add(BigInt(log.args.id));
        cursor = to;
      }
      return ids.size;
    },
    /** Ascending policy ids known so far. */
    ids() {
      return [...ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    },
    size: () => ids.size,
    scannedTo: () => cursor,
  };
}

/** Parses KEEPER_SHARD_INDEX / KEEPER_SHARD_COUNT. Defaults to one instance that owns every policy. */
export function parseShard(index, count) {
  const i = index === undefined || index === '' ? 0 : Number(index);
  const c = count === undefined || count === '' ? 1 : Number(count);
  if (!Number.isInteger(c) || c < 1) throw new Error('KEEPER_SHARD_COUNT must be a positive integer');
  if (!Number.isInteger(i) || i < 0 || i >= c) throw new Error(`KEEPER_SHARD_INDEX must be an integer from 0 to ${c - 1}`);
  return { index: i, count: c };
}

/** True when this instance sends for the policy. */
export function ownsPolicy(id, shard) {
  if (shard.count <= 1) return true;
  return Number(BigInt(id) % BigInt(shard.count)) === shard.index;
}
