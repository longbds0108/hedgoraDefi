/** Security headers and CSP (lib/security-headers.mjs) and the Next config that serves them. Run with npm test. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCsp, securityHeaders } from '../lib/security-headers.mjs';
import nextConfig from '../next.config.mjs';

const header = (list: { key: string; value: string }[], key: string) => list.find((h) => h.key === key)?.value;

test('CSP: frames forbidden, no eval in production, Arc endpoints allowed', () => {
  const csp = buildCsp({}, false);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /object-src 'none'/);
  assert.ok(!csp.includes("'unsafe-eval'"));
  const connect = csp.split('; ').find((d) => d.startsWith('connect-src'))!;
  assert.ok(connect.includes('https://rpc.testnet.arc.io'));
  assert.ok(connect.includes('https://explorer.testnet.arc.io'));
  assert.ok(connect.includes('wss://*.walletconnect.org'));
});

test('CSP: development adds unsafe-eval for React refresh only', () => {
  assert.match(buildCsp({}, true), /script-src 'self' 'unsafe-inline' 'unsafe-eval'/);
});

test('CSP: an RPC from env is added to connect-src', () => {
  const csp = buildCsp({ NEXT_PUBLIC_ARC_RPC_URL: 'https://rpc.example.org/path?key=secret' }, false);
  assert.ok(csp.includes('https://rpc.example.org'));
  assert.ok(!csp.includes('secret'), 'only the origin is allowed, never the path or query');
});

test('headers: HSTS, no framing, nosniff, referrer policy', () => {
  const h = securityHeaders({}, false);
  assert.equal(header(h, 'Strict-Transport-Security'), 'max-age=63072000; includeSubDomains');
  assert.equal(header(h, 'X-Frame-Options'), 'DENY');
  assert.equal(header(h, 'X-Content-Type-Options'), 'nosniff');
  assert.equal(header(h, 'Referrer-Policy'), 'strict-origin-when-cross-origin');
  assert.equal(header(h, 'Content-Security-Policy'), buildCsp({}, false));
});

test('next.config serves the headers on every route, and keeps the redirects', async () => {
  const rules = await nextConfig.headers!();
  assert.equal(rules.length, 1);
  assert.equal(rules[0].source, '/:path*');
  assert.ok(rules[0].headers.some((h) => h.key === 'Content-Security-Policy'));
  const redirects = await nextConfig.redirects!();
  assert.equal(redirects.length, 2);
});
