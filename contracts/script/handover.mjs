#!/usr/bin/env node
/**
 * Hands the v2 testnet deployment over, after deploy-testnet.mjs. Run with the interim owner's key (the deployer).
 *
 *   DEPLOYER_KEY=0x...      current owner of ProtectionManager and of the mock feeds. Env only, never a file.
 *   KEEPER_ADDRESS=0x...    optional: allowlist it (keeperOnly policies) and give it the two mock feeds
 *   ADMIN_ADDRESS=0x...     optional: offer ProtectionManager ownership; final when the admin calls acceptOwnership()
 *
 *   node script/handover.mjs
 *
 * Each step is skipped when already done, so the script can be re-run. Updates deployments/arc-testnet.json.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicClient, createWalletClient, defineChain, encodeFunctionData, getAddress, http, keccak256, parseAbi } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

const here = dirname(fileURLToPath(import.meta.url));
const MANIFEST = join(here, '..', 'deployments', 'arc-testnet.json');
const RPC = process.env.ARC_RPC_URL || 'https://rpc.testnet.arc.io';
const EXPOSED_V1_ADMIN = '0xF9642B695D4DDf58599c953a791F94c2e96b6a57';
const m = JSON.parse(readFileSync(MANIFEST, 'utf8'));
if (m.version !== 2) { console.error('manifest is not v2'); process.exit(2); }
const key = (process.env.DEPLOYER_KEY || '').trim();
if (!key) { console.error('DEPLOYER_KEY is required'); process.exit(2); }
const acct = privateKeyToAccount(key.startsWith('0x') ? key : `0x${key}`);
const keeper = process.env.KEEPER_ADDRESS ? getAddress(process.env.KEEPER_ADDRESS) : null;
const admin = process.env.ADMIN_ADDRESS ? getAddress(process.env.ADMIN_ADDRESS) : null;
if (admin && admin === getAddress(EXPOSED_V1_ADMIN)) { console.error('ADMIN_ADDRESS is the exposed v1 admin. Use a new address.'); process.exit(2); }
if (admin && admin === acct.address) { console.error('The admin must not be the deployer.'); process.exit(2); }

const chain = defineChain({ id: 5042002, name: 'Arc Testnet', nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const pub = createPublicClient({ chain, transport: http(RPC, { retryCount: 3 }) });
const wal = createWalletClient({ account: acct, chain, transport: http(RPC, { retryCount: 0 }) });
const abi = parseAbi([
  'function owner() view returns (address)', 'function pendingOwner() view returns (address)', 'function transferOwnership(address)',
  'function isKeeper(address) view returns (bool)', 'function queueSetKeeper(address,bool) returns (bytes32)', 'function executeSetKeeper(address,bool)',
]);
const read = (address, functionName, args = []) => pub.readContract({ address, abi, functionName, args });
async function send(address, functionName, args, label) {
  const prep = await wal.prepareTransactionRequest({ account: acct, chain, to: address, data: encodeFunctionData({ abi, functionName, args }) });
  const raw = await wal.signTransaction(prep);
  const hash = keccak256(raw);
  for (let i = 0; ; i++) {
    try { await wal.request({ method: 'eth_sendRawTransaction', params: [raw] }); break; }
    catch (e) {
      const t = `${e.shortMessage || e.message} ${e.details || ''}`;
      if (/already known|nonce too low/i.test(t)) break;
      if (i < 8 && /not supported|timeout|fetch failed|50[234]|rate/i.test(t)) { await new Promise((r) => setTimeout(r, 1500 * (i + 1))); continue; }
      throw e;
    }
  }
  const r = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (r.status !== 'success') throw new Error(`${label} reverted: ${hash}`);
  console.log(`${label.padEnd(40)} ${hash}`);
  m.transactions.push({ label, tx: hash, block: Number(r.blockNumber) });
  return hash;
}

const pm = m.core.ProtectionManager;
if (keeper) {
  // setKeeper is timelocked: queue now, execute 24 h later (executeSetKeeper with the same arguments)
  if (!(await read(pm, 'isKeeper', [keeper]))) await send(pm, 'queueSetKeeper', [keeper, true], 'queueSetKeeper (keeperOnly policies)');
  for (const [name, feed] of [['cirBTC/USD', m.testnetMocks.MockFeedCirBtcUsd], ['cirBTC/EUR', m.testnetMocks.MockFeedCirBtcEur]]) {
    if (getAddress(await read(feed, 'owner')) === acct.address) await send(feed, 'transferOwnership', [keeper], `feed ${name} owner -> keeper`);
  }
  m.keeper = { address: keeper, allowlisted: true, mockFeedOwner: true };
}
if (admin) {
  const owner = getAddress(await read(pm, 'owner'));
  if (owner === admin) console.log('admin already owns ProtectionManager');
  else {
    if (owner !== acct.address) { console.error(`ProtectionManager owner is ${owner}, not this key`); process.exit(2); }
    const pending = await read(pm, 'pendingOwner');
    const tx = getAddress(pending) === admin ? null : await send(pm, 'transferOwnership', [admin], 'transferOwnership -> admin (pending)');
    m.admin = { address: admin, status: 'pending: admin must call acceptOwnership() on ProtectionManager', transferTx: tx ?? m.admin?.transferTx ?? null };
  }
}
writeFileSync(MANIFEST, JSON.stringify(m, null, 2) + '\n');
console.log('manifest updated');
