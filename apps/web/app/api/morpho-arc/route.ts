/**
 * Morpho markets on Arc Mainnet from the Morpho Read API (read-only).
 * Read on the server so every visitor shares one snapshot instead of each browser making ~150 API calls.
 * ?refresh=1 forces a new read (at most every 15 s); a failed read serves the last snapshot marked stale.
 */
import { readArcMorpho } from '@/lib/morpho-read';
import { snapshotRoute } from '@/lib/snapshot-cache';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = snapshotRoute(readArcMorpho, { ttlMs: 60_000, minRefreshMs: 15_000 });
