#!/usr/bin/env node
/**
 * Hedgora v3 deployment to Arc Testnet (chain 5042002). Run `forge build` first; bytecode comes from ./out.
 *
 *   DEPLOYER_KEY=0x...      the key that pays gas and wires the system. If unset, DEPLOYER_PRIVATE_KEY is read from
 *                           contracts/.env (git-ignored). The key is never printed or written anywhere.
 *   FEED_OWNER_ADDRESS=0x.. the wallet that receives the two mock price feeds (it moves the test price). If unset, the
 *                           address is derived from FEED_OWNER_PRIVATE_KEY in keeper/.env (only the address is used).
 *                           Required, and it must not be the keeper: the keeper only executes.
 *   ADMIN_ADDRESS=0x...     the new admin. Its key is never needed here: ownership is offered with
 *                           transferOwnership and becomes final when the admin calls acceptOwnership().
 *                           Optional: without it the deployer stays the owner (testnet decision), and script/handover.mjs
 *                           offers ownership later.
 *   KEEPER_ADDRESS=0x...    optional: allowlisted keeper (only matters for keeperOnly policies)
 *   SUPPLY_USDC=10          optional: testnet liquidity, split over the two USDC markets, from the deployer
 *   SUPPLY_EURC=0           optional: same for EURC
 *
 *   node script/deploy-testnet.mjs            deploy and write deployments/arc-testnet.json
 *
 * Markets: two take Circle's official testnet cirBTC as collateral (docs.arc.io contract-addresses; get it from
 * faucet.circle.com), two take mcirBTC, a mintable test token kept as a fallback. Price feeds and lending markets are
 * testnet mocks, labelled as such in the manifest. Real-protocol adapters (Morpho Blue, Aave V4) and the Stork price
 * adapter are not deployed here: see docs/SOURCES.md for why.
 * Every transaction is signed once and the same bytes are re-sent if the public RPC refuses it for a moment.
 */
