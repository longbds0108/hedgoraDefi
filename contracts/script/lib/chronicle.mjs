/**
 * Shared logic for the Chronicle scripts (whitelist-chronicle.mjs, redeploy-market-chronicle.mjs).
 * Pure functions take a viem-like client, so the unit tests run with a mock client and no RPC.
 *
 * Nothing here signs by itself. sendWhitelistRows is the only function that sends, and it is called only by the
 * whitelist script after --send and the typed confirmation. The redeploy plan only reads.
 *
 * Chronicle feeds answer reads from a whitelisted caller. A read with no `account` runs as the zero address, which the
 * testnet feeds accept (checked 2026-12-22). Whitelisting is `selfKiss(feed, adapter)` on the SelfKisser.
 */
import { encodeFunctionData, getAddress, getContractAddress, isAddress, parseAbi, zeroAddress } from 'viem';

export const CHAIN_ID = 5042002;
export const SELF_KISSER = getAddress('0xDecd203Ef38DEce4553Fc9fD5C570c26bD34B07F');
/** A feed is sent for whitelisting only when it is younger than this (brief: under 1 hour). */
export const MAX_FEED_AGE_SEC = 3600;
/** Admin timelock of ProtectionManager (ADMIN_DELAY, 24 hours). */
export const ADMIN_DELAY_SEC = 24 * 3600;

/** The four Chronicle feeds on Arc Testnet, from docs.chroniclelabs.org/Developers/testnet (see docs/SOURCES.md). */
export const CHRONICLE_FEEDS = [
  { name: 'CIRBTC/USD', id: 'Chronicle_CIRBTC_USD_1', address: getAddress('0x791CdfE4251B55D89081a45A1cbBEA521767097d') },
  { name: 'CIRBTC/USDC', id: 'Chronicle_CIRBTC_USDC_1', address: getAddress('0xAd1C417C4bc9f037Fc61DC3fbDc999e501155960') },
  { name: 'CIRBTC/EUR', id: 'Chronicle_CIRBTC_EUR_1', address: getAddress('0xA86aa49C9533F87Da825A37635afcA2e53F6DF28') },
  { name: 'EURC/USD', id: 'Chronicle_EURC_USD_1', address: getAddress('0x4640b2AF58f6Efc32b524C61e59C99d3845aD7C1') },
];

/** The EUR market's Chronicle pair (decision 2026-12-22): CIRBTC/EUR. */
export const EUR_MARKET_KEY = 'cirbtc-eurc';

export const FEED_ABI = parseAbi([
  'function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)',
  'function tolled(address) view returns (bool)',
]);
export const SELF_KISSER_ABI = parseAbi(['function selfKiss(address oracle, address who)']);
export const MARKET_ABI = parseAbi([
  'function lt() view returns (uint256)',
  'function feed() view returns (address)',
  'function collateralToken() view returns (address)',
  'function debtToken() view returns (address)',
]);
export const LENDING_ADAPTER_ABI = parseAbi(['function market() view returns (address)']);
export const MANAGER_ABI = parseAbi([
  'function isAdapter(address) view returns (bool)',
  'function maxOracleAge() view returns (uint256)',
  'function maxDeviationBps() view returns (uint256)',
  'function sourcesOf(address) view returns (address[])',
]);

const short = (e) => String(e?.shortMessage || e?.message || e).split('\n')[0];

export async function chainNow(client) {
  const block = await client.getBlock({ blockTag: 'latest' });
  return Number(block.timestamp);
}

/** Reads a Chronicle feed as the zero address (no account). */
export async function readFeed(client, feed) {
  const [, answer, , updatedAt] = await client.readContract({ address: feed, abi: FEED_ABI, functionName: 'latestRoundData' });
  return { answer, updatedAt: Number(updatedAt) };
}

