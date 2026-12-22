/**
 * Limits for the server-side assistant route (app/api/assistant/route.ts).
 *
 * - Rate limit: 20 requests per client per 10 minutes. Durable when a Redis REST store is configured
 *   (Upstash: UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN, or Vercel KV: KV_REST_API_URL + KV_REST_API_TOKEN).
 *   Without one, a per-instance in-memory counter is used and a warning is logged once. A store error on one request
 *   falls back to the in-memory counter for that request; it never opens the route without a limit.
 * - Input: the request body is capped in bytes, and the conversation in characters.
 * - Timeouts for DeepSeek: the answer must start within UPSTREAM_HEADERS_TIMEOUT_MS, each later chunk within
 *   UPSTREAM_IDLE_TIMEOUT_MS, and the whole answer within UPSTREAM_TOTAL_TIMEOUT_MS.
 *
 * The client key is hashed before it is stored or sent to the store: the IP itself is not kept.
 * Imports carry the .ts extension so `node --test` can load this file (tests/assistant-guard.test.ts).
 */
import { createHash } from 'node:crypto';

export const RATE_WINDOW_MS = 600_000;
export const RATE_MAX_HITS = 20;
export const MAX_BODY_BYTES = 64 * 1024;
export const MAX_CONVERSATION_CHARS = 12_000;
export const UPSTREAM_HEADERS_TIMEOUT_MS = 20_000;
export const UPSTREAM_IDLE_TIMEOUT_MS = 30_000;
export const UPSTREAM_TOTAL_TIMEOUT_MS = 150_000;

export interface RateResult { limited: boolean; count: number; store: 'upstash' | 'memory' }
export interface RateLimiter { readonly store: 'upstash' | 'memory'; hit(key: string): Promise<RateResult> }

/** Stable, non-reversible key for a client address. */
export function clientKey(ip: string): string {
  return 'assistant:rl:' + createHash('sha256').update(ip).digest('hex').slice(0, 32);
}

/** True when the body is over the cap. Checks the declared length first, then the bytes actually read. */
export function bodyTooLarge(contentLength: string | null, bytes: number): boolean {
  const declared = contentLength && /^\d+$/.test(contentLength.trim()) ? Number(contentLength) : 0;
  return declared > MAX_BODY_BYTES || bytes > MAX_BODY_BYTES;
}

/** Sum of the characters in the conversation, which must stay under MAX_CONVERSATION_CHARS. */
export function conversationTooLong(messages: { content: string }[]): boolean {
  return messages.reduce((n, m) => n + m.content.length, 0) > MAX_CONVERSATION_CHARS;
}

/** Sliding-window counter in memory. `now` is injectable for tests. */
export function memoryLimiter(now: () => number = Date.now): RateLimiter {
  const hits = new Map<string, number[]>();
  return {
    store: 'memory',
    async hit(key) {
      const t = now();
      const list = (hits.get(key) ?? []).filter((x) => t - x < RATE_WINDOW_MS);
      list.push(t);
      hits.set(key, list);
      // Keep the map small: drop clients whose window has passed.
      if (hits.size > 5000) for (const [k, v] of hits) if (!v.length || t - v[v.length - 1] >= RATE_WINDOW_MS) hits.delete(k);
      return { limited: list.length > RATE_MAX_HITS, count: list.length, store: 'memory' };
    },
  };
}

/** Fixed window counter in a Redis REST store (Upstash or Vercel KV): INCR, and EXPIRE only on the first hit. */
export function restLimiter(url: string, token: string, fallback: RateLimiter, fetchImpl: typeof fetch = fetch): RateLimiter {
  const base = url.replace(/\/$/, '');
  return {
    store: 'upstash',
    async hit(key) {
      try {
        const res = await fetchImpl(`${base}/pipeline`, {
          method: 'POST',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify([['INCR', key], ['EXPIRE', key, String(RATE_WINDOW_MS / 1000), 'NX']]),
          signal: AbortSignal.timeout(2_000),
        });
        if (!res.ok) throw new Error(`store HTTP ${res.status}`);
        const out = (await res.json()) as { result?: unknown; error?: string }[];
        const count = Number(out?.[0]?.result);
        if (!Number.isFinite(count) || out?.[0]?.error) throw new Error('store returned no count');
        return { limited: count > RATE_MAX_HITS, count, store: 'upstash' };
      } catch (e) {
        console.warn('[assistant] rate-limit store failed, using the in-memory counter for this request:', (e as Error).message);
        return fallback.hit(key);
      }
    },
  };
}

type Env = Record<string, string | undefined>;

/** Picks the durable store from env, else the in-memory counter. `warn` gets one message when nothing durable is set. */
export function chooseLimiter(env: Env, warn: (msg: string) => void = console.warn, fetchImpl?: typeof fetch): RateLimiter {
  const memory = memoryLimiter();
  const url = env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN;
  if (url && token) return restLimiter(url, token, memory, fetchImpl);
  warn('[assistant] no durable rate-limit store configured (UPSTASH_REDIS_REST_URL/TOKEN or KV_REST_API_URL/TOKEN). ' +
    'Using an in-memory counter per instance, so the limit is not shared across instances or restarts.');
  return memory;
}
