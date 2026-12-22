#!/usr/bin/env node
/**
 * Whitelists a Hedgora ChroniclePriceAdapter on the four Chronicle feeds of Arc Testnet, through the SelfKisser:
 * selfKiss(feed, adapter) for each feed. Until this is done, the adapter's reads revert NotTolled.
 *
 * Dry-run is the default. It reads each feed and prints the transactions it would send. Nothing is signed or sent.
 *   ADAPTER_ADDRESS=0x... node script/whitelist-chronicle.mjs
 *   node script/whitelist-chronicle.mjs --adapter 0x...
 *
 * --send sends, and only when all of these hold:
 *   - the terminal is interactive, and you type SEND when asked;
 *   - WHITELIST_PRIVATE_KEY is set in the environment (never read from a file, never printed);
 *   - each feed is fresh (younger than 1 hour) at the moment it is sent. A stale feed is refused and nothing is sent for it.
 *
 * Environment: ARC_RPC_URL (default https://rpc.testnet.arc.io), ADAPTER_ADDRESS, WHITELIST_PRIVATE_KEY (with --send only).
 * Exit codes: 0 ok, 2 usage or not confirmed, 3 some feed refused, 1 a transaction reverted.
 */
import { createInterface } from 'node:readline/promises';
import { createPublicClient, createWalletClient, defineChain, getAddress, http, isAddress, zeroAddress } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { CHAIN_ID, chainNow, formatWhitelistPlan, planWhitelist, sendWhitelistRows } from './lib/chronicle.mjs';

const args = process.argv.slice(2);
const SEND = args.includes('--send');
const argAdapter = (() => {
  const i = args.indexOf('--adapter');
  if (i >= 0) return args[i + 1];
  return args.find((a) => a.startsWith('--adapter='))?.slice('--adapter='.length);
})();
const RPC = (process.env.ARC_RPC_URL || 'https://rpc.testnet.arc.io').trim();
const raw = (argAdapter || process.env.ADAPTER_ADDRESS || '').trim();

if (!isAddress(raw) || getAddress(raw) === zeroAddress) {
  console.error('Give the adapter address: --adapter 0x... or ADAPTER_ADDRESS. Nothing was done.');
  process.exit(2);
}
const adapter = getAddress(raw);

const chain = defineChain({ id: CHAIN_ID, name: 'Arc Testnet', nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const client = createPublicClient({ chain, transport: http(RPC, { retryCount: 3, timeout: 30_000 }) });
if ((await client.getChainId()) !== CHAIN_ID) {
  console.error('Refusing to run: the RPC is not Arc Testnet (chain id 5042002).');
  process.exit(2);
}

const now = await chainNow(client);
const rows = await planWhitelist({ client, adapter, now });
console.log(formatWhitelistPlan(rows, { adapter, send: SEND }).join('\n'));

if (!SEND) {
  console.log('\nNothing was sent. To send, run again with --send (interactive, with WHITELIST_PRIVATE_KEY set).');
  process.exit(0);
}

// ---- send path
const keyText = (process.env.WHITELIST_PRIVATE_KEY || '').trim();
if (!/^0x[0-9a-fA-F]{64}$/.test(keyText)) {
  console.error('--send needs WHITELIST_PRIVATE_KEY in the environment (0x + 64 hex). Nothing was sent.');
  process.exit(2);
}
if (!process.stdin.isTTY) {
  console.error('--send needs an interactive terminal to type SEND. Nothing was sent.');
  process.exit(2);
}
const toSend = rows.filter((r) => r.send);
if (toSend.length === 0) {
  console.log('\nNo feed is fresh and not yet whitelisted. Nothing was sent.');
  process.exit(3);
}
const rl = createInterface({ input: process.stdin, output: process.stdout });
const answer = (await rl.question(`\nType SEND to whitelist ${adapter} on ${toSend.length} feed(s): `)).trim();
rl.close();
if (answer !== 'SEND') {
  console.error('Not confirmed (the word was not SEND). Nothing was sent.');
  process.exit(2);
}

const wallet = createWalletClient({ account: privateKeyToAccount(keyText), chain, transport: http(RPC, { retryCount: 0, timeout: 30_000 }) });
const results = await sendWhitelistRows({ client, wallet, adapter, now: await chainNow(client) });
for (const r of results) {
  console.log(`${r.name.padEnd(12)} ${r.status.padEnd(9)} ${r.hash ?? ''} ${r.reason ?? ''}`.trimEnd());
}
if (results.some((r) => r.status === 'reverted')) process.exit(1);
if (results.some((r) => r.status === 'refused')) process.exit(3);
process.exit(0);
