#!/usr/bin/env node
/**
 * Read-only preflight for the v3 proof and benchmark (B0). Uses eth_call only: no key is read, nothing is sent.
 *
 *   node bench/preflight.mjs            # human table
 *   node bench/preflight.mjs --json     # machine-readable
 *
 * Checks: keeper allowlisted (isKeeper), the four adapters enabled (isAdapter), owner() of both feeds is the
 * feed-owner wallet, each market's borrowRatePerSecond, LT, liquidity, total debt, feed price and age, and the
 * USDC / EURC / cirBTC / mcirBTC balances of every wallet the proof uses. Wallet addresses are public; keys stay in
 * keeper/.env and contracts/.env.
 */
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicClient, defineChain, formatUnits, http, parseAbi } from 'viem';

const here = dirname(fileURLToPath(import.meta.url));
const manifest = JSON.parse(await readFile(resolve(here, '..', 'contracts', 'deployments', 'arc-testnet.json'), 'utf8'));
const rpc = (process.env.ARC_RPC_URL ?? 'https://rpc.testnet.arc.io').trim();
const chain = defineChain({ id: 5042002, name: 'Arc Testnet', nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 }, rpcUrls: { default: { http: [rpc] } } });
const pub = createPublicClient({ chain, transport: http(rpc, { timeout: 20_000, retryCount: 2 }), batch: { multicall: true } });

export const WALLETS = {
  deployer: manifest.deployer.address,
  feedOwner: manifest.feedOwner.address,
  keeper: manifest.keeper.address,
  benchExecutor: '0xe56215b0b64bca8Bb0ee456314C0a8b32beC63d9',
  proofProtected: '0x42614A8782C36D94125d995f14BD12260e6E31D4',
  proofUnprotected: '0x098Ca371DB842c725DE34a184BFF9aac743Ca9b1',
};

const pmAbi = parseAbi([
  'function isKeeper(address) view returns (bool)',
  'function isAdapter(address) view returns (bool)',
  'function owner() view returns (address)',
  'function paused() view returns (bool)',
  'function maxOracleAge() view returns (uint256)',
  'function MIN_TIP() view returns (uint256)',
]);
const feedAbi = parseAbi(['function owner() view returns (address)', 'function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)', 'function decimals() view returns (uint8)']);
const marketAbi = parseAbi(['function borrowRatePerSecond() view returns (uint256)', 'function lt() view returns (uint256)', 'function totalDebt() view returns (uint256)', 'function feed() view returns (address)']);
const erc20 = parseAbi(['function balanceOf(address) view returns (uint256)']);

const pm = manifest.core.ProtectionManager;
const tok = {
  USDC: { address: manifest.tokens.USDC.address, decimals: 6 },
  EURC: { address: manifest.tokens.EURC.address, decimals: 6 },
  cirBTC: { address: manifest.tokens.cirBTC.address, decimals: 8 },
  mcirBTC: { address: manifest.testnetMocks.MockCirBTC, decimals: 8 },
};

const block = await pub.getBlock();
const now = Number(block.timestamp);
const read = (address, abi, functionName, args = []) => pub.readContract({ address, abi, functionName, args });

const core = {
  block: block.number.toString(),
  blockTime: new Date(now * 1000).toISOString(),
  owner: await read(pm, pmAbi, 'owner'),
  paused: await read(pm, pmAbi, 'paused'),
  maxOracleAge: Number(await read(pm, pmAbi, 'maxOracleAge')),
  minTip: (await read(pm, pmAbi, 'MIN_TIP')).toString(),
  keeperAllowlisted: await read(pm, pmAbi, 'isKeeper', [WALLETS.keeper]),
};
const feeds = [];
for (const [name, address] of [['cirBTC/USD', manifest.testnetMocks.MockFeedCirBtcUsd], ['cirBTC/EUR', manifest.testnetMocks.MockFeedCirBtcEur]]) {
  const [owner, round, dec] = await Promise.all([read(address, feedAbi, 'owner'), read(address, feedAbi, 'latestRoundData'), read(address, feedAbi, 'decimals')]);
  feeds.push({ name, address, owner, ownerIsFeedOwner: owner.toLowerCase() === WALLETS.feedOwner.toLowerCase(), price: formatUnits(round[1], dec), ageSec: now - Number(round[3]), stale: now - Number(round[3]) > core.maxOracleAge });
}
const markets = [];
for (const m of manifest.testnetMocks.markets) {
  const debt = tok[m.debt];
  const [rate, lt, totalDebt, liquidity, adapterOn] = await Promise.all([
    read(m.market, marketAbi, 'borrowRatePerSecond'), read(m.market, marketAbi, 'lt'), read(m.market, marketAbi, 'totalDebt'),
    read(debt.address, erc20, 'balanceOf', [m.market]), read(pm, pmAbi, 'isAdapter', [m.adapter]),
  ]);
  markets.push({
    key: m.key, market: m.market, adapter: m.adapter, isAdapter: adapterOn,
    borrowRatePerSecond: rate.toString(), aprPct: (Number(rate) * 31_536_000 / 1e16).toFixed(2),
    lt: formatUnits(lt, 18), totalDebt: formatUnits(totalDebt, debt.decimals), liquidity: formatUnits(liquidity, debt.decimals), debt: m.debt,
  });
}
const balances = {};
for (const [role, address] of Object.entries(WALLETS)) {
  const row = { address };
  for (const [sym, t] of Object.entries(tok)) row[sym] = formatUnits(await read(t.address, erc20, 'balanceOf', [address]), t.decimals);
  balances[role] = row;
}

const out = { core, feeds, markets, balances };
if (process.argv.includes('--json')) {
  console.log(JSON.stringify(out, null, 2));
} else {
  console.log(`Arc Testnet block ${core.block} (${core.blockTime})`);
  console.log(`ProtectionManager ${pm}: owner ${core.owner}, paused ${core.paused}, maxOracleAge ${core.maxOracleAge}s, MIN_TIP ${core.minTip}, isKeeper(${WALLETS.keeper}) ${core.keeperAllowlisted}`);
  for (const f of feeds) console.log(`feed ${f.name} ${f.address}: owner ${f.owner} (feed-owner wallet: ${f.ownerIsFeedOwner}), price ${f.price}, age ${f.ageSec}s${f.stale ? ' STALE' : ''}`);
  for (const m of markets) console.log(`market ${m.key}: isAdapter ${m.isAdapter}, rate/s ${m.borrowRatePerSecond} (${m.aprPct} % APR), LT ${m.lt}, debt ${m.totalDebt} ${m.debt}, liquidity ${m.liquidity} ${m.debt}`);
  for (const [role, b] of Object.entries(balances)) console.log(`${role.padEnd(16)} ${b.address}  USDC ${b.USDC}  EURC ${b.EURC}  cirBTC ${b.cirBTC}  mcirBTC ${b.mcirBTC}`);
}
