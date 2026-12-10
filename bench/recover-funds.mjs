#!/usr/bin/env node
/**
 * Returns the proof and benchmark money still on a Hedgora deployment (v3 or the current v4) to the wallets that own it:
 * revokePolicy on every live (active or paused) policy of the wallet, then withdraw its whole reserve balance per token.
 * Nothing moves between wallets: each wallet signs for its own policies and withdraws to itself. Every revoked policy
 * must then quote NotActive.
 *
 *   node bench/recover-funds.mjs status v4   # read-only: live policies and reserve balances per wallet
 *   node bench/recover-funds.mjs run v4      # revoke + withdraw, then write bench/results/<date>/recover-v4.json
 *
 * (bench/recover-v3.mjs is the first form of this script, kept as run on 2026-12-09.)
 *
 * Wallets: BENCH_EXECUTOR_PRIVATE_KEY, PROOF_PROTECTED_PRIVATE_KEY, PROOF_UNPROTECTED_PRIVATE_KEY (keeper/.env).
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ROOT, abi, assertArcTestnet, fmt, json, read, send, today, wallet } from './lib.mjs';

const VERSION = process.argv[3];
const FILES = { v3: 'arc-testnet-v3.json', v4: 'arc-testnet.json' };
if (!FILES[VERSION]) { console.error('usage: recover-funds.mjs status|run v3|v4'); process.exit(2); }
const dep = JSON.parse(readFileSync(resolve(ROOT, 'contracts', 'deployments', FILES[VERSION]), 'utf8'));
const PM3 = dep.core.ProtectionManager;
const VAULT3 = dep.core.ReserveVault;
const TOKENS = { USDC: dep.tokens.USDC.address, EURC: dep.tokens.EURC.address };
const NOT_ACTIVE = 1;
const WALLETS = ['BENCH_EXECUTOR_PRIVATE_KEY', 'PROOF_PROTECTED_PRIVATE_KEY', 'PROOF_UNPROTECTED_PRIVATE_KEY'];
const STATUS = ['None', 'Active', 'Paused', 'Revoked'];
const symOf = (token) => Object.keys(TOKENS).find((k) => TOKENS[k].toLowerCase() === token.toLowerCase());

async function stateOf(address) {
  const ids = await read(PM3, abi.manager, 'policiesOf', [address]);
  const live = [];
  for (const id of ids) {
    const p = await read(PM3, abi.manager, 'policy', [id]);
    if (p.status !== 1 && p.status !== 2) continue;
    live.push({ id, status: STATUS[p.status], sym: symOf(p.token), allocation: await read(VAULT3, abi.vault, 'allocation', [id]) });
  }
  const free = {};
  for (const [sym, t] of Object.entries(TOKENS)) free[sym] = await read(VAULT3, abi.vault, 'freeBalance', [address, t]);
  return { ids: ids.length, live, free };
}

const cmd = process.argv[2];
if (!['status', 'run'].includes(cmd)) { console.error('usage: recover-funds.mjs status|run v3|v4'); process.exit(2); }
await assertArcTestnet();
const out = { generatedBy: `bench/recover-funds.mjs ${VERSION}`, version: VERSION, manager: PM3, vault: VAULT3, date: new Date().toISOString(), wallets: [] };
for (const name of WALLETS) {
  const w = wallet(name);
  const before = await stateOf(w.address);
  const row = {
    wallet: name.replace('_PRIVATE_KEY', ''), address: w.address,
    before: { live: before.live.map((p) => ({ id: p.id, status: p.status, token: p.sym, allocation: fmt(p.allocation, 6) })), free: Object.fromEntries(Object.entries(before.free).map(([k, v]) => [k, fmt(v, 6)])) },
    txs: [],
  };
  console.log(json({ wallet: row.wallet, address: w.address, ...row.before }).replace(/\s+/g, " "));
  if (cmd === 'run') {
    for (const p of before.live) {
      const r = await send(w, PM3, abi.manager, 'revokePolicy', [p.id], `revoke ${VERSION} #${p.id}`);
      row.txs.push({ action: 'revokePolicy', policy: p.id, token: p.sym, amount: fmt(p.allocation, 6), tx: r.hash, block: r.block.number });
    }
    for (const [sym, t] of Object.entries(TOKENS)) {
      const free = await read(VAULT3, abi.vault, 'freeBalance', [w.address, t]);
      if (free === 0n) continue;
      const r = await send(w, VAULT3, abi.vault, 'withdraw', [t, free], `withdraw ${VERSION} ${sym}`);
      row.txs.push({ action: 'withdraw', token: sym, amount: fmt(free, 6), to: w.address, tx: r.hash, block: r.block.number });
    }
    const after = await stateOf(w.address);
    const quotes = [];
    for (const p of before.live) quotes.push({ id: p.id, skip: Number((await read(PM3, abi.manager, 'quote', [p.id])).skip) });
    row.after = { live: after.live.length, free: Object.fromEntries(Object.entries(after.free).map(([k, v]) => [k, fmt(v, 6)])), quotes: quotes.map((q) => ({ id: q.id, skip: q.skip === NOT_ACTIVE ? 'NotActive' : q.skip })) };
    if (after.live.length || Object.values(after.free).some((v) => v !== 0n)) throw new Error(`${row.wallet}: money left on ${VERSION} after recovery`);
    if (quotes.some((q) => q.skip !== NOT_ACTIVE)) throw new Error(`${row.wallet}: a revoked policy does not quote NotActive`);
  }
  out.wallets.push(row);
}
if (cmd === 'run') {
  const dir = resolve(ROOT, 'bench', 'results', today());
  await mkdir(dir, { recursive: true });
  await writeFile(resolve(dir, `recover-${VERSION}.json`), json(out) + '\n');
  console.log(`written ${resolve(dir, `recover-${VERSION}.json`)}`);
}
