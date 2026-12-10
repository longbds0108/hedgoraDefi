/**
 * Arc Mainnet (chain 5042) is read-only in the app: no write action may be sent there.
 *
 * Two checks:
 *  1. The network table and status wording.
 *  2. Every source file that sends a transaction (portfolio.send or a direct writeContract)
 *     also reads the read-only flag, so its buttons can be disabled on mainnet.
 *
 * Check 2 is a static scan, not a rendered test: it proves the gate is wired in, not that each
 * button's disabled attribute renders. A browser test (Playwright) is planned for Phase 5.
 * Run with the other web tests: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NETWORKS, READ_ONLY_REASON, STATUS_MAINNET, STATUS_TESTNET } from '../lib/chain.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SCAN_DIRS = ['app', 'components', 'lib'];
const WRITE_CALL = /(^|[^.\w])send(Batch)?\(|\bwriteContract\(/;

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sourceFiles(p));
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

test('Arc Mainnet is read-only and Arc Testnet is not', () => {
  assert.equal(NETWORKS.mainnet.chainId, 5042);
  assert.equal(NETWORKS.mainnet.readOnly, true);
  assert.equal(NETWORKS.testnet.readOnly, false);
});

test('status wording matches the agreed text', () => {
  assert.equal(STATUS_TESTNET, 'Arc Testnet = live, unaudited');
  assert.equal(
    STATUS_MAINNET,
    'Arc Mainnet = contracts deployed for integration testing, paused, unaudited, single-key owner, do not use with real funds',
  );
  assert.match(READ_ONLY_REASON, /read-only/);
});

test('every file that sends a transaction reads the read-only flag', () => {
  const writers: string[] = [];
  const missing: string[] = [];
  for (const dir of SCAN_DIRS) {
    for (const file of sourceFiles(join(ROOT, dir))) {
      const src = readFileSync(file, 'utf8');
      if (!WRITE_CALL.test(src)) continue;
      const rel = relative(ROOT, file);
      writers.push(rel);
      if (!/\breadOnly\b/.test(src)) missing.push(rel);
    }
  }
  // Sanity: the scan must find the known write paths, or the regex has broken.
  for (const expected of ['lib/portfolio.tsx', 'app/(app)/protect/page.tsx', 'app/(app)/home/page.tsx', 'components/policy-manage.tsx', 'components/test-loan.tsx', 'app/(app)/reserve/page.tsx', 'app/(app)/positions/page.tsx', 'app/(app)/topup/page.tsx']) {
    assert.ok(writers.includes(expected), `write scan did not find ${expected}`);
  }
  assert.deepEqual(missing, [], `write call sites without a read-only gate: ${missing.join(', ')}`);
});

test('portfolio send refuses to run on a read-only network', () => {
  const src = readFileSync(join(ROOT, 'lib/portfolio.tsx'), 'utf8');
  assert.match(src, /if \(typeof window === 'undefined' \|\| !address \|\| !enabled \|\| readOnly\) return false;/);
});