/** Same rules as ChroniclePriceAdapter: a positive answer, a set timestamp, not in the future, and younger than maxAgeSec. */
export function freshness({ answer, updatedAt, now, maxAgeSec = MAX_FEED_AGE_SEC }) {
  const ageSec = now - updatedAt;
  if (!(answer > 0n)) return { ageSec, fresh: false, reason: 'answer is not positive' };
  if (updatedAt === 0) return { ageSec, fresh: false, reason: 'updatedAt is zero' };
  if (ageSec < 0) return { ageSec, fresh: false, reason: 'updatedAt is in the future' };
  if (ageSec >= maxAgeSec) return { ageSec, fresh: false, reason: `stale: ${ageSec} s old, limit ${maxAgeSec} s` };
  return { ageSec, fresh: true, reason: `fresh: ${ageSec} s old` };
}

/**
 * One row per feed: its freshness, whether the adapter is already whitelisted, and the transaction that would whitelist it.
 * `send` is true only for a fresh feed that does not yet whitelist the adapter.
 */
export async function planWhitelist({ client, adapter, now, feeds = CHRONICLE_FEEDS }) {
  const target = getAddress(adapter);
  const rows = [];
  for (const f of feeds) {
    const row = { name: f.name, id: f.id, feed: f.address, adapter: target, to: SELF_KISSER };
    try {
      const { answer, updatedAt } = await readFeed(client, f.address);
      const fr = freshness({ answer, updatedAt, now });
      Object.assign(row, { price: answer, updatedAt, ageSec: fr.ageSec, fresh: fr.fresh, reason: fr.reason });
    } catch (e) {
      Object.assign(row, { price: null, updatedAt: null, ageSec: null, fresh: false, reason: `read failed: ${short(e)}` });
    }
    try {
      row.tolled = await client.readContract({ address: f.address, abi: FEED_ABI, functionName: 'tolled', args: [target] });
    } catch {
      row.tolled = null;
    }
    row.data = encodeFunctionData({ abi: SELF_KISSER_ABI, functionName: 'selfKiss', args: [f.address, target] });
    row.send = row.fresh && row.tolled === false;
    if (row.fresh && row.tolled === true) row.reason = 'already whitelisted';
    rows.push(row);
  }
  return rows;
}

export function formatWhitelistPlan(rows, { adapter, send }) {
  const lines = [
    `adapter ${adapter}`,
    `SelfKisser ${SELF_KISSER}`,
    send ? 'MODE: send (each fresh feed is confirmed by you first)' : 'MODE: DRY-RUN (nothing is signed or sent)',
    '',
  ];
  for (const r of rows) {
    lines.push(`${r.name.padEnd(12)} ${r.feed}  ${r.fresh ? 'FRESH' : 'REFUSED'}  ${r.reason}`);
    lines.push(`             tolled(adapter) = ${r.tolled}`);
    if (r.send) {
      lines.push(`             tx to ${r.to}`);
      lines.push(`             selfKiss(oracle=${r.feed}, who=${r.adapter})`);
      lines.push(`             data ${r.data}`);
    } else if (!r.fresh) {
      lines.push('             not sent: the feed must be fresh (under 1 hour) before whitelisting');
    }
  }
  const sendable = rows.filter((r) => r.send).length;
  lines.push('');
  lines.push(`${sendable} of ${rows.length} feeds would be whitelisted.`);
  return lines;
}

/**
 * Sends selfKiss for the rows that are fresh and not yet whitelisted. Freshness is read again here, right before
 * each send. A stale feed is refused and nothing is sent for it. Returns one result per feed.
 */
export async function sendWhitelistRows({ client, wallet, adapter, now, feeds = CHRONICLE_FEEDS }) {
  const rows = await planWhitelist({ client, adapter, now, feeds });
  const results = [];
  for (const r of rows) {
    if (!r.fresh) { results.push({ name: r.name, status: 'refused', reason: r.reason }); continue; }
    if (r.tolled !== false) { results.push({ name: r.name, status: 'skipped', reason: r.reason }); continue; }
    const hash = await wallet.sendTransaction({ to: SELF_KISSER, data: r.data });
    const receipt = await client.waitForTransactionReceipt({ hash });
    results.push({ name: r.name, status: receipt.status === 'success' ? 'sent' : 'reverted', hash });
  }
  return results;
}

