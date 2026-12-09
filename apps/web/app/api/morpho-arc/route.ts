/**
 * Morpho markets on Arc Mainnet from the Morpho Read API (read-only).
 * Read on the server so every visitor shares one cached snapshot instead of each browser making ~150 API calls.
 */
import { readArcMorpho, type MorphoSnapshot } from '@/lib/morpho-read';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const TTL_MS = 60_000;
let cache: { at: number; snap: MorphoSnapshot } | null = null;
let inflight: Promise<MorphoSnapshot> | null = null;

export async function GET() {
  try {
    if (!cache || Date.now() - cache.at > TTL_MS) {
      inflight ??= readArcMorpho().finally(() => { inflight = null; });
      const snap = await inflight;
      cache = { at: Date.now(), snap };
    }
    return Response.json(cache.snap, {
      headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300' },
    });
  } catch (e) {
    // A stale snapshot beats an error when the API hiccups.
    if (cache) return Response.json(cache.snap, { headers: { 'Cache-Control': 'no-store' } });
    const message = e instanceof Error ? e.message.split('\n')[0] : 'read failed';
    return Response.json({ error: message }, { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }
}
