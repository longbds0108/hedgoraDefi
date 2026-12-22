#!/usr/bin/env node
/**
 * Executes the four price-source changes queued by the v5 deploy (Arc Testnet, chain 5042002), one per market, each as
 * soon as its readyAt has passed. The configuration is the one queued on chain: the list [primary, reference], primary =
 * the market's Pyth Pro relay feed, reference = the Chronicle adapter of the same pair, maxDeviationBps 200, maxOracleAge
 * 900 s. Nothing is queued again and the order of the sources is not changed.
 *
 * The ProtectionManager of this manifest uses the list API, executePriceSources(adapter, address[] sources), the same as the
 * source on the branch. The opIds are checked against the manifest before anything is sent. scripts/execute-all-timelocks-
 * testnet.mjs runs this and the keeper change in one command; this script is the same work for the four sources alone.
 *
 * Dry-run is the default. It reads the chain and prints, per market, the readyAt (UTC and Vietnam time), the chain time and
 * the state. Nothing is signed or sent.
 *   node script/execute-price-sources-testnet.mjs            dry-run
 *   node script/execute-price-sources-testnet.mjs --execute  waits for each readyAt in turn, then executes and reads back
 *
 * Environment:
 *   DEPLOYER_KEY or DEPLOYER_PRIVATE_KEY   the owner key (0x + 64 hex). Read only with --execute; never printed.
 *                                          If unset, DEPLOYER_PRIVATE_KEY is read from contracts/.env (git-ignored).
 *   ARC_RPC_URL                            default https://rpc.testnet.arc.io
 */
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicClient, createWalletClient, defineChain, encodeFunctionData, getAddress, http, parseAbi } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

const here = dirname(fileURLToPath(import.meta.url));
const CONTRACTS = join(here, '..');
const EXECUTE = process.argv.includes('--execute');
const RPC = (process.env.ARC_RPC_URL || 'https://rpc.testnet.arc.io').trim();
const CHAIN_ID = 5042002;
const MANIFEST = join(CONTRACTS, 'deployments', 'arc-testnet-v5.json');

const ABI = parseAbi([
  'function executePriceSources(address adapter, address[] sources)',
  'function priceSourcesOpId(address adapter, address[] sources) pure returns (bytes32)',
  'function sourcesOf(address adapter) view returns (address[])',
  'function readyAt(bytes32 opId) view returns (uint256)',
  'function owner() view returns (address)',
  'function maxOracleAge() view returns (uint256)',
  'function maxDeviationBps() view returns (uint256)',
]);

function fromEnvFile(file, name) {
  if (!existsSync(file)) return '';
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && m[1] === name) return m[2].replace(/^['"]|['"]$/g, '');
  }
  return '';
}
const hex = (k) => (k.startsWith('0x') ? k : `0x${k}`);
const ICT = (sec) => new Date((sec + 7 * 3600) * 1000).toISOString().replace('T', ' ').slice(0, 19) + ' ICT';
const UTC = (sec) => new Date(sec * 1000).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const deployed = JSON.parse(readFileSync(MANIFEST, 'utf8'));
const manager = getAddress(deployed.core.ProtectionManager);
const entries = deployed.priceSources.entries;

