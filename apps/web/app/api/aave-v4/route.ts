/**
 * Aave V4 Main Spoke and Hub on Ethereum mainnet, read on-chain at one block (read-only).
 * Read on the server so every visitor shares one snapshot instead of each browser calling the RPC.
 * ?refresh=1 forces a new read (at most every 15 s); a failed read serves the last snapshot marked stale.
 */
import { readAaveV4Reserves } from '@/lib/aave-v4';
import { snapshotRoute } from '@/lib/snapshot-cache';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = snapshotRoute(readAaveV4Reserves, { ttlMs: 60_000, minRefreshMs: 15_000 });
