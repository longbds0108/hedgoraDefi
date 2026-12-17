/**
 * Event logs already read for one wallet, kept in this browser. The explorer allows about 10 requests per half hour
 * without a key, and reading a whole history takes several, so a history is read once and then only continued.
 * Logs are public chain data and a mined block on Arc is final, so a stored log never goes out of date.
 */
export interface StoredLog { address: string; topics: `0x${string}`[]; data: `0x${string}`; blockNumber: bigint; time: number | null; tx: `0x${string}`; logIndex: number }
/** Complete history of the wallet up to and including `to`, for the policies in `ids`. */
export interface LogCache { to: bigint; ids: string[]; logs: StoredLog[] }

const PREFIX = 'hedgora:activity:1';
const MAX_LOGS = 2_000;
export const cacheKey = (manager: string, owner: string) => `${PREFIX}:${manager.toLowerCase()}:${owner.toLowerCase()}`;

export function encodeCache(c: LogCache): string {
  return JSON.stringify({ to: c.to.toString(), ids: c.ids, logs: c.logs.map((l) => ({ ...l, blockNumber: l.blockNumber.toString() })) });
}
/** Null for anything that is not a cache written by encodeCache. */
export function decodeCache(text: string | null): LogCache | null {
  if (!text) return null;
  try {
    const j = JSON.parse(text);
    if (!Array.isArray(j.logs) || !Array.isArray(j.ids)) return null;
    return { to: BigInt(j.to), ids: j.ids.map(String), logs: j.logs.map((l: StoredLog) => ({ ...l, blockNumber: BigInt(l.blockNumber) })) };
  } catch { return null; }
}

/** One list without repeats, and with the known time when one copy has it. */
export function mergeLogs(...lists: StoredLog[][]): StoredLog[] {
  const out = new Map<string, StoredLog>();
  for (const l of lists.flat()) {
    const k = `${l.tx.toLowerCase()}:${l.logIndex}`;
    const had = out.get(k);
    if (!had || (had.time === null && l.time !== null)) out.set(k, l);
  }
  return [...out.values()];
}

export function loadCache(key: string): LogCache | null {
  try { return decodeCache(localStorage.getItem(key)); } catch { return null; }
}
export function saveCache(key: string, c: LogCache) {
  // A very long history is read again rather than cut: a cut one would look complete.
  if (c.logs.length > MAX_LOGS) return;
  try { localStorage.setItem(key, encodeCache(c)); } catch { /* storage full or off: the next visit reads again */ }
}
