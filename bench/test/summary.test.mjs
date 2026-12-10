#!/usr/bin/env node
/**
 * Checks bench/summary.mjs against a fixture CSV with hand-computed expectations.
 * The fixture lives in bench/test/fixtures, never in bench/results, so it cannot be mistaken for run data.
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));
const dir = await mkdtemp(join(tmpdir(), 'bench-summary-'));
const out = join(dir, 'summary.md');
let failures = 0;
const check = (cond, name, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? `  ${extra}` : ''}`); if (!cond) failures++; };
try {
  const r = spawnSync(process.execPath, [resolve(here, '..', 'summary.mjs'), resolve(here, 'fixtures', 'runs-fixture.csv'), out], { encoding: 'utf8' });
  check(r.status === 0, 'summary.mjs runs on the fixture', r.stderr.trim());
  const md = await readFile(out, 'utf8');
  check(md.includes('- Recorded runs: 4') && md.includes('- Successes: 3') && md.includes('- Overall success rate: 75.0%'), 'counts and success rate: 4 runs, 3 successes, 75.0%');
  // latencies 1000, 2000, 3000 ms: nearest-rank p50 = 2000, p95 = 3000, max = 3000. blocks 3, 5, 7: p50 5, p95 7, max 7.
  check(md.includes('| automatic | 4 | 3 | 75.0% | 2000 ms | 3000 ms | 3000 ms | 5 | 7 | 7 |'), 'p50/p95/max latency and block distance computed from the successful rows');
  check(md.includes('- execution-timeout; quote=Cooldown, retry: 1; tx 0xa4') || md.includes('- execution-timeout; quote=Cooldown, retry: 1'), 'failure reason with a comma is parsed and counted');
  check(md.includes('Generated from') && md.includes('No metrics are hand-entered'), 'summary states it was generated, not hand-entered');
  // gas recorded on fx-1 (ratio 1.3793) and fx-2 (2.6667); fx-3 has none and is left out. min 1.3793, nearest-rank p50 1.3793.
  check(md.includes('| fx-1 | automatic | USDC | 0.2 | 0.001 | 290000 | 0.00725 | 1.3793 | 0.500 % | 0xa1 |') && !md.includes('| fx-3 | automatic'), 'gas table lists only runs with a recorded receipt');
  check(md.includes('- Tip / gas: min 1.3793, p50 1.3793'), 'tip / gas min and p50 from the recorded receipts');
  // fx-1 repays 0.2 with a 0.001 tip (0.500 %), fx-2 repays 0.5 with 0.002 (0.400 %): both under 2.00, neither above 0.5 %
  check(md.includes('| 1.3793 | 0.500 % |') && md.includes('- Repayments below 2.00: 2 of 2. There the tip is 0.400–0.500 % of the repayment: the'), 'repayments below 2.00 are counted with their tip / repay range');
} finally {
  await rm(dir, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} check(s) failed` : '\nsummary checks passed');
process.exit(failures ? 1 : 0);