const chain = defineChain({ id: CHAIN_ID, name: 'Arc Testnet', nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const pub = createPublicClient({ chain, transport: http(RPC, { retryCount: 3, timeout: 30_000 }) });
if ((await pub.getChainId()) !== CHAIN_ID) { console.error('Refusing to run: RPC is not Arc Testnet (chain id 5042002).'); process.exit(2); }

async function chainTime() {
  return Number((await pub.getBlock({ blockTag: 'latest' })).timestamp);
}

// ---- checks before anything is sent: the opId of each entry, the readyAt on chain, and the parameters
const plan = [];
for (const e of entries) {
  const adapter = getAddress(e.adapter), primary = getAddress(e.primary), reference = getAddress(e.reference);
  const sources = [primary, reference];
  const opId = await pub.readContract({ address: manager, abi: ABI, functionName: 'priceSourcesOpId', args: [adapter, sources] });
  if (opId.toLowerCase() !== e.opId.toLowerCase()) throw new Error(`${e.market}: opId on chain ${opId} differs from the manifest ${e.opId}`);
  const readyAt = Number(await pub.readContract({ address: manager, abi: ABI, functionName: 'readyAt', args: [opId] }));
  if (readyAt !== e.readyAt) throw new Error(`${e.market}: readyAt on chain ${readyAt} differs from the manifest ${e.readyAt}`);
  const now = await chainTime();
  const current = await pub.readContract({ address: manager, abi: ABI, functionName: 'sourcesOf', args: [adapter] });
  plan.push({ market: e.market, adapter, sources, opId, readyAt });
  const state = now >= readyAt ? 'READY' : `waits ${readyAt - now} s`;
  console.log(`${e.market.padEnd(12)} readyAt ${UTC(readyAt)} = ${ICT(readyAt)} | ${state} | sources now: [${current.join(', ') || 'none'}]`);
}
const now0 = await chainTime();
console.log(`chain time now ${UTC(now0)} = ${ICT(now0)}`);
console.log(`maxOracleAge ${await pub.readContract({ address: manager, abi: ABI, functionName: 'maxOracleAge' })} s, maxDeviationBps ${await pub.readContract({ address: manager, abi: ABI, functionName: 'maxDeviationBps' })}`);

if (!EXECUTE) {
  console.log('\nDRY-RUN. Nothing signed or sent. To execute, run with --execute once the readyAt times above have passed (or leave it running: it waits for each one).');
  process.exit(0);
}

// ---- execute: the key is read only here. The sender must be the owner of the manager.
const keyText = (process.env.DEPLOYER_KEY || process.env.DEPLOYER_PRIVATE_KEY || '').trim()
  || fromEnvFile(join(CONTRACTS, '.env'), 'DEPLOYER_PRIVATE_KEY');
if (!/^0x[0-9a-fA-F]{64}$/.test(hex(keyText))) {
  console.error('--execute needs the owner key: DEPLOYER_PRIVATE_KEY in contracts/.env, or DEPLOYER_KEY. Nothing was sent.');
  process.exit(2);
}
const account = privateKeyToAccount(hex(keyText));
const owner = await pub.readContract({ address: manager, abi: ABI, functionName: 'owner' });
if (getAddress(owner) !== account.address) {
  console.error(`The key's address ${account.address} is not the owner ${owner} of the ProtectionManager. Nothing was sent.`);
  process.exit(2);
}
const wal = createWalletClient({ account, chain, transport: http(RPC, { retryCount: 0, timeout: 30_000 }) });
const explorer = 'https://explorer.testnet.arc.io/tx/';

for (const p of plan) {
  // wait on chain time, not on the wall clock, so the readyAt is the one the contract checks
  for (;;) {
    const t = await chainTime();
    if (t >= p.readyAt) break;
    const wait = p.readyAt - t;
    console.log(`${p.market}: waiting ${wait} s more (until ${UTC(p.readyAt)})`);
    await sleep(Math.min(wait, 60) * 1000);
  }
  const args = [p.adapter, p.sources];
  // simulate first: a revert (for example TooEarly or a changed opId) stops before anything is signed
  await pub.call({ account: account.address, to: manager, data: encodeFunctionData({ abi: ABI, functionName: 'executePriceSources', args }) })
    .catch((e) => { throw new Error(`${p.market}: executePriceSources would revert: ${(e.shortMessage || e.message).split('\n')[0]}`); });
  const prep = await wal.prepareTransactionRequest({ account, chain, to: manager, data: encodeFunctionData({ abi: ABI, functionName: 'executePriceSources', args }) });
  prep.gas = (prep.gas * 3n) / 2n;
  const hash = await wal.sendTransaction(prep);
  const r = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (r.status !== 'success') throw new Error(`${p.market}: executePriceSources reverted: ${hash}`);
  const after = (await pub.readContract({ address: manager, abi: ABI, functionName: 'sourcesOf', args: [p.adapter] })).map((a) => getAddress(a));
  const ok = after.length === p.sources.length && after.every((a, i) => a === p.sources[i]);
  console.log(`${p.market.padEnd(12)} executed ${explorer}${hash} (block ${r.blockNumber}) | sources: [${after.join(', ')}] | ${ok ? 'OK' : 'MISMATCH'}`);
  if (!ok) throw new Error(`${p.market}: sources after execute do not match the queued list`);
}
console.log('All four price-source changes are executed.');
