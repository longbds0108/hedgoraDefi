#!/usr/bin/env node
/**
 * One command for every queued v5 timelock on Arc Testnet (chain 5042002), after the last of them is ready:
 *   1. executeSetKeeper(keeper, true)           the keeper wallet becomes a keeper (readyAt 22:51:14 Vietnam time)
 *   2. executePriceSources for cirbtc-usdc, cirbtc-eurc, mock-usdc, mock-eurc (readyAt 22:51:17 to 22:51:22 Vietnam time)
 * All readyAt times are in the manifest (deployments/arc-testnet-v5.json). The run is all or nothing: it first checks every
 * item on chain, and if any is not ready yet it sends nothing and prints the plan with the time it can run. The last item
 * is ready at 22:51:22 Vietnam time on 23/12/2026, so run it at or after that time.
 *
 * Dry-run is the default. It prints the plan and the state of each item.
 *   node script/execute-all-timelocks-testnet.mjs            plan only
 *   node script/execute-all-timelocks-testnet.mjs --execute  sends the five transactions, in order, if all are ready
 *
 * After each transaction the on-chain effect is read back (isKeeper true; sourcesOf equal to the queued list). The
 * transaction hashes are printed. Environment as in execute-set-keeper-testnet.mjs. The key is never printed.
 */
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getAddress } from 'viem';
import {
  describeRow, ictText, keeperItem, loadManifest, priceSourceItem, readOwnerAccount, runAll, viemClient,
} from './lib/timelock.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const CONTRACTS = join(here, '..');
const EXECUTE = process.argv.includes('--execute');
const RPC = (process.env.ARC_RPC_URL || 'https://rpc.testnet.arc.io').trim();
const manifest = loadManifest(join(CONTRACTS, 'deployments', 'arc-testnet-v5.json'));
const manager = getAddress(manifest.core.ProtectionManager);

const items = [
  keeperItem(manifest.keeper.address),
  ...manifest.priceSources.entries.map(priceSourceItem),
];

const account = EXECUTE ? readOwnerAccount(CONTRACTS) : null;
const client = viemClient({ rpc: RPC, manager, account });
if (EXECUTE) {
  const owner = await client.read('owner');
  if (getAddress(owner) !== account.address) {
    console.error(`The key's address ${account.address} is not the owner of the ProtectionManager (${owner}). Nothing sent.`);
    process.exit(2);
  }
}

const out = await runAll(client, items, { execute: EXECUTE });
console.log(`Plan (${items.length} items, in this order):`);
for (const row of out.rows) console.log(`  ${describeRow(row)}`);

if (out.mode === 'dry-run') {
  const last = Math.max(...out.rows.map((r) => r.readyAt));
  console.log(`\nDRY-RUN. Nothing sent. All items can run once the last is ready: ${ictText(last)}.`);
  process.exit(0);
}
if (out.mode === 'not-ready') {
  const waiting = out.rows.filter((r) => r.state !== 'ready');
  const last = Math.max(...out.rows.map((r) => r.readyAt));
  console.error(`\nNot executed: ${waiting.length} item(s) not ready. Nothing sent. Run again at or after ${ictText(last)}.`);
  process.exit(2);
}

console.log('');
for (const r of out.results) console.log(`executed ${r.label}: tx ${r.hash} (block ${r.blockNumber})`);
console.log(`isKeeper(${getAddress(manifest.keeper.address)}): ${await client.read('isKeeper', [manifest.keeper.address])}`);
for (const e of manifest.priceSources.entries) {
  const list = await client.read('sourcesOf', [e.adapter]);
  console.log(`sourcesOf ${e.market}: [${list.map((a) => getAddress(a)).join(', ')}]`);
}
console.log('\nAll timelocks executed and read back.');
