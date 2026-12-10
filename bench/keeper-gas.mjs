#!/usr/bin/env node
/**
 * Takes all of the keeper wallet's USDC (Arc's gas token) for the permissionless benchmark, so no keeper instance,
 * known or not, can send a transaction; then gives back exactly what was taken. The owner agreed to both transfers.
 *
 *   node bench/keeper-gas.mjs drain     # keeper → bench wallet, the whole balance; then reads the balance (must be 0)
 *   node bench/keeper-gas.mjs status    # keeper balance and nonce
 *   node bench/keeper-gas.mjs restore   # bench wallet → keeper, exactly the drained amount
 *
 * Keys: BENCH_EXECUTOR_PRIVATE_KEY from the git-ignored .env files; KEEPER_PRIVATE_KEY (drain only) from the shell, never printed.
 * Record: bench/results/<date>/keeper-gas.json, or <BENCH_OUT_DIR>/keeper-gas.json (one folder per contract version).
 *
 * A plain value transfer between wallets uses exactly 21,000 gas. Sent as a legacy transaction with a fixed gas
 * price, its fee is exactly 21,000 × gasPrice, so value = balance − fee leaves 0 wei behind.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { formatUnits } from 'viem';
import { ROOT, assertArcTestnet, pub, today, wallet } from './lib.mjs';

const KEEPER = '0xeB547BF08F04bcF8911dCCD0989175513a9E0089';
const BENCH = '0xe56215b0b64bca8Bb0ee456314C0a8b32beC63d9';
const dir = process.env.BENCH_OUT_DIR ? resolve(process.env.BENCH_OUT_DIR) : resolve(ROOT, 'bench', 'results', today());
const file = resolve(dir, 'keeper-gas.json');
const load = async () => JSON.parse(await readFile(file, 'utf8').catch(() => '{}'));
const save = async (d) => { await mkdir(dir, { recursive: true }); await writeFile(file, JSON.stringify(d, null, 2) + '\n'); };
const usdc = (wei) => formatUnits(wei, 18);

async function status(atLeast = 0n) {
  // never read before `atLeast` (the block of a transfer just made): a lagging RPC node once answered one block early
  let block = await pub.getBlockNumber({ cacheTime: 0 });
  for (let i = 0; block < atLeast && i < 20; i++) { await new Promise((r) => setTimeout(r, 500)); block = await pub.getBlockNumber({ cacheTime: 0 }); }
  if (block < atLeast) block = atLeast;
  const [balance, nonce] = await Promise.all([pub.getBalance({ address: KEEPER, blockNumber: block }), pub.getTransactionCount({ address: KEEPER, blockNumber: block })]);
  return { block: block.toString(), balanceWei: balance.toString(), balanceUsdc: usdc(balance), nonce };
}

async function transfer(from, to, value, label) {
  // the public RPC sometimes answers eth_sendRawTransaction with "does not exist": nothing was sent, so resend
  let hash;
  for (let attempt = 0; ; attempt++) {
    try { hash = await from.client.sendTransaction({ to, value, ...(from.fixed ?? {}) }); break; } catch (e) {
      if (attempt >= 7 || !/eth_sendRawTransaction" does not exist/.test(e.shortMessage ?? e.message ?? '')) throw e;
      await new Promise((r) => setTimeout(r, Math.min(3000 * (attempt + 1), 10_000)));
    }
  }
  const r = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (r.status !== 'success') throw new Error(`${label} reverted: ${hash}`);
  const b = await pub.getBlock({ blockNumber: r.blockNumber });
  const rec = { step: label, from: from.address, to, valueWei: value.toString(), valueUsdc: usdc(value), tx: hash, block: r.blockNumber.toString(), time: new Date(Number(b.timestamp) * 1000).toISOString(), gasUsed: r.gasUsed.toString(), effectiveGasPrice: r.effectiveGasPrice.toString() };
  console.log(JSON.stringify(rec));
  return rec;
}

await assertArcTestnet();
const cmd = process.argv[2];
const data = await load();
if (cmd === 'status') {
  console.log(JSON.stringify(await status()));
} else if (cmd === 'drain') {
  if (data.drain && !data.restore) throw new Error('Already drained and not restored yet; run "restore" first.');
  // The keeper key is not kept on this machine (removed from keeper/.env on 2026-12-10; it lives in the Railway keeper
  // service). Only this step needs it: stop with a plain message, before anything is sent, when it is not given.
  let keeper;
  try { keeper = wallet('KEEPER_PRIVATE_KEY'); } catch {
    console.error('keeper-gas drain needs the keeper key, which is not stored on this machine. Give it for this one run only:\n'
      + '  KEEPER_PRIVATE_KEY=<key> node keeper-gas.mjs drain\nNothing was sent.');
    process.exit(2);
  }
  if (keeper.address.toLowerCase() !== KEEPER.toLowerCase()) throw new Error('KEEPER_PRIVATE_KEY is not the keeper wallet; stopping.');
  const gasPrice = await pub.getGasPrice();
  const balance = await pub.getBalance({ address: KEEPER });
  const fee = 21_000n * gasPrice;
  if (balance <= fee) throw new Error(`Keeper balance ${usdc(balance)} does not cover the fee.`);
  keeper.fixed = { type: 'legacy', gas: 21_000n, gasPrice };
  const rec = await transfer(keeper, BENCH, balance - fee, 'drain keeper gas to the bench wallet');
  const after = await status(BigInt(rec.block));
  data.drain = { ...rec, balanceBeforeWei: balance.toString(), feeWei: fee.toString(), after };
  data.restore = undefined;
  await save(data);
  console.log(JSON.stringify({ keeperAfter: after }));
  if (after.balanceWei !== '0') { console.error('Keeper balance is not 0; do not start the permissionless phase.'); process.exit(1); }
} else if (cmd === 'restore') {
  if (!data.drain) throw new Error('Nothing drained in today\'s record.');
  if (data.restore) throw new Error('Already restored.');
  const bench = wallet('BENCH_EXECUTOR_PRIVATE_KEY');
  if (bench.address.toLowerCase() !== BENCH.toLowerCase()) throw new Error('BENCH_EXECUTOR_PRIVATE_KEY is not the bench wallet; stopping.');
  const before = await status();
  const rec = await transfer(bench, KEEPER, BigInt(data.drain.valueWei), 'restore keeper gas from the bench wallet');
  data.restore = { ...rec, before, after: await status(BigInt(rec.block)) };
  await save(data);
  console.log(JSON.stringify({ keeperAfter: data.restore.after }));
} else {
  console.error('usage: keeper-gas.mjs drain | status | restore');
  process.exit(2);
}
