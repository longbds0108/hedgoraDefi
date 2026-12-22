#!/usr/bin/env node
/**
 * Executes the queued keeper change of the v5 deploy: executeSetKeeper(keeper, true) on the ProtectionManager, Arc Testnet
 * (chain 5042002). The change is executable from its readyAt (16:24:45 Vietnam time, 23/12/2026; see the manifest).
 *
 * Dry-run is the default. It reads the chain and prints the state, the readyAt in UTC and Vietnam time, and the current
 * isKeeper. Nothing is signed or sent.
 *   node script/execute-set-keeper-testnet.mjs            dry-run
 *   node script/execute-set-keeper-testnet.mjs --execute  executes only if the change is ready; otherwise it refuses,
 *                                                         sends nothing, and prints when it can run
 *
 * Environment: DEPLOYER_KEY or DEPLOYER_PRIVATE_KEY (the owner key), else DEPLOYER_PRIVATE_KEY in contracts/.env.
 * It is read only with --execute and is never printed. ARC_RPC_URL defaults to https://rpc.testnet.arc.io.
 */
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getAddress } from 'viem';
import {
  describeRow, executeItem, ictText, inspect, keeperItem, loadManifest, readOwnerAccount, viemClient,
} from './lib/timelock.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const CONTRACTS = join(here, '..');
const EXECUTE = process.argv.includes('--execute');
const RPC = (process.env.ARC_RPC_URL || 'https://rpc.testnet.arc.io').trim();
const manifest = loadManifest(join(CONTRACTS, 'deployments', 'arc-testnet-v5.json'));
const manager = getAddress(manifest.core.ProtectionManager);
const keeper = getAddress(manifest.keeper.address);
const item = keeperItem(keeper);

if (!EXECUTE) {
  const client = viemClient({ rpc: RPC, manager });
  const [row] = await inspect(client, [item]);
  console.log(describeRow(row));
  console.log(`isKeeper(${keeper}) now: ${await client.read('isKeeper', [keeper])}`);
  console.log(row.state === 'ready'
    ? '\nDRY-RUN. The change is ready. Run with --execute to send it.'
    : '\nDRY-RUN. Nothing signed or sent. Run with --execute once it is ready.');
  process.exit(0);
}

const account = readOwnerAccount(CONTRACTS);
const client = viemClient({ rpc: RPC, manager, account });
const owner = await client.read('owner');
if (getAddress(owner) !== account.address) {
  console.error(`The key's address ${account.address} is not the owner of the ProtectionManager (${owner}). Nothing sent.`);
  process.exit(2);
}
const [row] = await inspect(client, [item]);
console.log(describeRow(row));
if (row.state !== 'ready') {
  console.error(`Not executed: the change is ${row.state}. It can run from ${row.readyAt ? ictText(row.readyAt) : 'n/a'}. Nothing sent.`);
  process.exit(2);
}
const result = await executeItem(client, row);
console.log(`executed ${result.label}: tx ${result.hash} (block ${result.blockNumber})`);
console.log(`isKeeper(${keeper}) now: ${await client.read('isKeeper', [keeper])}`);
