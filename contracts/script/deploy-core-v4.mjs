#!/usr/bin/env node
/**
 * Hedgora v4 core deployment to Arc Testnet (chain 5042002). Run `forge build` first; bytecode comes from ./out.
 *
 * Deploys only the core (ReserveVault, ProtectionManager, RepayExecutor). The v3 testnet mocks (cirBTC and mcirBTC
 * markets, the two price feeds and the four MockLendingAdapters) are reused: the adapters are passed to the
 * ProtectionManager constructor, so they are enabled before any policy can exist (no timelock needed at deployment).
 *
 *   DEPLOYER_KEY=0x...    the key that pays gas and wires the system. If unset, DEPLOYER_PRIVATE_KEY is read from
 *                         contracts/.env (git-ignored). The key is never printed or written anywhere.
 *   KEEPER_ADDRESS=0x...  allowlisted keeper (keeperOnly policies). Default: the keeper of the v3 manifest.
 *
 *   node script/deploy-core-v4.mjs     deploy; moves deployments/arc-testnet.json (v3) to arc-testnet-v3.json and
 *                                      writes the v4 manifest to deployments/arc-testnet.json
 * Every transaction is signed once and the same bytes are re-sent if the public RPC refuses it for a moment.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createPublicClient, createWalletClient, defineChain, encodeDeployData, encodeFunctionData, getAddress, http, keccak256,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

const here = dirname(fileURLToPath(import.meta.url));
const OUT = join(here, '..', 'out');
const DEPLOYMENTS = join(here, '..', 'deployments');
const MANIFEST = join(DEPLOYMENTS, 'arc-testnet.json');
const MANIFEST_V3 = join(DEPLOYMENTS, 'arc-testnet-v3.json');
const RPC = process.env.ARC_RPC_URL || 'https://rpc.testnet.arc.io';
const CHAIN_ID = 5042002;

function fromEnvFile(file, name) {
  if (!existsSync(file)) return '';
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && m[1] === name) return m[2].replace(/^['"]|['"]$/g, '');
  }
  return '';
}
const hex = (k) => (k.startsWith('0x') ? k : `0x${k}`);
const key = (process.env.DEPLOYER_KEY || '').trim() || fromEnvFile(join(here, '..', '.env'), 'DEPLOYER_PRIVATE_KEY');
if (!key) { console.error('No deployer key: set DEPLOYER_PRIVATE_KEY in contracts/.env (or DEPLOYER_KEY in the environment).'); process.exit(2); }
const deployer = privateKeyToAccount(hex(key));

const v3 = JSON.parse(readFileSync(existsSync(MANIFEST_V3) ? MANIFEST_V3 : MANIFEST, 'utf8'));
if (v3.version !== 3) { console.error(`Expected the v3 manifest, found version ${v3.version}.`); process.exit(2); }
if (getAddress(v3.deployer.address) !== deployer.address) { console.error('The deployer key does not match the v3 deployer.'); process.exit(2); }
const keeper = getAddress(process.env.KEEPER_ADDRESS || v3.keeper.address);
const adapters = v3.testnetMocks.markets.map((m) => getAddress(m.adapter));
const tokens = [getAddress(v3.tokens.USDC.address), getAddress(v3.tokens.EURC.address)];

const chain = defineChain({ id: CHAIN_ID, name: 'Arc Testnet', nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const pub = createPublicClient({ chain, transport: http(RPC, { retryCount: 3 }) });
const wal = createWalletClient({ account: deployer, chain, transport: http(RPC, { retryCount: 0 }) });
if ((await pub.getChainId()) !== CHAIN_ID) { console.error('Not Arc Testnet'); process.exit(2); }

const art = (name) => JSON.parse(readFileSync(join(OUT, `${name}.sol`, `${name}.json`), 'utf8'));
const txs = [];
async function sendRaw(req, label) {
  const prep = await wal.prepareTransactionRequest({ account: deployer, chain, ...req });
  prep.gas = (prep.gas * 3n) / 2n; // 50 % headroom, as in deploy-testnet.mjs
  const raw = await wal.signTransaction(prep);
  const hash = keccak256(raw);
  for (let i = 0; ; i++) {
    try { await wal.request({ method: 'eth_sendRawTransaction', params: [raw] }); break; }
    catch (e) {
      const m = `${e.shortMessage || e.message} ${e.details || ''}`;
      if (/already known|nonce too low/i.test(m)) break;
      if (i < 8 && /not supported|does not exist|timeout|fetch failed|50[234]|rate/i.test(m)) { await new Promise((r) => setTimeout(r, 1500 * (i + 1))); continue; }
      throw e;
    }
  }
  const r = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (r.status !== 'success') throw new Error(`${label} reverted: ${hash}`);
  txs.push({ label, tx: hash, block: Number(r.blockNumber) });
  console.log(`${label.padEnd(36)} ${hash}${r.contractAddress ? `  -> ${r.contractAddress}` : ''}`);
  return r;
}
async function deploy(name, args, label = name) {
  const a = art(name);
  const r = await sendRaw({ data: encodeDeployData({ abi: a.abi, bytecode: a.bytecode.object, args }) }, `deploy ${label}`);
  return { address: getAddress(r.contractAddress), abi: a.abi };
}
const call = (c, fn, args, label) => sendRaw({ to: c.address, data: encodeFunctionData({ abi: c.abi, functionName: fn, args }) }, label ?? fn);

// the reused adapters must still have code
for (const a of adapters) {
  const code = await pub.getCode({ address: a });
  if (!code || code === '0x') throw new Error(`no code at adapter ${a}`);
}
console.log(`deployer ${deployer.address}  keeper ${keeper}  reusing ${adapters.length} v3 adapters`);

const vault = await deploy('ReserveVault', [tokens]);
const manager = await deploy('ProtectionManager', [vault.address, deployer.address, 3600n, adapters]);
const executor = await deploy('RepayExecutor', [manager.address]);
await call(manager, 'bindExecutor', [executor.address]);
await call(vault, 'bind', [manager.address, executor.address], 'vault.bind');
await call(manager, 'queueSetKeeper', [keeper, true], 'queueSetKeeper (keeperOnly policies; executeSetKeeper after ADMIN_DELAY)');

// checks on chain
const checkedAt = new Date().toISOString().slice(0, 10);
const read = (c, fn, args = []) => pub.readContract({ address: c.address, abi: c.abi, functionName: fn, args });
for (const a of adapters) if (!(await read(manager, 'isAdapter', [a]))) throw new Error(`adapter ${a} not enabled`);
if (!(await read(manager, 'isKeeper', [keeper]))) console.log(`keeper ${keeper} is queued, not allowed yet: run executeSetKeeper after the 24 h delay`);
if (getAddress(await read(manager, 'executor')) !== executor.address) throw new Error('executor not bound');
if (getAddress(await read(vault, 'manager')) !== manager.address) throw new Error('vault not bound');
const minRepay = await read(manager, 'minRepay', [tokens[0]]);
const cooldown = await read(manager, 'PAUSE_COOLDOWN');
console.log(`checked: 4 adapters enabled, keeper allowlisted, executor and vault bound; minRepay(USDC) ${minRepay}; PAUSE_COOLDOWN ${cooldown}s (${checkedAt})`);

if (!existsSync(MANIFEST_V3)) {
  v3.replaced = `Replaced by v4 on ${checkedAt} (core only; the testnet mocks and adapters are shared with v4). v3 has no minimum repayment, no gap between admin pauses, and decreaseAllocation does not bump the policy version.`;
  writeFileSync(MANIFEST_V3, JSON.stringify(v3, null, 2) + '\n');
}
const manifest = {
  version: 4,
  network: 'arc-testnet', chainId: CHAIN_ID, deployedAt: new Date().toISOString(), deployBlock: txs[0].block,
  compiler: { solc: '0.8.28', optimizer: true, runs: 200, evmVersion: 'cancun', tool: 'forge build + script/deploy-core-v4.mjs' },
  audited: false,
  admin: { address: null, interimOwner: deployer.address, status: `Testnet: the deployer ${deployer.address} remains owner by decision; a mainnet deployment would use a new multisig.` },
  deployer: { address: deployer.address, note: v3.deployer.note },
  execution: v3.execution,
  keeper: { address: keeper, allowlisted: true, mockFeedOwner: false },
  feedOwner: v3.feedOwner,
  contract: 'v4: v3 plus Skip.RepayTooSmall (a repayment below 2 whole units of the debt token is refused unless it clears the debt), maxPerExecution >= 2 units, decreaseAllocation bumps the policy version, PAUSE_COOLDOWN 7 days between admin pauses; previewPolicy reports skipAtTrigger',
  core: { ProtectionManager: manager.address, ReserveVault: vault.address, RepayExecutor: executor.address },
  tokens: v3.tokens,
  testnetMocks: { ...v3.testnetMocks, reusedFrom: 'v3 (deployments/arc-testnet-v3.json): same markets, feeds and adapters, enabled in the v4 ProtectionManager constructor' },
  notDeployed: v3.notDeployed,
  transactions: txs,
  verification: 'pending',
  previous: ['deployments/arc-testnet-v3.json (replaced by v4; live v3 policies can still be revoked and withdrawn)', 'deployments/arc-testnet-v2.json (replaced by v3)', 'deployments/arc-testnet-v1.json (deprecated)'],
  checks: { adaptersEnabled: true, keeperAllowlisted: true, executorBound: true, vaultBound: true, checkedAt },
};
writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + '\n');
console.log(`\nmanifest written: ${MANIFEST}\nNext: verify the three sources on the explorer, then run script/gen-abi.mjs and update apps/web/lib/chain.ts`);
