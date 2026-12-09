#!/usr/bin/env node
/**
 * Pause the Arc Mainnet ProtectionManager (v1-mainnet). Read the header of this file before running it.
 *
 *   node script/mainnet-pause.mjs                 dry run: checks the chain and state, prints the calldata and the command
 *
 *   OWNER_KEY=0x...  CONFIRM_MAINNET_PAUSE=yes  node script/mainnet-pause.mjs --send
 *       sends pause() from the owner key, waits for the receipt, then checks paused() == true.
 *
 * The owner key is read from the environment only. It is never printed, stored or passed as an argument.
 * Pause stops every write on ProtectionManager (create, execute, resume, and the price-update path). It does not move
 * funds: withdrawals from ReserveVault stay open, so users can always take their money back.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicClient, createWalletClient, defineChain, encodeFunctionData, getAddress, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

const here = dirname(fileURLToPath(import.meta.url));
const MANIFEST = join(here, '..', 'deployments', 'arc-mainnet.json');
const RPC = process.env.ARC_MAINNET_RPC_URL || 'https://rpc.mainnet.arc.io';
const CHAIN_ID = 5042;
const SEND = process.argv.includes('--send');

const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'));
const manager = getAddress(manifest.contracts.ProtectionManager);

const abi = [
  { type: 'function', name: 'pause', stateMutability: 'nonpayable', inputs: [], outputs: [] },
  { type: 'function', name: 'paused', stateMutability: 'view', inputs: [], outputs: [{ type: 'bool' }] },
  { type: 'function', name: 'owner', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
];
const calldata = encodeFunctionData({ abi, functionName: 'pause' });
const chain = defineChain({ id: CHAIN_ID, name: 'Arc Mainnet', nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const pub = createPublicClient({ chain, transport: http(RPC, { retryCount: 3 }) });

const fail = (msg) => { console.error(`STOP: ${msg}`); process.exit(1); };

if ((await pub.getChainId()) !== CHAIN_ID) fail(`RPC is not Arc Mainnet (${CHAIN_ID})`);
const [isPaused, owner] = await Promise.all([
  pub.readContract({ address: manager, abi, functionName: 'paused' }),
  pub.readContract({ address: manager, abi, functionName: 'owner' }),
]);

console.log(`ProtectionManager  ${manager}`);
console.log(`owner              ${owner}`);
console.log(`paused now         ${isPaused}`);
console.log(`calldata           ${calldata}`);

if (isPaused) {
  console.log('Already paused. Nothing to send.');
  process.exit(0);
}

if (!SEND) {
  console.log('\nDry run. To pause, run exactly:');
  console.log('  OWNER_KEY=0x... CONFIRM_MAINNET_PAUSE=yes node script/mainnet-pause.mjs --send');
  process.exit(0);
}

const key = (process.env.OWNER_KEY || '').trim();
if (!key) fail('OWNER_KEY is not set');
if (process.env.CONFIRM_MAINNET_PAUSE !== 'yes') fail('set CONFIRM_MAINNET_PAUSE=yes to send');
const account = privateKeyToAccount(key.startsWith('0x') ? key : `0x${key}`);
if (account.address.toLowerCase() !== owner.toLowerCase()) fail(`key ${account.address} is not the owner`);

const wal = createWalletClient({ account, chain, transport: http(RPC, { retryCount: 3 }) });
const hash = await wal.sendTransaction({ to: manager, data: calldata, value: 0n });
console.log(`sent               ${hash}`);
const receipt = await pub.waitForTransactionReceipt({ hash, timeout: 180_000 });
if (receipt.status !== 'success') fail(`pause() reverted in ${hash}`);

const after = await pub.readContract({ address: manager, abi, functionName: 'paused' });
console.log(`block              ${receipt.blockNumber}`);
console.log(`paused after       ${after}`);
if (!after) fail('paused() is still false after the transaction');
console.log('OK: ProtectionManager is paused.');
