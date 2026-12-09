// One cached snapshot per route, shared by every visitor, with an explicit freshness state.
// - Served from memory while younger than `ttlMs`.
// - `?refresh=1` forces a new read, at most once per `minRefreshMs` (the sources rate-limit by IP).
// - When a read fails and an older snapshot exists, that snapshot is served marked `stale`, with the error,
//   so the page can say it is showing old data instead of presenting it as current.

export interface Freshness {
  /** When the snapshot was read from its source (ms since epoch). */
  fetchedAt: number;
  /** True when this is an older snapshot served because the latest read failed. */
  stale: boolean;
  /** Why the latest read failed, when stale. */
  error?: string;
  /** True when a refresh was asked for too soon after the last read and the cached snapshot was served. */
  throttled?: boolean;
}

export function snapshotRoute<T extends { fetchedAt: number }>(read: () => Promise<T>, opts: { ttlMs: number; minRefreshMs: number }) {
  let cache: T | null = null;
  let inflight: Promise<T> | null = null;
  let lastError: string | undefined;

  return async function GET(req: Request): Promise<Response> {
    const refresh = new URL(req.url).searchParams.get('refresh') === '1';
    const age = cache ? Date.now() - cache.fetchedAt : Infinity;
    const headers = { 'Cache-Control': 'no-store' };
    const serve = (snap: T, extra: Partial<Freshness>) => Response.json({ ...snap, stale: false, ...extra }, { headers });

    if (cache && !refresh && age < opts.ttlMs) return serve(cache, lastError ? { stale: true, error: lastError } : {});
    if (cache && refresh && age < opts.minRefreshMs) return serve(cache, { throttled: true, ...(lastError ? { stale: true, error: lastError } : {}) });
    try {
      inflight ??= read().finally(() => { inflight = null; });
      cache = await inflight;
      lastError = undefined;
      return serve(cache, {});
    } catch (e) {
      lastError = e instanceof Error ? e.message.split('\n')[0] : 'read failed';
      if (cache) return serve(cache, { stale: true, error: lastError });
      return Response.json({ error: lastError }, { status: 502, headers });
    }
  };
}
