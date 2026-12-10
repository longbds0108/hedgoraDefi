#!/usr/bin/env node
/**
 * Re-reads every transaction a benchmark run recorded, with eth_getTransactionReceipt, and checks it against the CSV:
 * the execution receipt is status 1, sent to the ProtectionManager, emits ProtectionExecuted for the run's policy in
 * the recorded block with the recorded amount; the price update is status 1 and sent to one of the mock feeds.
 *
 *   node bench/verify-runs.mjs [bench/results/<date> | path/to/runs.csv]     # default: today's folder
 *
 * Writes verify-runs.json next to runs.csv (verify-<name>.json for another CSV name); exits 1 if any check fails.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { formatUnits } from 'viem';
import { FEEDS, PM, ROOT, abi, events, pub, today } from './lib.mjs';

const arg = resolve(process.argv[2] ?? resolve(ROOT, 'bench', 'results', today()));
const csvFile = arg.endsWith('.csv') ? arg : resolve(arg, 'runs.csv');
const dir = dirname(csvFile);
const outFile = resolve(dir, basename(csvFile) === 'runs.csv' ? 'verify-runs.json' : `verify-${basename(csvFile, '.csv')}.json`);
const text = await readFile(csvFile, 'utf8');
const parse = (line) => { const out = []; let cur = '', q = false; for (const ch of line) { if (ch === '"') q = !q; else if (ch === ',' && !q) { out.push(cur); cur = ''; } else cur += ch; } out.push(cur); return out; };
const [head, ...lines] = text.trim().split('\n');
const keys = parse(head);
const rows = lines.map((l) => Object.fromEntries(parse(l).map((v, i) => [keys[i], v])));
const feeds = Object.values(FEEDS).map((x) => x.toLowerCase());

const checks = [];
for (const r of rows.filter((x) => x.status === 'success')) {
  const ex = await pub.getTransactionReceipt({ hash: r.txHash });
  const ev = events(ex, abi.manager, 'ProtectionExecuted').find((e) => e.args.id.toString() === r.policyId);
  const decimals = 6;
  checks.push({
    run: r.runId, kind: 'execution', hash: r.txHash, status: ex.status, to: ex.to, block: ex.blockNumber.toString(),
    ok: ex.status === 'success' && ex.to?.toLowerCase() === PM.toLowerCase() && !!ev && ex.blockNumber.toString() === r.executionBlock && formatUnits(ev.args.amount, decimals) === r.amount,
  });
  const fx = await pub.getTransactionReceipt({ hash: r.feedTxHash });
  checks.push({
    run: r.runId, kind: 'price update', hash: r.feedTxHash, status: fx.status, to: fx.to, block: fx.blockNumber.toString(),
    ok: fx.status === 'success' && feeds.includes(fx.to?.toLowerCase()) && fx.blockNumber.toString() === r.triggerBlock,
  });
}
const result = { at: new Date().toISOString(), csv: csvFile.slice(ROOT.length + 1), manager: PM, transactions: checks.length, allOk: checks.length > 0 && checks.every((c) => c.ok), checks };
await writeFile(outFile, JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({ transactions: result.transactions, allOk: result.allOk, failed: checks.filter((c) => !c.ok).map((c) => `${c.run} ${c.kind}`) }));
if (!result.allOk) process.exit(1);
