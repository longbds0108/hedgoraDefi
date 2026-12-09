/**
 * Aave V4 reserves on Ethereum mainnet, read on-chain (read-only).
 * Read on the server so every visitor shares one cached response instead of each browser calling the RPC.
 */
import { readAaveV4Reserves } from '@/lib/aave-v4';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const snapshot = await readAaveV4Reserves();
    return Response.json(snapshot, {
      headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300' },
    });
  } catch (e) {
    const message = e instanceof Error ? e.message.split('\n')[0] : 'read failed';
    return Response.json({ error: message }, { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }
}