import { readFileSync, writeFileSync, existsSync, renameSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createPublicClient, createWalletClient, defineChain, encodeDeployData, encodeFunctionData, getAddress, http, keccak256, parseUnits,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

const here = dirname(fileURLToPath(import.meta.url));
const OUT = join(here, '..', 'out');
const MANIFEST = join(here, '..', 'deployments', 'arc-testnet.json');
const RPC = process.env.ARC_RPC_URL || 'https://rpc.testnet.arc.io';
const CHAIN_ID = 5042002;
// Official Arc Testnet addresses (docs.arc.io/arc/references/contract-addresses, see docs/SOURCES.md)
const USDC = '0x3600000000000000000000000000000000000000';
const EURC = '0x89B50855Aa3bE2F677cD6303Cec089B5F319D72a';
const CIRBTC = '0xf0C4a4CE82A5746AbAAd9425360Ab04fbBA432BF';
// v1 admin whose key was exposed: refused as the new admin.
const EXPOSED_V1_ADMIN = '0xF9642B695D4DDf58599c953a791F94c2e96b6a57';

// Reads one variable from a git-ignored .env file. The value is returned, never printed.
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
const admin = process.env.ADMIN_ADDRESS ? getAddress(process.env.ADMIN_ADDRESS) : null;
const keeper = process.env.KEEPER_ADDRESS ? getAddress(process.env.KEEPER_ADDRESS) : null;
const feedOwnerKey = fromEnvFile(join(here, '..', '..', 'keeper', '.env'), 'FEED_OWNER_PRIVATE_KEY');
const feedOwner = process.env.FEED_OWNER_ADDRESS
  ? getAddress(process.env.FEED_OWNER_ADDRESS)
  : feedOwnerKey ? privateKeyToAccount(hex(feedOwnerKey)).address : null;
if (!feedOwner) { console.error('No feed owner: set FEED_OWNER_PRIVATE_KEY in keeper/.env (or FEED_OWNER_ADDRESS).'); process.exit(2); }
if (keeper && feedOwner === keeper) { console.error('The feed owner must not be the keeper.'); process.exit(2); }
if (admin === getAddress(EXPOSED_V1_ADMIN)) { console.error('ADMIN_ADDRESS is the exposed v1 admin. Use a new address.'); process.exit(2); }
const deployer = privateKeyToAccount(hex(key));
if (feedOwner === deployer.address) { console.error('The feed owner must be a separate wallet, not the deployer.'); process.exit(2); }
if (admin && deployer.address === admin) { console.error('The deployer must not be the admin: the admin key is never used by this script.'); process.exit(2); }
if (deployer.address === getAddress(EXPOSED_V1_ADMIN)) { console.error('Do not deploy with the exposed v1 key.'); process.exit(2); }

const chain = defineChain({ id: CHAIN_ID, name: 'Arc Testnet', nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const pub = createPublicClient({ chain, transport: http(RPC, { retryCount: 3 }) });
const wal = createWalletClient({ account: deployer, chain, transport: http(RPC, { retryCount: 0 }) });
if ((await pub.getChainId()) !== CHAIN_ID) { console.error('Not Arc Testnet'); process.exit(2); }

const art = (name) => JSON.parse(readFileSync(join(OUT, `${name}.sol`, `${name}.json`), 'utf8'));
const txs = [];
async function sendRaw(req, label) {
  const prep = await wal.prepareTransactionRequest({ account: deployer, chain, ...req });
  // 50 % headroom: Arc makes about two blocks a second, so the estimate can run in the same second as the previous
  // transaction while the real one lands a second later and does more work (setBorrowRate's accrue() writes storage).
  prep.gas = (prep.gas * 3n) / 2n;
  const raw = await wal.signTransaction(prep);
  const hash = keccak256(raw);
  for (let i = 0; ; i++) {
    try { await wal.request({ method: 'eth_sendRawTransaction', params: [raw] }); break; }
    catch (e) {
      const m = `${e.shortMessage || e.message} ${e.details || ''}`;
      if (/already known|nonce too low/i.test(m)) break;
      if (i < 8 && /not supported|timeout|fetch failed|50[234]|rate/i.test(m)) { await new Promise((r) => setTimeout(r, 1500 * (i + 1))); continue; }
      throw e;
    }
  }
  const r = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (r.status !== 'success') throw new Error(`${label} reverted: ${hash}`);
  txs.push({ label, tx: hash, block: Number(r.blockNumber) });
  console.log(`${label.padEnd(44)} ${hash}${r.contractAddress ? `  -> ${r.contractAddress}` : ''}`);
  return r;
}
async function deploy(name, args, label = name) {
  const a = art(name);
  const r = await sendRaw({ data: encodeDeployData({ abi: a.abi, bytecode: a.bytecode.object, args }) }, `deploy ${label}`);
  return { address: getAddress(r.contractAddress), abi: a.abi };
}
const call = (c, fn, args, label) => sendRaw({ to: c.address, data: encodeFunctionData({ abi: c.abi, functionName: fn, args }) }, label ?? `${fn}`);

const startBlock = Number(await pub.getBlockNumber());
console.log(`deployer ${deployer.address}  admin ${admin ?? '(deployer: testnet owner by decision)'}  keeper ${keeper ?? '-'}  feed owner ${feedOwner}  from block ${startBlock}`);

const vault = await deploy('ReserveVault', [[USDC, EURC]]);

// ---- testnet mocks ----
const mbtc = await deploy('MockERC20', ['Mock cirBTC (testnet)', 'mcirBTC', 8], 'MockCirBTC');
const feedUsd = await deploy('MockPriceFeed', [8, 80_000n * 10n ** 8n], 'MockFeed cirBTC/USD');
const feedEur = await deploy('MockPriceFeed', [8, 74_000n * 10n ** 8n], 'MockFeed cirBTC/EUR');
const LT = parseUnits('0.8', 18);
// Testnet mock borrow rate: simple interest, MOCK_BORROW_APR_BPS a year (default 1000 = 10 %), capped by the market at 100 %.
const BORROW_RATE = (BigInt(process.env.MOCK_BORROW_APR_BPS || '1000') * 10n ** 18n) / 10_000n / (365n * 24n * 3600n);
const markets = [];
for (const [key, collateral, collSym, debtSym, debt, feed, label] of [
  ['cirbtc-usdc', CIRBTC, 'cirBTC', 'USDC', USDC, feedUsd, 'cirBTC (Circle) / USDC'],
  ['cirbtc-eurc', CIRBTC, 'cirBTC', 'EURC', EURC, feedEur, 'cirBTC (Circle) / EURC'],
  ['mock-usdc', mbtc.address, 'mcirBTC', 'USDC', USDC, feedUsd, 'mcirBTC (fallback) / USDC'],
  ['mock-eurc', mbtc.address, 'mcirBTC', 'EURC', EURC, feedEur, 'mcirBTC (fallback) / EURC'],
]) {
  const market = await deploy('MockLendingMarket', [collateral, debt, feed.address, LT], `MockMarket ${label}`);
  await call(market, 'setBorrowRate', [BORROW_RATE], `setBorrowRate ${label}`);
  const adapter = await deploy('MockLendingAdapter', [market.address], `Adapter ${label}`);
  markets.push({ key, collateral: collSym, collateralAddress: getAddress(collateral), debt: debtSym, market, adapter, feed });
}
// ---- core: the adapters are enabled at construction; any later adapter change waits 24 hours ----
const manager = await deploy('ProtectionManager', [vault.address, deployer.address, 3600n, markets.map((m) => m.adapter.address)]);
const executor = await deploy('RepayExecutor', [manager.address]);
await call(manager, 'bindExecutor', [executor.address]);
await call(vault, 'bind', [manager.address, executor.address], 'vault.bind');

if (keeper) await call(manager, 'queueSetKeeper', [keeper, true], 'queueSetKeeper (keeperOnly policies; executeSetKeeper after ADMIN_DELAY)');
await call(feedUsd, 'transferOwnership', [feedOwner], 'feed cirBTC/USD owner -> feed owner');
await call(feedEur, 'transferOwnership', [feedOwner], 'feed cirBTC/EUR owner -> feed owner');
const erc20 = [{ type: 'function', name: 'approve', stateMutability: 'nonpayable', inputs: [{ type: 'address' }, { type: 'uint256' }], outputs: [{ type: 'bool' }] }];
for (const [sym, token] of [['USDC', USDC], ['EURC', EURC]]) {
  const total = parseUnits(process.env[`SUPPLY_${sym}`] || (sym === 'USDC' ? '10' : '0'), 6);
  if (total === 0n) continue;
  for (const m of markets.filter((x) => x.debt === sym)) {
    const amt = total / 2n;
    await call({ address: token, abi: erc20 }, 'approve', [m.market.address, amt], `approve ${sym} -> ${m.key}`);
    await call(m.market, 'supply', [amt], `supply ${sym} liquidity ${m.key}`);
  }
}

// ---- hand over: the admin must call acceptOwnership() to take control ----
if (admin) await call(manager, 'transferOwnership', [admin], 'transferOwnership -> admin (pending)');

// ---- checks on chain: code at every address, feed owners, v3 interface ----
const checkedAt = new Date().toISOString().slice(0, 10);
const all = [vault, mbtc, feedUsd, feedEur, manager, executor, ...markets.flatMap((m) => [m.market, m.adapter])];
for (const c of all) {
  const code = await pub.getCode({ address: c.address });
  if (!code || code === '0x') throw new Error(`no code at ${c.address}`);
}
const ownerAbi = [{ type: 'function', name: 'owner', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] }];
const feedOwners = {};
for (const [label, f] of [['MockFeedCirBtcUsd', feedUsd], ['MockFeedCirBtcEur', feedEur]]) {
  const o = getAddress(await pub.readContract({ address: f.address, abi: ownerAbi, functionName: 'owner' }));
  if (o !== feedOwner) throw new Error(`${label} owner is ${o}, expected ${feedOwner}`);
  feedOwners[label] = o;
}
const adminDelay = await pub.readContract({ address: manager.address, abi: manager.abi, functionName: 'ADMIN_DELAY' });
console.log(`checked ${all.length} addresses have code; both feeds owned by ${feedOwner}; ADMIN_DELAY ${adminDelay}s (${checkedAt})`);

const deployBlock = txs[0].block;
const manifest = {
  version: 3,
  network: 'arc-testnet', chainId: CHAIN_ID, deployedAt: new Date().toISOString(), deployBlock,
  compiler: { solc: '0.8.28', optimizer: true, runs: 200, evmVersion: 'cancun', tool: 'forge build + script/deploy-testnet.mjs' },
  audited: false,
  admin: admin
    ? { address: admin, status: 'pending: admin must call acceptOwnership() on ProtectionManager', transferTx: txs.at(-1).tx }
    : { address: null, interimOwner: deployer.address, status: `Testnet: the deployer ${deployer.address} remains owner by decision; a mainnet deployment would use a new multisig.` },
  deployer: { address: deployer.address, note: 'throwaway key; owner only until the admin accepts, then no role. ReserveVault.deployer can only call bind(), already done.' },
  execution: 'permissionless by default; per-policy keeperOnly opt-in; optional executor tip (<= 50 bps, tipMax), paid from the policy allocation after the repayment is verified',
  keeper: keeper ? { address: keeper, allowlisted: true, mockFeedOwner: false } : null,
  feedOwner: { address: feedOwner, note: 'owns the two mock price feeds (moves the test price); not the keeper', verified: `owner() read on both feeds on ${checkedAt}`, feeds: feedOwners },
  contract: 'v3: 24 h timelock on adapters and the oracle window, pause of new exposure (each at most 7 days, renewable), MIN_TIP 0.01, executeProtection(id, expectedVersion), createPolicyWithDeposit / topUpPolicy (+ permit), previewPolicy',
  core: { ProtectionManager: manager.address, ReserveVault: vault.address, RepayExecutor: executor.address },
  tokens: { USDC: { address: USDC, decimals: 6 }, EURC: { address: EURC, decimals: 6 }, cirBTC: { address: CIRBTC, decimals: 8, source: 'Circle testnet cirBTC, docs.arc.io contract-addresses' } },
  testnetMocks: {
    note: 'TESTNET MOCKS: the price feeds and lending markets are Hedgora mocks, not real protocols or oracles. cirBTC markets use Circle\'s official testnet cirBTC as collateral; mcirBTC markets use a mintable test token (fallback).',
    MockCirBTC: mbtc.address, MockFeedCirBtcUsd: feedUsd.address, MockFeedCirBtcEur: feedEur.address,
    markets: markets.map((m) => ({ key: m.key, collateral: m.collateral, collateralAddress: m.collateralAddress, debt: m.debt, market: m.market.address, adapter: m.adapter.address, feed: m.feed.address })),
  },
  notDeployed: {
    StorkPriceAdapter: 'ready, not deployed: Stork BTCUSD on Arc Testnet is 166.7 days old and fresh signed updates need a Stork API key (docs/SOURCES.md)',
    MorphoBlueAdapter: 'ready, not deployed: Morpho Blue has no Arc Testnet deployment (it is on Arc Mainnet)',
    AaveV4Adapter: 'ready, not deployed: Aave V4 has no Arc deployment',
  },
  transactions: txs,
  verification: 'pending',
  previous: ['deployments/arc-testnet-v2.json (replaced by v3)', 'deployments/arc-testnet-v1.json (deprecated)'],
  checks: { codeAtEveryAddress: true, checkedAt },
};
if (existsSync(MANIFEST)) {
  const old = JSON.parse(readFileSync(MANIFEST, 'utf8'));
  if (old.version === 2) {
    old.replaced = `Replaced by v3 on ${checkedAt}: v2 has no timelock, a pause that blocks execution, no tip floor and no expected-version check.`;
    writeFileSync(join(here, '..', 'deployments', 'arc-testnet-v2.json'), JSON.stringify(old, null, 2) + '\n');
  }
}
writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + '\n');
console.log(`\nmanifest written: ${MANIFEST}\n${admin ? `Next: the admin calls acceptOwnership() on ${manager.address}` : 'Next: verify the sources on the explorer, then update apps/web/lib/chain.ts and the ABI (script/gen-abi.mjs)'}`);
