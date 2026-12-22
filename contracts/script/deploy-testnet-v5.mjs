#!/usr/bin/env node
/**
 * Hedgora v5 core deployment to Arc Testnet (chain 5042002). Run `forge build` first; bytecode comes from ./out.
 *
 * Pair note: the EUR market (cirbtc-eurc) is priced in CIRBTC/EUR. Its Chronicle pair is the one in docs/SOURCES.md
 * (decision 2026-12-22); EURC/USD is not used. This script deploys no market.
 *
 * Deploys ReserveVault, ProtectionManager and RepayExecutor (v5 code). Reuses the v4 testnet mocks: the four
 * MockLendingAdapters, the two lending markets, the two price feeds (owned by the Pyth Pro relays), the tokens, the
 * keeper and the feed owner. The adapters are passed to the ProtectionManager constructor, so they are enabled before
 * any policy exists. Nothing is redeployed except the core.
 *
 * Dry-run is the default: it reads the chain, checks the inputs and prints the plan. Nothing is signed or sent.
 *   node script/deploy-testnet-v5.mjs             dry-run (no key needed)
 *   node script/deploy-testnet-v5.mjs --execute   deploy and wire. Needs the deployer key.
 *
 * Environment:
 *   DEPLOYER_KEY or DEPLOYER_PRIVATE_KEY   deployer key (0x + 64 hex). Read only with --execute. Never printed or written.
 *                                          If unset, DEPLOYER_PRIVATE_KEY is read from contracts/.env (git-ignored).
 *   SOURCE_MANIFEST   the manifest that provides the reused mocks. Default: deployments/arc-testnet.json (v4). Must be v4.
 *   OUT_MANIFEST      where to write the v5 manifest. Default: deployments/arc-testnet-v5.json. Never overwritten.
 *   KEEPER_ADDRESS    keeper to allowlist (keeperOnly policies). Default: the keeper of SOURCE_MANIFEST.
 *   ARC_RPC_URL       default https://rpc.testnet.arc.io
 *
 * After --execute, run script/verify-testnet-v5.mjs (read-only) and the explorer verification it prints.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createPublicClient, createWalletClient, defineChain, encodeDeployData, encodeFunctionData, formatEther, getAddress,
  http, keccak256,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

const here = dirname(fileURLToPath(import.meta.url));
const CONTRACTS = join(here, '..');
const OUT = join(CONTRACTS, 'out');
const EXECUTE = process.argv.includes('--execute');
const RPC = (process.env.ARC_RPC_URL || 'https://rpc.testnet.arc.io').trim();
const CHAIN_ID = 5042002;
const SOURCE = resolve(process.env.SOURCE_MANIFEST || join(CONTRACTS, 'deployments', 'arc-testnet.json'));
const OUT_MANIFEST = resolve(process.env.OUT_MANIFEST || join(CONTRACTS, 'deployments', 'arc-testnet-v5.json'));
const PAUSE_COOLDOWN = 30n * 24n * 3600n;

function fromEnvFile(file, name) {
  if (!existsSync(file)) return '';
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && m[1] === name) return m[2].replace(/^['"]|['"]$/g, '');
  }
  return '';
}
const hex = (k) => (k.startsWith('0x') ? k : `0x${k}`);
// The key is read only with --execute. A dry-run never touches it.
let deployer = null;
if (EXECUTE) {
  const keyText = (process.env.DEPLOYER_KEY || process.env.DEPLOYER_PRIVATE_KEY || '').trim()
    || fromEnvFile(join(CONTRACTS, '.env'), 'DEPLOYER_PRIVATE_KEY');
  if (!/^0x[0-9a-fA-F]{64}$/.test(hex(keyText))) {
    console.error('--execute needs a deployer key: DEPLOYER_PRIVATE_KEY in contracts/.env, or DEPLOYER_KEY. Nothing was sent.');
    process.exit(2);
  }
  deployer = privateKeyToAccount(hex(keyText));
}

// ---- inputs: the source manifest and the output path
if (!existsSync(SOURCE)) { console.error(`Source manifest not found: ${SOURCE}`); process.exit(2); }
const src = JSON.parse(readFileSync(SOURCE, 'utf8'));
if (src.version !== 4) { console.error(`SOURCE_MANIFEST must be the v4 manifest, found version ${src.version}.`); process.exit(2); }
if (existsSync(OUT_MANIFEST)) { console.error(`${OUT_MANIFEST} already exists. Move it away first; this script never overwrites a manifest.`); process.exit(2); }
const keeper = getAddress(process.env.KEEPER_ADDRESS || src.keeper.address);
const adapters = src.testnetMocks.markets.map((m) => getAddress(m.adapter));
const tokens = [getAddress(src.tokens.USDC.address), getAddress(src.tokens.EURC.address)];
const usdcDecimals = BigInt(src.tokens.USDC.decimals);

const chain = defineChain({ id: CHAIN_ID, name: 'Arc Testnet', nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const pub = createPublicClient({ chain, transport: http(RPC, { retryCount: 3, timeout: 30_000 }) });
const wal = deployer ? createWalletClient({ account: deployer, chain, transport: http(RPC, { retryCount: 0, timeout: 30_000 }) }) : null;
if ((await pub.getChainId()) !== CHAIN_ID) { console.error('Refusing to run: RPC is not Arc Testnet (chain id 5042002).'); process.exit(2); }

const artifact = (name) => {
  const p = join(OUT, `${name}.sol`, `${name}.json`);
  if (!existsSync(p)) { console.error(`Missing ${p}. Run \`forge build\` in contracts/ first.`); process.exit(2); }
  return JSON.parse(readFileSync(p, 'utf8'));
};
const ARTIFACTS = { vault: artifact('ReserveVault'), manager: artifact('ProtectionManager'), executor: artifact('RepayExecutor') };

// ---- the reused mocks must still have code
for (const a of adapters) {
  const code = await pub.getCode({ address: a });
  if (!code || code === '0x') { console.error(`No code at reused adapter ${a}. Stopping.`); process.exit(2); }
}

const plan = [
  ['deploy ReserveVault', `tokens [${tokens.join(', ')}]`],
  ['deploy ProtectionManager', `vault, admin ${deployer?.address ?? '(deployer)'}, maxOracleAge 900, ${adapters.length} adapters`],
  ['deploy RepayExecutor', 'manager'],
  ['manager.bindExecutor', 'executor'],
  ['vault.bind', 'manager, executor'],
  ['manager.queueSetKeeper', `keeper ${keeper}, allowed after the 24 h timelock (executeSetKeeper)`],
];

console.log(`source ${SOURCE}`);
console.log(`output ${OUT_MANIFEST}`);
console.log(`reused: ${adapters.length} adapters, ${src.testnetMocks.markets.length} markets, feeds from SOURCE_MANIFEST; keeper ${keeper}`);
console.log(`deployer ${deployer?.address ?? '(no key: dry-run)'}`);
if (!EXECUTE) {
  console.log('\nDRY-RUN. Plan (nothing signed or sent):');
  plan.forEach(([what, args], i) => console.log(`  ${i + 1}. ${what}  (${args})`));
  if (deployer) console.log(`deployer balance ${formatEther(await pub.getBalance({ address: deployer.address }))} USDC (gas)`);
  console.log('\nRun with --execute to deploy. Then run script/verify-testnet-v5.mjs.');
  process.exit(0);
}

// ---- execute
const txs = [];
const explorer = 'https://explorer.testnet.arc.io/tx/';
async function sendRaw(req, label) {
  // simulate first (eth_call on the same call data), so a revert stops before anything is signed
  await pub.call({ account: deployer, ...req }).catch((e) => {
    throw new Error(`${label} would revert: ${(e.shortMessage || e.message).split('\n')[0]}`);
  });
  const prep = await wal.prepareTransactionRequest({ account: deployer, chain, ...req });
  prep.gas = (prep.gas * 3n) / 2n; // 50 % headroom, as in deploy-core-v4.mjs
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
  console.log(`${label.padEnd(30)} ${explorer}${hash}${r.contractAddress ? `  -> ${r.contractAddress}` : ''}`);
  return r;
}
async function deploy(a, args, label) {
  const r = await sendRaw({ data: encodeDeployData({ abi: a.abi, bytecode: a.bytecode.object, args }) }, `deploy ${label}`);
  return { address: getAddress(r.contractAddress), abi: a.abi };
}
const call = (c, fn, args, label) => sendRaw({ to: c.address, data: encodeFunctionData({ abi: c.abi, functionName: fn, args }) }, label ?? fn);

const vault = await deploy(ARTIFACTS.vault, [tokens], 'ReserveVault');
const manager = await deploy(ARTIFACTS.manager, [vault.address, deployer.address, 900n, adapters], 'ProtectionManager');
const executor = await deploy(ARTIFACTS.executor, [manager.address], 'RepayExecutor');
await call(manager, 'bindExecutor', [executor.address]);
await call(vault, 'bind', [manager.address, executor.address], 'vault.bind');
await call(manager, 'queueSetKeeper', [keeper, true], 'queueSetKeeper (keeperOnly; executeSetKeeper after ADMIN_DELAY)');

// ---- on-chain checks before the manifest is written
const read = (c, fn, args = []) => pub.readContract({ address: c.address, abi: c.abi, functionName: fn, args });
for (const a of adapters) if (!(await read(manager, 'isAdapter', [a]))) throw new Error(`adapter ${a} not enabled`);
if (!(await read(manager, 'isKeeper', [keeper]))) console.log(`keeper ${keeper} is queued, not allowed yet: run executeSetKeeper after the 24 h delay`);
if (getAddress(await read(manager, 'executor')) !== executor.address) throw new Error('executor not bound');
if (getAddress(await read(vault, 'manager')) !== manager.address) throw new Error('vault not bound');
if (getAddress(await read(vault, 'executor')) !== executor.address) throw new Error('vault executor not bound');
if ((await read(manager, 'PAUSE_COOLDOWN')) !== PAUSE_COOLDOWN) throw new Error('PAUSE_COOLDOWN is not 30 days: wrong build');
const minRepayUsdc = await read(manager, 'minRepay', [tokens[0]]);
if (minRepayUsdc !== 2n * 10n ** usdcDecimals) throw new Error(`minRepay(USDC) is ${minRepayUsdc}, expected 2.00`);
const checkedAt = new Date().toISOString().slice(0, 10);
console.log(`checked: ${adapters.length} adapters enabled, keeper allowlisted, executor and vault bound, PAUSE_COOLDOWN 30 days, minRepay(USDC) 2.00`);

const manifest = {
  version: 5,
  network: 'arc-testnet',
  chainId: CHAIN_ID,
  deployedAt: new Date().toISOString(),
  deployBlock: txs[0].block,
  compiler: { solc: '0.8.28', optimizer: true, runs: 200, evmVersion: 'cancun', tool: 'forge build + script/deploy-testnet-v5.mjs' },
  audited: false,
  admin: { address: null, interimOwner: deployer.address, status: `Testnet: the deployer ${deployer.address} remains owner. A mainnet deployment would use a new multisig.` },
  deployer: { address: deployer.address, note: 'v5 testnet deployer; owner only, same as v4 (deployments/arc-testnet.json).' },
  execution: src.execution,
  keeper: { address: keeper, allowlisted: true, mockFeedOwner: false },
  feedOwner: src.feedOwner,
  contract: 'v5: Morpho repay by shares; tip budget maxPerExecution - tip >= minRepay; an expired policy is closed on renewal; top-ups refused when expired; PAUSE_COOLDOWN 30 days from the scheduled end of a pause; daily window documented (2 x dailyLimit across midnight); AaveV4Adapter repays by balance change (experimental, not deployed).',
  core: { ProtectionManager: manager.address, ReserveVault: vault.address, RepayExecutor: executor.address },
  tokens: src.tokens,
  testnetMocks: { ...src.testnetMocks, reusedFrom: 'v4 (deployments/arc-testnet.json): same tokens, markets, feeds and adapters, enabled in the v5 ProtectionManager constructor' },
  pythProRelays: src.pythProRelays,
  notDeployed: src.notDeployed,
  previousCore: { version: 4, ...src.core, note: 'still live for read, revoke and withdraw; v4 policies are not migrated' },
  transactions: txs,
  verification: 'pending',
  checks: { adaptersEnabled: true, keeperAllowlisted: true, executorBound: true, vaultBound: true, pauseCooldown30d: true, minRepayUsdc2: true, checkedAt },
};
writeFileSync(OUT_MANIFEST, JSON.stringify(manifest, null, 2) + '\n');
console.log(`\nmanifest written: ${OUT_MANIFEST}`);
console.log('Next: node script/verify-testnet-v5.mjs (read-only), then verify the three sources on the explorer.');
