#!/usr/bin/env node
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const input = resolve(process.argv[2] ?? 'bench/runs.csv');
const output = resolve(process.argv[3] ?? input.replace(/runs\.csv$/, 'summary.md'));
const parseCsv = (source) => {
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (quoted && c === '"' && source[i + 1] === '"') { cell += '"'; i++; }
    else if (c === '"') quoted = !quoted;
    else if (c === ',' && !quoted) { row.push(cell); cell = ''; }
    else if ((c === '\n' || c === '\r') && !quoted) {
      if (c === '\r' && source[i + 1] === '\n') i++;
      row.push(cell); if (row.some((v) => v !== '')) rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [header, ...data] = rows;
  return data.map((r) => Object.fromEntries(header.map((k, i) => [k, r[i] ?? ''])));
};
const quantile = (xs, q) => {
  if (!xs.length) return null;
  const sorted = [...xs].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(q * sorted.length) - 1)];
};
const fmt = (n) => n === null ? 'n/a' : `${n.toFixed(0)} ms`;

const rows = parseCsv(await readFile(input, 'utf8'));
const ok = rows.filter((r) => r.status === 'success');
const latency = ok.map((r) => Number(r.latencyMs)).filter(Number.isFinite);
const distance = ok.map((r) => Number(r.blockDistance)).filter(Number.isFinite);
const reasons = new Map();
for (const r of rows.filter((x) => x.status !== 'success')) {
  const reason = r.failureReason || 'unspecified';
  reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
}
const successRate = rows.length ? (ok.length / rows.length * 100).toFixed(1) : 'n/a';
const runsPerMode = [...new Set(rows.map((r) => r.mode).filter(Boolean))].map((mode) => {
  const group = rows.filter((r) => r.mode === mode), wins = group.filter((r) => r.status === 'success');
  const ms = wins.map((r) => Number(r.latencyMs)).filter(Number.isFinite);
  const blocks = wins.map((r) => Number(r.blockDistance)).filter(Number.isFinite);
  return `| ${mode} | ${group.length} | ${wins.length} | ${group.length ? (wins.length / group.length * 100).toFixed(1) : 'n/a'}% | ${fmt(quantile(ms, .5))} | ${fmt(quantile(ms, .95))} | ${fmt(ms.length ? Math.max(...ms) : null)} | ${quantile(blocks, .5) ?? 'n/a'} | ${quantile(blocks, .95) ?? 'n/a'} | ${blocks.length ? Math.max(...blocks) : 'n/a'} |`;
});
// tip as a share of the repayment, in percent with 3 decimals
const tipPct = (r) => (Number(r.amount) > 0 ? ((Number(r.tip) / Number(r.amount)) * 100).toFixed(3) : 'n/a');
// Gas and tip, from the execution receipts the driver recorded (rows written before these columns existed have none).
const gasRows = ok.filter((r) => r.gasUsed && r.gasCostUsdc && r.tipOverGas !== '');
const gasLines = gasRows.length ? [
  '| Run | Mode | Token | Repaid | Tip | gasUsed | Gas cost (USDC) | Tip / gas | Tip / repay | Execution tx |',
  '|---|---|---|---:|---:|---:|---:|---:|---:|---|',
  ...gasRows.map((r) => `| ${r.runId} | ${r.mode} | ${r.token} | ${r.amount} | ${r.tip} | ${r.gasUsed} | ${r.gasCostUsdc} | ${r.tipOverGas} | ${tipPct(r)} % | ${r.txHash} |`),
  '',
  `- Tip / gas: min ${Math.min(...gasRows.map((r) => Number(r.tipOverGas))).toFixed(4)}, p50 ${quantile(gasRows.map((r) => Number(r.tipOverGas)), .5).toFixed(4)} (gas in native USDC; for EURC policies the tip is EURC, so the ratio is approximate).`,
  ...(() => {
    const small = gasRows.filter((r) => Number(r.amount) > 0 && Number(r.amount) < 2);
    if (!small.length) return ['- Every repayment was 2.00 or more, so every tip stayed within 0.5 % of its repayment.'];
    const p = small.map((r) => Number(tipPct(r)));
    return [`- Repayments below 2.00: ${small.length} of ${gasRows.length}. There the tip is ${Math.min(...p).toFixed(3)}–${Math.max(...p).toFixed(3)} % of the repayment${Math.min(...p) > 0.5 ? ', above 0.5 %' : ''}: the contract's 0.01 minimum tip dominates small repayments.`];
  })(),
] : ['- No receipt gas recorded in these rows.'];
const failureLines = [...reasons].map(([reason, count]) => {
  const txs = rows.filter((r) => r.status !== 'success' && (r.failureReason || 'unspecified') === reason).map((r) => r.txHash).filter(Boolean);
  return `- ${reason}: ${count}${txs.length ? `; tx ${txs.join(', ')}` : ''}`;
});
const body = [
  '# Price drop benchmark summary', '',
  `Generated from \`${relative(resolve(dirname(fileURLToPath(import.meta.url)), '..'), input)}\` by \`bench/summary.mjs\`. No metrics are hand-entered.`, '',
  `- Recorded runs: ${rows.length}`,
  `- Successes: ${ok.length}`,
  `- Overall success rate: ${successRate}${rows.length ? '%' : ''}`,
  '- Latency: block timestamp difference (1-second timestamp granularity); block distance is execution block minus trigger block.', '',
  '| Mode | Runs | Success | Success rate | p50 latency | p95 latency | Max latency | p50 blocks | p95 blocks | Max blocks |',
  '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
  ...(runsPerMode.length ? runsPerMode : ['| n/a | 0 | 0 | n/a | n/a | n/a | n/a | n/a | n/a | n/a |']), '',
  '## Gas and tip (successful runs)', '', ...gasLines, '',
  '## Failures', '', ...(failureLines.length ? failureLines : ['- None recorded.']), '',
  '## Integrity notes', '',
  '- Trigger/execution evidence is read from finalized Arc blocks and `ProtectionExecuted` receipts.',
  '- A missing receipt is recorded as a failure with no execution block; it is never counted as a success.',
  '- Do not compare runs across networks or different contract versions without labeling them.', '',
].join('\n');
await mkdir(dirname(output), { recursive: true });
await writeFile(output, body);
console.log(JSON.stringify({ output, rows: rows.length, successes: ok.length, successRate }));
