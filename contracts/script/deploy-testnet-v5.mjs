#!/usr/bin/env node
/**
 * Hedgora v5 core deployment to Arc Testnet (chain 5042002). Run `forge build` first; bytecode comes from ./out.
 *
 * Pair note: the EUR market (cirbtc-eurc) is priced in CIRBTC/EUR. Its Chronicle pair is the one in docs/SOURCES.md
 * (decision 2026-12-22); EURC/USD is not used. This script deploys no market.
 *
 * Deploys ReserveVault, ProtectionManager and RepayExecutor (v5 code), and two ChroniclePriceAdapters (CIRBTC/USD and
 * CIRBTC/EUR, reporting 8 decimals like the Pyth Pro mock feeds; Chronicle answers in 18). Reuses the v4 testnet mocks:
 * the four MockLendingAdapters, the two lending markets, the two price feeds (owned by the Pyth Pro relays), the tokens,
 * the keeper and the feed owner. The adapters are passed to the ProtectionManager constructor, so they are enabled before
 * any policy exists. Nothing is redeployed except the core and the two Chronicle adapters.
 *
 * Two-source check, per market adapter: primary = the market's Pyth Pro feed (the feed the market prices with);
 * reference = the Chronicle adapter of the same pair. Queued with queuePriceSources, executable 24 h later
 * (executePriceSources). The keeper is queued the same way (executeSetKeeper, 24 h). Each Chronicle adapter is whitelisted
 * on the feed it reads with SelfKisser selfKiss(feed, adapter), in this run.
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
 * After --execute, run script/verify-testnet-v5.mjs (read-only) and the explorer verification it prints. The timelocks
 * (keeper, price sources) are executable 24 h after their queue transactions; the manifest records when.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createPublicClient, createWalletClient, defineChain, encodeDeployData, encodeFunctionData, formatEther, getAddress,
  http, keccak256, parseAbi,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { CHRONICLE_FEEDS, SELF_KISSER, SELF_KISSER_ABI } from './lib/chronicle.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const CONTRACTS = join(here, '..');
const OUT = join(CONTRACTS, 'out');
const EXECUTE = process.argv.includes('--execute');
const RPC = (process.env.ARC_RPC_URL || 'https://rpc.testnet.arc.io').trim();
const CHAIN_ID = 5042002;
const SOURCE = resolve(process.env.SOURCE_MANIFEST || join(CONTRACTS, 'deployments', 'arc-testnet.json'));
const OUT_MANIFEST = resolve(process.env.OUT_MANIFEST || join(CONTRACTS, 'deployments', 'arc-testnet-v5.json'));
const PAUSE_COOLDOWN = 30n * 24n * 3600n;
const ADMIN_DELAY_SEC = 24 * 3600;
const MAX_ORACLE_AGE = 900n; // seconds: the v5 limit (v4 is 3600)
const ADAPTER_DECIMALS = 8; // the decimals of the Pyth Pro mock feeds; Chronicle answers in 18, so the adapter divides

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

// The two Pyth Pro mock feeds, and the Chronicle feed that pairs with each (the reference of the two-source check).
const PYTH_USD = getAddress(src.testnetMocks.MockFeedCirBtcUsd);
const PYTH_EUR = getAddress(src.testnetMocks.MockFeedCirBtcEur);
const chronicleFor = (name) => {
  const f = CHRONICLE_FEEDS.find((x) => x.name === name);
  if (!f) throw new Error(`Chronicle feed ${name} is not in CHRONICLE_FEEDS`);
  return f;
};
const CHRON_USD = chronicleFor('CIRBTC/USD');
const CHRON_EUR = chronicleFor('CIRBTC/EUR');
const pairOf = (feed) => {
  if (feed === PYTH_USD) return { primary: PYTH_USD, chron: CHRON_USD, label: 'CIRBTC/USD' };
  if (feed === PYTH_EUR) return { primary: PYTH_EUR, chron: CHRON_EUR, label: 'CIRBTC/EUR' };
  throw new Error(`market feed ${feed} is neither the USD nor the EUR mock feed`);
};
const sourcePlan = src.testnetMocks.markets.map((m) => {
  const pair = pairOf(getAddress(m.feed));
  return { key: m.key, adapter: getAddress(m.adapter), primary: pair.primary, pair: pair.label, chron: pair.chron };
});
const chronPairs = [CHRON_USD, CHRON_EUR];

const chain = defineChain({ id: CHAIN_ID, name: 'Arc Testnet', nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const pub = createPublicClient({ chain, transport: http(RPC, { retryCount: 3, timeout: 30_000 }) });
const wal = deployer ? createWalletClient({ account: deployer, chain, transport: http(RPC, { retryCount: 0, timeout: 30_000 }) }) : null;
if ((await pub.getChainId()) !== CHAIN_ID) { console.error('Refusing to run: RPC is not Arc Testnet (chain id 5042002).'); process.exit(2); }

const artifact = (name) => {
  const p = join(OUT, `${name}.sol`, `${name}.json`);
  if (!existsSync(p)) { console.error(`Missing ${p}. Run \`forge build\` in contracts/ first.`); process.exit(2); }
  return JSON.parse(readFileSync(p, 'utf8'));
};
const ARTIFACTS = {
  vault: artifact('ReserveVault'),
  manager: artifact('ProtectionManager'),
  picker: artifact('PriceSourcePicker'),
  executor: artifact('RepayExecutor'),
  chronicle: artifact('ChroniclePriceAdapter'),
};

// ---- the reused mocks and the Chronicle feeds must have code; each Chronicle feed must have at least 8 decimals
for (const a of adapters) {
  const code = await pub.getCode({ address: a });
  if (!code || code === '0x') { console.error(`No code at reused adapter ${a}. Stopping.`); process.exit(2); }
}
const FEED_DECIMALS_ABI = parseAbi(['function decimals() view returns (uint8)']);
for (const f of chronPairs) {
  const code = await pub.getCode({ address: f.address });
  if (!code || code === '0x') { console.error(`No code at Chronicle feed ${f.id} ${f.address}. Stopping.`); process.exit(2); }
  const d = await pub.readContract({ address: f.address, abi: FEED_DECIMALS_ABI, functionName: 'decimals' });
  if (d < ADAPTER_DECIMALS) { console.error(`${f.id} has ${d} decimals, below ${ADAPTER_DECIMALS}. Stopping.`); process.exit(2); }
}
const selfKisserCode = await pub.getCode({ address: SELF_KISSER });
if (!selfKisserCode || selfKisserCode === '0x') { console.error(`No code at SelfKisser ${SELF_KISSER}. Stopping.`); process.exit(2); }

// ---- Chronicle adapters: reused when the adapter of the superseded v5 manifest is the same build (its runtime code matches
// the artifact with the immutables masked) and reads the right feed. A reused adapter is not redeployed; it is selfKiss'd
// only if it is not tolled yet. Otherwise it is deployed and whitelisted as before.
const PREV_PATH = resolve(process.env.REUSE_CHRONICLE_FROM || join(CONTRACTS, 'deployments', 'arc-testnet-v5-deprecated.json'));
const prev = existsSync(PREV_PATH) ? JSON.parse(readFileSync(PREV_PATH, 'utf8')) : null;
const ADAPTER_VIEW_ABI = parseAbi([
  'function source() view returns (address)',
  'function decimals() view returns (uint8)',
  'function description() view returns (string)',
]);
async function adapterMatches(address, feed, name) {
  const code = await pub.getCode({ address });
  if (!code || code === '0x') return false;
  const art = ARTIFACTS.chronicle.deployedBytecode;
  const want = art.object.slice(2).toLowerCase();
  const got = code.slice(2).toLowerCase();
  if (got.length !== want.length) return false;
  const masked = new Set();
  for (const refs of Object.values(art.immutableReferences ?? {})) {
    for (const r of refs) for (let i = r.start; i < r.start + r.length; i++) masked.add(i);
  }
  for (let i = 0; i < want.length / 2; i++) {
    if (masked.has(i)) continue;
    if (got.slice(2 * i, 2 * i + 2) !== want.slice(2 * i, 2 * i + 2)) return false;
  }
  const [s, d, desc] = await Promise.all(['source', 'decimals', 'description'].map((functionName) => pub.readContract({ address, abi: ADAPTER_VIEW_ABI, functionName })));
  const f = name === 'USD' ? CHRON_USD : CHRON_EUR;
  return getAddress(s) === getAddress(f.address) && d === ADAPTER_DECIMALS && desc === `${f.name} (Chronicle)`;
}
const reuse = { USD: null, EUR: null };
const prevAdapters = prev?.chronicle?.adapters ?? {};
for (const name of ['USD', 'EUR']) {
  if (prevAdapters[name] && await adapterMatches(getAddress(prevAdapters[name]), name === 'USD' ? CHRON_USD : CHRON_EUR, name)) {
    reuse[name] = getAddress(prevAdapters[name]);
  }
}
const chronPlan = ['USD', 'EUR'].flatMap((name) => {
  const f = name === 'USD' ? CHRON_USD : CHRON_EUR;
  return reuse[name]
    ? [['reuse ChroniclePriceAdapter', `${name} ${reuse[name]}: same build, reads ${f.name}; selfKiss only if not tolled`]]
    : [['deploy ChroniclePriceAdapter', `${f.name} feed ${f.address}, ${ADAPTER_DECIMALS} decimals`],
      ['SelfKisser.selfKiss', `feed ${f.name}, who = the new ${name} adapter`]];
});

const plan = [
  ['deploy ReserveVault', `tokens [${tokens.join(', ')}]`],
  ['deploy PriceSourcePicker', 'library, linked into ProtectionManager before its deploy'],
  ['deploy ProtectionManager', `vault, admin ${deployer?.address ?? '(deployer)'}, maxOracleAge ${MAX_ORACLE_AGE}, ${adapters.length} adapters`],
  ['deploy RepayExecutor', 'manager'],
  ['manager.bindExecutor', 'executor'],
  ['vault.bind', 'manager, executor'],
  ['manager.queueSetKeeper', `keeper ${keeper}, allowed after the 24 h timelock (executeSetKeeper)`],
  ...chronPlan,
  ...sourcePlan.map((s) => ['manager.queuePriceSources', `${s.key}: primary ${s.primary} (Pyth Pro ${s.pair}), reference the Chronicle adapter, executable after 24 h`]),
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
// Foundry leaves a placeholder where a linked library's address goes; linkReferences gives its byte range in the bytecode.
function linkLibrary(a, libName, libAddress) {
  let hex = a.bytecode.object.replace(/^0x/, '');
  let found = 0;
  for (const libs of Object.values(a.bytecode.linkReferences ?? {})) {
    for (const ref of libs[libName] ?? []) {
      hex = hex.slice(0, ref.start * 2) + libAddress.slice(2).toLowerCase() + hex.slice((ref.start + ref.length) * 2);
      found++;
    }
  }
  if (found === 0) throw new Error(`no link reference to ${libName} in ${a.abi ? 'the artifact' : 'bytecode'}`);
  if (hex.includes('__$')) throw new Error(`unlinked library placeholder left after linking ${libName}`);
  return { ...a, bytecode: { object: `0x${hex}` } };
}
const call = (c, fn, args, label) => sendRaw({ to: c.address, data: encodeFunctionData({ abi: c.abi, functionName: fn, args }) }, label ?? fn);

const vault = await deploy(ARTIFACTS.vault, [tokens], 'ReserveVault');
const picker = await deploy(ARTIFACTS.picker, [], 'PriceSourcePicker');
const manager = await deploy(linkLibrary(ARTIFACTS.manager, 'PriceSourcePicker', picker.address), [vault.address, deployer.address, MAX_ORACLE_AGE, adapters], 'ProtectionManager');
const executor = await deploy(ARTIFACTS.executor, [manager.address], 'RepayExecutor');
await call(manager, 'bindExecutor', [executor.address]);
await call(vault, 'bind', [manager.address, executor.address], 'vault.bind');
const keeperQueue = await call(manager, 'queueSetKeeper', [keeper, true], 'queueSetKeeper (keeperOnly; executeSetKeeper after ADMIN_DELAY)');
const keeperQueuedAt = Number((await pub.getBlock({ blockNumber: keeperQueue.blockNumber })).timestamp);

// The two Chronicle adapters: 18-decimal Chronicle answers, reported at 8 decimals like the Pyth Pro feeds.
const chronAdapter = {};
for (const f of chronPairs) {
  const name = f === CHRON_USD ? 'USD' : 'EUR';
  if (reuse[name]) {
    chronAdapter[name] = { address: reuse[name], abi: ARTIFACTS.chronicle.abi };
    console.log(`reused ChroniclePriceAdapter ${f.name} at ${reuse[name]} (same build, no deploy)`);
    continue;
  }
  chronAdapter[name] = await deploy(ARTIFACTS.chronicle, [f.address, `${f.name} (Chronicle)`, ADAPTER_DECIMALS], `ChroniclePriceAdapter ${f.name}`);
}

// Whitelist each adapter on the feed it reads (SelfKisser selfKiss(feed, adapter)); then check tolled(adapter) is true.
const TOLLED_ABI = parseAbi(['function tolled(address) view returns (bool)']);
const ADAPTER_READ_ABI = parseAbi(['function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)']);
const whitelisted = [];
for (const [name, f] of [['USD', CHRON_USD], ['EUR', CHRON_EUR]]) {
  const who = chronAdapter[name].address;
  const alreadyTolled = await pub.readContract({ address: f.address, abi: TOLLED_ABI, functionName: 'tolled', args: [who] });
  if (alreadyTolled === true) console.log(`${name} adapter ${who} is already tolled on ${f.name}: no selfKiss sent`);
  else await sendRaw({ to: SELF_KISSER, data: encodeFunctionData({ abi: SELF_KISSER_ABI, functionName: 'selfKiss', args: [f.address, who] }) }, `selfKiss ${f.name}`);
  const tolled = await pub.readContract({ address: f.address, abi: TOLLED_ABI, functionName: 'tolled', args: [who] });
  if (tolled !== true) throw new Error(`selfKiss did not whitelist ${who} on ${f.name} (tolled is ${tolled})`);
  whitelisted.push({ pair: f.name, feed: f.address, adapter: who, tolled });
}
// Read each adapter once: the answer and its timestamp are recorded. They are not required to be fresh: the age limit
// is ProtectionManager's, and a stale reference does not block.
const adapterReads = {};
for (const name of ['USD', 'EUR']) {
  const [, answer, , updatedAt] = await pub.readContract({ address: chronAdapter[name].address, abi: ADAPTER_READ_ABI, functionName: 'latestRoundData' });
  adapterReads[name] = { answer: answer.toString(), updatedAt: Number(updatedAt), decimals: ADAPTER_DECIMALS };
}

// Price sources for every market adapter: primary = the market's Pyth Pro feed, reference = the matching Chronicle adapter.
const priceSources = [];
for (const s of sourcePlan) {
  const ref = s.chron === CHRON_USD ? chronAdapter.USD : chronAdapter.EUR;
  // Priority order: the primary first, then the Chronicle reference. The Chainlink slot is left out: checkSources rejects
  // address 0, and no third-party source is added (owner decision 2026-12-22).
  const list = [s.primary, ref.address];
  const opId = await pub.readContract({
    address: manager.address, abi: manager.abi, functionName: 'priceSourcesOpId', args: [s.adapter, list],
  });
  const queue = await call(manager, 'queuePriceSources', [s.adapter, list], `queuePriceSources ${s.key}`);
  const queuedAt = Number((await pub.getBlock({ blockNumber: queue.blockNumber })).timestamp);
  const readyAt = Number(await pub.readContract({ address: manager.address, abi: manager.abi, functionName: 'readyAt', args: [opId] }));
  priceSources.push({
    market: s.key, adapter: s.adapter, primary: s.primary, primaryPair: s.pair, reference: ref.address, referenceFeed: s.chron.address,
    opId, queuedAt, readyAt, readyAtIso: new Date(readyAt * 1000).toISOString(),
  });
}

// ---- on-chain checks before the manifest is written
const read = (c, fn, args = []) => pub.readContract({ address: c.address, abi: c.abi, functionName: fn, args });
for (const a of adapters) if (!(await read(manager, 'isAdapter', [a]))) throw new Error(`adapter ${a} not enabled`);
if (getAddress(await read(manager, 'executor')) !== executor.address) throw new Error('executor not bound');
if (getAddress(await read(vault, 'manager')) !== manager.address) throw new Error('vault not bound');
if (getAddress(await read(vault, 'executor')) !== executor.address) throw new Error('vault executor not bound');
if ((await read(manager, 'PAUSE_COOLDOWN')) !== PAUSE_COOLDOWN) throw new Error('PAUSE_COOLDOWN is not 30 days: wrong build');
const minRepayUsdc = await read(manager, 'minRepay', [tokens[0]]);
if (minRepayUsdc !== 2n * 10n ** usdcDecimals) throw new Error(`minRepay(USDC) is ${minRepayUsdc}, expected 2.00`);
const isKeeperNow = await read(manager, 'isKeeper', [keeper]);
const keeperExecutableAt = new Date((keeperQueuedAt + ADMIN_DELAY_SEC) * 1000).toISOString();
const checkedAt = new Date().toISOString().slice(0, 10);
console.log(`checked: ${adapters.length} adapters enabled, executor and vault bound, PAUSE_COOLDOWN 30 days, minRepay(USDC) 2.00`);
console.log(`keeper ${keeper}: isKeeper ${isKeeperNow} now (queued; executeSetKeeper after ${keeperExecutableAt})`);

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
  keeper: {
    address: keeper,
    isKeeper: isKeeperNow,
    queuedAt: keeperQueuedAt,
    executableAt: keeperExecutableAt,
    mockFeedOwner: false,
  },
  feedOwner: src.feedOwner,
  contract: 'v5: Morpho repay by shares; tip budget maxPerExecution - tip >= minRepay; an expired policy is closed on renewal; top-ups refused when expired; PAUSE_COOLDOWN 30 days from the scheduled end of a pause; daily window documented (2 x dailyLimit across midnight); two-source check: a stale reference is not compared, so it never blocks; ChroniclePriceAdapter reports 8 decimals (divides the 18-decimal Chronicle answer); AaveV4Adapter repays by balance change (experimental, not deployed).',
  core: { ProtectionManager: manager.address, ReserveVault: vault.address, RepayExecutor: executor.address },
  chronicle: {
    selfKisser: SELF_KISSER,
    adapters: { USD: chronAdapter.USD.address, EUR: chronAdapter.EUR.address },
    feeds: { 'CIRBTC/USD': CHRON_USD.address, 'CIRBTC/EUR': CHRON_EUR.address },
    decimals: ADAPTER_DECIMALS,
    reused: { USD: reuse.USD !== null, EUR: reuse.EUR !== null },
    whitelisted,
    reads: adapterReads,
    notWhitelisted: {
      'CIRBTC/USDC': CHRONICLE_FEEDS.find((f) => f.name === 'CIRBTC/USDC').address,
      'EURC/USD': CHRONICLE_FEEDS.find((f) => f.name === 'EURC/USD').address,
      note: 'no v5 adapter reads these two feeds, so no selfKiss was sent for them',
    },
    freshness: 'The Chronicle answers were stale when deployed. A stale reference is not compared (ProtectionManager._oracle), so it does not block execution. When Chronicle updates again, queue the primary switch to Chronicle with queuePriceSources if wanted.',
  },
  priceSources: { maxDeviationBps: 200, maxOracleAgeSec: Number(MAX_ORACLE_AGE), primary: 'Pyth Pro mock feeds (relay-owned)', reference: 'ChroniclePriceAdapter', entries: priceSources },
  rescuer: { status: 'none in v5: no Morpho or Aave adapter is deployed; ChroniclePriceAdapter holds no funds and has no rescuer' },
  pythProRelays: src.pythProRelays,
  testnetMocks: { ...src.testnetMocks, reusedFrom: 'v4 (deployments/arc-testnet.json): same tokens, markets, feeds and adapters, enabled in the v5 ProtectionManager constructor' },
  tokens: src.tokens,
  notDeployed: src.notDeployed,
  previousCore: { version: 4, ...src.core, note: 'still live for read, revoke and withdraw; v4 policies are not migrated' },
  previousV5: prev ? {
    version: 5,
    deprecated: true,
    deprecatedAt: new Date().toISOString(),
    file: 'deployments/arc-testnet-v5-deprecated.json',
    deployedAt: prev.deployedAt,
    core: prev.core,
    chronicleAdapters: prev.chronicle?.adapters ?? null,
    reason: 'Redeployed from the current source (list-API price sources). The superseded v5 used the pair API (queuePriceSources(adapter, primary, refFeed)), which the source on the branch does not have. Not used by the keeper, the web app or the scripts.',
  } : null,
  transactions: txs,
  verification: 'pending',
  checks: {
    adaptersEnabled: true,
    executorBound: true,
    vaultBound: true,
    pauseCooldown30d: true,
    minRepayUsdc2: true,
    keeperQueued: true,
    keeperAllowlisted: isKeeperNow,
    chronicleWhitelisted: whitelisted.every((w) => w.tolled === true),
    priceSourcesQueued: priceSources.length === sourcePlan.length,
    checkedAt,
  },
};
writeFileSync(OUT_MANIFEST, JSON.stringify(manifest, null, 2) + '\n');
console.log(`\nmanifest written: ${OUT_MANIFEST}`);
console.log('Next: node script/verify-testnet-v5.mjs (read-only), then verify the core sources on the explorer.');
