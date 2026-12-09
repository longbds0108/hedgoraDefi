#!/usr/bin/env node
/**
 * Arc Testnet only. Sends USDC or EURC from one of the test wallets in keeper/.env to an address.
 *   node script/fund-from-env.mjs <FROM_KEY_NAME> <to> <USDC|EURC|cirBTC> <amount>
 * The key is read from keeper/.env (git-ignored) and never printed.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicClient, createWalletClient, defineChain, getAddress, http, parseUnits } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

const here = dirname(fileURLToPath(import.meta.url));
const [name, to, sym, amount] = process.argv.slice(2);
const TOKENS = {
  USDC: ['0x3600000000000000000000000000000000000000', 6],
  EURC: ['0x89B50855Aa3bE2F677cD6303Cec089B5F319D72a', 6],
  cirBTC: ['0xf0C4a4CE82A5746AbAAd9425360Ab04fbBA432BF', 8],
};
if (!name || !to || !TOKENS[sym] || !amount) { console.error('usage: fund-from-env.mjs <KEY_NAME> <to> <USDC|EURC|cirBTC> <amount>'); process.exit(2); }
let key = '';
for (const line of readFileSync(join(here, '..', '..', 'keeper', '.env'), 'utf8').split('\n')) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
  if (m && m[1] === name) key = m[2];
}
if (!key) { console.error(`${name} is not in keeper/.env`); process.exit(2); }
const RPC = process.env.ARC_RPC_URL || 'https://rpc.testnet.arc.io';
const chain = defineChain({ id: 5042002, name: 'Arc Testnet', nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const account = privateKeyToAccount(key.startsWith('0x') ? key : `0x${key}`);
const pub = createPublicClient({ chain, transport: http(RPC) });
if ((await pub.getChainId()) !== 5042002) { console.error('Not Arc Testnet'); process.exit(2); }
const wal = createWalletClient({ account, chain, transport: http(RPC) });
const [token, dec] = TOKENS[sym];
const abi = [{ type: 'function', name: 'transfer', stateMutability: 'nonpayable', inputs: [{ type: 'address' }, { type: 'uint256' }], outputs: [{ type: 'bool' }] }];
const { request } = await pub.simulateContract({ account, address: token, abi, functionName: 'transfer', args: [getAddress(to), parseUnits(amount, dec)] });
const hash = await wal.writeContract(request);
const r = await pub.waitForTransactionReceipt({ hash });
console.log(`${amount} ${sym} ${account.address} -> ${getAddress(to)}  ${r.status}  ${hash}`);