/** The EUR market's current configuration, read from the manifest and on chain. Read-only. */
export async function buildRedeployPlan({ client, manifest, deployer, managerAddress, now, marketKey = EUR_MARKET_KEY }) {
  const problems = [];
  const info = [];
  const old = manifest.testnetMocks.markets.find((m) => m.key === marketKey);
  if (!old) throw new Error(`market ${marketKey} not in the manifest`);
  const chronicle = CHRONICLE_FEEDS.find((f) => f.name === 'CIRBTC/EUR');
  const reference = getAddress(old.feed);
  if (reference.toLowerCase() !== getAddress(manifest.testnetMocks.MockFeedCirBtcEur).toLowerCase()) {
    problems.push('the market feed in the manifest is not the MockFeedCirBtcEur reference');
  }

  // 1. the current market (v4), read on chain
  const oldMarket = old.market;
  const [lt, feed, collateral, debt] = await Promise.all([
    client.readContract({ address: oldMarket, abi: MARKET_ABI, functionName: 'lt' }),
    client.readContract({ address: oldMarket, abi: MARKET_ABI, functionName: 'feed' }),
    client.readContract({ address: oldMarket, abi: MARKET_ABI, functionName: 'collateralToken' }),
    client.readContract({ address: oldMarket, abi: MARKET_ABI, functionName: 'debtToken' }),
  ]);
  if (getAddress(feed) !== getAddress(old.feed)) problems.push(`old market feed ${feed} differs from the manifest ${old.feed}`);
  if (getAddress(collateral) !== getAddress(manifest.tokens.cirBTC.address)) problems.push('old market collateral is not cirBTC');
  if (getAddress(debt) !== getAddress(manifest.tokens.EURC.address)) problems.push('old market debt is not EURC');
  const oldAdapterMarket = await client.readContract({ address: old.adapter, abi: LENDING_ADAPTER_ABI, functionName: 'market' });
  if (getAddress(oldAdapterMarket) !== getAddress(oldMarket)) problems.push('old adapter does not point to the old market');
  info.push(`old market ${oldMarket} lt ${lt} (WAD), feed ${feed}`);
  info.push(`old adapter ${old.adapter} -> market ${oldAdapterMarket}`);

  // 2. the target ProtectionManager
  const enabled = await client.readContract({ address: managerAddress, abi: MANAGER_ABI, functionName: 'isAdapter', args: [old.adapter] });
  const maxAge = await client.readContract({ address: managerAddress, abi: MANAGER_ABI, functionName: 'maxOracleAge' });
  if (maxAge > BigInt(MAX_FEED_AGE_SEC)) problems.push(`maxOracleAge is ${maxAge} s, above the 1-hour limit for the Chronicle path`);
  let hasSources = true;
  try {
    await client.readContract({ address: managerAddress, abi: MANAGER_ABI, functionName: 'sourcesOf', args: [zeroAddress] });
  } catch {
    hasSources = false;
  }
  if (!hasSources) problems.push('the target ProtectionManager has no sourcesOf (it is v4 or an older v5): deploy the current v5 before this redeploy');
  info.push(`target ProtectionManager ${managerAddress}: old adapter enabled ${enabled}, maxOracleAge ${maxAge} s, sourcesOf ${hasSources ? 'present' : 'absent (v4 or older v5)'}`);

  // 3. the Chronicle feed, read as the zero address
  const cFeed = await readFeed(client, chronicle.address);
  const fr = freshness({ answer: cFeed.answer, updatedAt: cFeed.updatedAt, now });
  if (!fr.fresh) problems.push(`CIRBTC/EUR is not fresh: ${fr.reason}`);
  info.push(`CIRBTC/EUR ${chronicle.address}: ${fr.reason}`);

  // 4. addresses the three deploys would get, from the deployer's current nonce
  const nonce = await client.getTransactionCount({ address: deployer });
  const predicted = {
    adapter: getContractAddress({ from: deployer, nonce: BigInt(nonce) }),
    market: getContractAddress({ from: deployer, nonce: BigInt(nonce + 1) }),
    lendingAdapter: getContractAddress({ from: deployer, nonce: BigInt(nonce + 2) }),
  };

  const lines = [
    'REDEPLOY PLAN: EUR market with a Chronicle primary and the Pyth relay as reference. DRY-RUN, nothing is sent.',
    '',
    'Current state (read on chain):',
    ...info.map((l) => `  - ${l}`),
    '',
    'Addresses: old and expected new (expected = deployer nonce, recompute if the deployer sends anything first)',
    `  deployer ${deployer} nonce ${nonce}`,
    `  old market        ${oldMarket}`,
    `  old adapter       ${old.adapter}`,
    `  reference feed    ${reference} (MockFeedCirBtcEur, cirBTC/EUR, written by the Pyth relay)`,
    `  new ChroniclePriceAdapter   ${predicted.adapter}  (primary)`,
    `  new market        ${predicted.market}  (feed = the new adapter)`,
    `  new lending adapter ${predicted.lendingAdapter}  (market = the new market)`,
    '',
    'Order of transactions:',
    `  1. deploy ChroniclePriceAdapter(source ${chronicle.address}, "CIRBTC/EUR (Chronicle)")`,
    `  2. deploy MockLendingMarket(collateral cirBTC ${manifest.tokens.cirBTC.address}, debt EURC ${manifest.tokens.EURC.address}, feed ${predicted.adapter}, lt ${lt})`,
    `  3. deploy MockLendingAdapter(market ${predicted.market})`,
    `  4. whitelist the adapter on the Chronicle feed: whitelist-chronicle.mjs with ADAPTER_ADDRESS=${predicted.adapter} (selfKiss(${chronicle.address}, adapter))`,
    `  5. fund the new market with EURC liquidity, as the existing EUR market was funded (amount: owner decision)`,
    `  6. ProtectionManager.queueSetAdapter(${predicted.lendingAdapter}, true); wait ${ADMIN_DELAY_SEC / 3600} h; executeSetAdapter(${predicted.lendingAdapter}, true)`,
    `  7. ProtectionManager.queuePriceSources(${predicted.lendingAdapter}, [primary ${predicted.adapter}, reference ${reference}]); wait ${ADMIN_DELAY_SEC / 3600} h; executePriceSources(same args)`,
    '  8. the keeper: add "<new adapter>:<reference>" to ORACLE_PAIRS and restart it (after the owner agrees)',
    '  9. the manifest: a new version with the new market (not written by this script)',
    '',
    `Timelock: each admin step is queued at time T and can run from T + ${ADMIN_DELAY_SEC} s, within ADMIN_GRACE (14 days).`,
    '',
    'Verify after deploy (read-only checks):',
    `  [ ] explorer: verify the three new contracts (source and constructor args)`,
    `  [ ] ChroniclePriceAdapter.decimals() = 18 and description() = "CIRBTC/EUR (Chronicle)"`,
    `  [ ] ChroniclePriceAdapter.latestRoundData() reads (after step 4) and is fresh (under ${MAX_FEED_AGE_SEC} s)`,
    `  [ ] raw read of ${chronicle.address} from a non-whitelisted account reverts NotTolled (the whitelist is needed)`,
    `  [ ] new market: feed() = new adapter, lt() = ${lt}, collateralToken = cirBTC, debtToken = EURC`,
    `  [ ] new lending adapter: market() = new market`,
    `  [ ] ProtectionManager: isAdapter(new lending adapter) = true; sourcesOf(new lending adapter) = [new adapter, ${reference}]`,
    `  [ ] ProtectionManager: maxOracleAge() <= ${MAX_FEED_AGE_SEC} s; maxDeviationBps() = 200`,
    '  [ ] keeper log: an "oracle" line for the new pair, no oracle-stale or oracle-deviation alert',
    '  [ ] previewPolicy on the new adapter gives the same numbers as the market in the app',
    '  [ ] the old market keeps working for existing policies (nothing is migrated)',
    '',
  ];
  if (problems.length) {
    lines.push('BLOCKERS (must be fixed before the real redeploy):');
    for (const p of problems) lines.push(`  ! ${p}`);
  } else {
    lines.push('No blockers found in the read-only checks.');
  }
  return { lines, problems, predicted, nonce };
}
