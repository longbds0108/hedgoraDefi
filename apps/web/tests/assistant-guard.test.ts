/** Assistant route limits: rate limit (durable store and in-memory fallback), body and conversation size. Run with npm test. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_BODY_BYTES, MAX_CONVERSATION_CHARS, RATE_MAX_HITS, RATE_WINDOW_MS,
  bodyTooLarge, chooseLimiter, clientKey, conversationTooLong, memoryLimiter,
} from '../lib/assistant-guard.ts';

test('body size: declared length or bytes read over the cap', () => {
  assert.equal(bodyTooLarge('70000', 10), true);
  assert.equal(bodyTooLarge(null, MAX_BODY_BYTES + 1), true);
  assert.equal(bodyTooLarge(null, MAX_BODY_BYTES), false);
  assert.equal(bodyTooLarge('123', 123), false);
  assert.equal(bodyTooLarge('abc', 10), false);
});

test('conversation size counts characters across every message', () => {
  const msg = (n: number) => ({ content: 'x'.repeat(n) });
  assert.equal(conversationTooLong([msg(4000), msg(4000), msg(4000)]), false);
  assert.equal(conversationTooLong([msg(4000), msg(4000), msg(4001)]), true);
  assert.equal(MAX_CONVERSATION_CHARS, 12000);
});

test('client keys are hashed: the address is not stored', () => {
  const k = clientKey('203.0.113.7');
  assert.ok(!k.includes('203.0.113.7'));
  assert.equal(k, clientKey('203.0.113.7'));
  assert.notEqual(k, clientKey('203.0.113.8'));
});

test('in-memory limiter: 20 requests per window, then limited; the window resets', async () => {
  let t = 1_000_000;
  const l = memoryLimiter(() => t);
  let last = { limited: false, count: 0 } as { limited: boolean; count: number };
  for (let i = 0; i < RATE_MAX_HITS; i++) last = await l.hit('a');
  assert.equal(last.limited, false);
  assert.equal(last.count, RATE_MAX_HITS);
  assert.equal((await l.hit('a')).limited, true);
  assert.equal((await l.hit('b')).limited, false, 'another client is not affected');
  t += RATE_WINDOW_MS + 1;
  assert.equal((await l.hit('a')).limited, false);
});

test('no durable store: in-memory limiter and one warning', () => {
  const warnings: string[] = [];
  const l = chooseLimiter({}, (m) => warnings.push(m));
  assert.equal(l.store, 'memory');
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /in-memory/);
});

test('Upstash REST store: count comes from INCR and the limit applies', async () => {
  const calls: { url: string; body: string; auth: string | null }[] = [];
  const fakeFetch = (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), body: String(init.body), auth: new Headers(init.headers).get('authorization') });
    const n = calls.length === 1 ? 20 : 21;
    return new Response(JSON.stringify([{ result: n }, { result: 1 }]), { status: 200 });
  }) as typeof fetch;
  const l = chooseLimiter({ UPSTASH_REDIS_REST_URL: 'https://example.upstash.io/', UPSTASH_REDIS_REST_TOKEN: 'tok' }, () => undefined, fakeFetch);
  assert.equal(l.store, 'upstash');
  const first = await l.hit('k');
  assert.equal(first.limited, false);
  assert.equal(first.count, 20);
  assert.equal((await l.hit('k')).limited, true);
  assert.equal(calls[0].url, 'https://example.upstash.io/pipeline');
  assert.equal(calls[0].auth, 'Bearer tok');
  assert.match(calls[0].body, /"INCR","k"|\["INCR","k"\]/);
});

test('Vercel KV env names work too', () => {
  const warnings: string[] = [];
  const l = chooseLimiter({ KV_REST_API_URL: 'https://kv.example', KV_REST_API_TOKEN: 't' }, (m) => warnings.push(m));
  assert.equal(l.store, 'upstash');
  assert.equal(warnings.length, 0);
});

test('a store error falls back to the in-memory counter for that request', async () => {
  const failing = (async () => { throw new Error('network down'); }) as unknown as typeof fetch;
  const origWarn = console.warn;
  const seen: unknown[] = [];
  console.warn = (...a: unknown[]) => { seen.push(a); };
  try {
    const l = chooseLimiter({ UPSTASH_REDIS_REST_URL: 'https://x', UPSTASH_REDIS_REST_TOKEN: 't' }, () => undefined, failing);
    const r = await l.hit('z');
    assert.equal(r.store, 'memory');
    assert.equal(r.limited, false);
    assert.equal(r.count, 1);
  } finally {
    console.warn = origWarn;
  }
  assert.equal(seen.length, 1);
});
