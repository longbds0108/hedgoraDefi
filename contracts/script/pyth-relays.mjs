#!/usr/bin/env node
/**
 * Pyth Pro relays for the two testnet mock feeds (contracts/src/oracles/PythProFeedRelay.sol). Arc Testnet only.
 *
 *   node --env-file=../keeper/.env script/pyth-relays.mjs status            feeds, owners, relays (read only)
 *   node --env-file=../keeper/.env script/pyth-relays.mjs check             fetch a signed update and verify it with
 *                                                                           the Pyth Pro contract via eth_call (read only)
 *   node --env-file=../keeper/.env script/pyth-relays.mjs deploy --send     deploy both relays, give each feed to its
 *                                                                           relay, relay one live price into each
 *   node --env-file=../keeper/.env script/pyth-relays.mjs release --send    feeds back to the feed owner (before a
 *                                                                           price-drop proof run: bench/ moves the price)
 *   node --env-file=../keeper/.env script/pyth-relays.mjs restore --send    feeds back to their relays (after the run)
 * Without --send, deploy / release / restore print what they would do and send nothing.
 *
 * Env: FEED_OWNER_PRIVATE_KEY (owns the feeds today, pays gas, and owns the relays so it can release the feeds; never
 * the keeper key; never printed), PYTH_PRO_TOKEN (never printed), ARC_RPC_URL (default https://rpc.testnet.arc.io).
 * Each step is skipped when already done, so the script can be re-run. deploy records the relays in
 * deployments/arc-testnet.json under pythProRelays, where keeper/feed-refresher.mjs finds them.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
// viem and the Pyth Pro client come from the keeper package, which the feed refresher already uses
const require = createRequire(join(here, '..', '..', 'keeper', 'package.json'));
const { createPublicClient, createWalletClient, defineChain, encodeDeployData, encodeFunctionData, getAddress, http, keccak256, parseAbi } = require('viem');
const { privateKeyToAccount } = require('viem/accounts');
const { fetchPythProUpdate, PYTH_PRO_FEEDS, pythProPrice } = await import(join(here, '..', '..', 'keeper', 'price-source.mjs'));

const MANIFEST = join(here, '..', 'deployments', 'arc-testnet.json');
const ARTIFACT = join(here, '..', 'out', 'PythProFeedRelay.sol', 'PythProFeedRelay.json');
const RPC = (process.env.ARC_RPC_URL || '').trim() || 'https://rpc.testnet.arc.io';
/** Pyth Pro verifier on Arc Testnet and Arc Mainnet (docs.pyth.network/pro/contract-addresses). */
const PYTH_PRO = '0xACeA761c27A909d4D3895128EBe6370FDE2dF481';
/** An update must reach the chain within 2 minutes of being signed. */
const MAX_DELAY = 120n;
/** FX.EUR/USD stops while the FX market is closed (Friday 17:00 to Sunday 17:00 New York, and holidays). */
const MAX_QUOTE_AGE = 3n * 86_400n;

const [cmd = 'status', ...flags] = process.argv.slice(2);
const SEND = flags.includes('--send');
if (!['status', 'check', 'deploy', 'release', 'restore'].includes(cmd)) { console.error('usage: pyth-relays.mjs status|check|deploy|release|restore [--send]'); process.exit(2); }

const m = JSON.parse(readFileSync(MANIFEST, 'utf8'));
const chain = defineChain({ id: 5042002, name: 'Arc Testnet', nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const pub = createPublicClient({ chain, transport: http(RPC, { retryCount: 3 }) });
if ((await pub.getChainId()) !== 5042002) { console.error('not Arc Testnet'); process.exit(2); }

const abi = parseAbi([
  'function owner() view returns (address)', 'function transferOwnership(address)', 'function decimals() view returns (uint8)',
  'function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)',
  'function feed() view returns (address)', 'function queueReleaseFeed(address) returns (bytes32)', 'function executeReleaseFeed(address)', 'function relay(bytes) payable',
  'function lastTimestampUs() view returns (uint64)',
  'function verification_fee() view returns (uint256)', 'function verifyUpdate(bytes) payable returns (bytes, address)',
]);
const read = (address, functionName, args = []) => pub.readContract({ address, abi, functionName, args });

const FEEDS = [
  { key: 'cirBtcUsd', label: 'cirBTC/USD', feed: m.testnetMocks.MockFeedCirBtcUsd, quote: 0 },
  { key: 'cirBtcEur', label: 'cirBTC/EUR', feed: m.testnetMocks.MockFeedCirBtcEur, quote: PYTH_PRO_FEEDS.eurUsd },
];
for (const f of FEEDS) f.relay = m.pythProRelays?.[f.key] ?? null;

async function status() {
  for (const f of FEEDS) {
    const [, price, , updatedAt] = await read(f.feed, 'latestRoundData');
    const owner = getAddress(await read(f.feed, 'owner'));
    const holder = f.relay && owner === getAddress(f.relay) ? 'relay' : owner === getAddress(m.feedOwner.address) ? 'feed owner' : 'other';
    console.log(`${f.label.padEnd(11)} feed ${f.feed}  price ${Number(price) / 1e8}  updated ${new Date(Number(updatedAt) * 1000).toISOString()}  owner ${owner} (${holder})  relay ${f.relay ?? '-'}`);
  }
}

async function check() {
  const token = (process.env.PYTH_PRO_TOKEN || '').trim();
  const u = await fetchPythProUpdate([PYTH_PRO_FEEDS.btcUsd, PYTH_PRO_FEEDS.eurUsd], { token });
  const base = u.feeds.get(PYTH_PRO_FEEDS.btcUsd), quote = u.feeds.get(PYTH_PRO_FEEDS.eurUsd);
  const fee = await read(PYTH_PRO, 'verification_fee');
  const { result } = await pub.simulateContract({ address: PYTH_PRO, abi, functionName: 'verifyUpdate', args: [u.update], value: fee, account: m.feedOwner.address });
  console.log(`Pyth Pro update ${new Date(Number(u.timestampUs / 1000n)).toISOString()}  verified on chain, signer ${result[1]}, fee ${fee} wei`);
  console.log(`  cirBTC/USD ${Number(pythProPrice(base)) / 1e8}   cirBTC/EUR ${Number(pythProPrice(base, quote)) / 1e8}   EUR/USD updated ${new Date(Number(quote.updatedUs / 1000n)).toISOString()}`);
  return { u, fee };
}

function wallet() {
  const key = (process.env.FEED_OWNER_PRIVATE_KEY || '').trim();
  if (!/^(0x)?[0-9a-fA-F]{64}$/.test(key)) { console.error('FEED_OWNER_PRIVATE_KEY is missing or malformed'); process.exit(2); }
  const account = privateKeyToAccount(key.startsWith('0x') ? key : `0x${key}`);
  if (account.address !== getAddress(m.feedOwner.address)) { console.error(`this key is not the feed owner ${m.feedOwner.address}`); process.exit(2); }
  return { account, wal: createWalletClient({ account, chain, transport: http(RPC, { retryCount: 0 }) }) };
}

/** Sign once (gas = estimate + 20 %), send, re-send the same bytes on a transient RPC error, wait for success. */
async function send({ account, wal }, tx, label) {
  const prep = await wal.prepareTransactionRequest({ account, chain, ...tx });
  prep.gas = (prep.gas * 12n) / 10n;
  const raw = await wal.signTransaction(prep);
  const hash = keccak256(raw);
  for (let i = 0; ; i++) {
    try { await wal.request({ method: 'eth_sendRawTransaction', params: [raw] }); break; }
    catch (e) {
      const t = `${e.shortMessage || e.message} ${e.details || ''}`;
      if (/already known|known transaction/i.test(t)) break;
      if (i < 8 && /not supported|does not exist|timeout|fetch failed|50[234]|rate/i.test(t)) { await new Promise((r) => setTimeout(r, 1500 * (i + 1))); continue; }
      throw e;
    }
  }
  const r = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (r.status !== 'success') throw new Error(`${label} reverted: ${hash}`);
  console.log(`${label.padEnd(44)} ${hash}`);
  m.transactions?.push({ label, tx: hash, block: Number(r.blockNumber) });
  return r;
}

const plan = (line) => console.log(`${SEND ? '' : '[plan, nothing sent] '}${line}`);

if (cmd === 'status') await status();
if (cmd === 'check') await check();

if (cmd === 'deploy') {
  const art = JSON.parse(readFileSync(ARTIFACT, 'utf8'));
  const w = wallet();
  await check();
  for (const f of FEEDS) {
    if (f.relay && (await pub.getCode({ address: f.relay }))?.length > 2) { console.log(`${f.label} relay already deployed at ${f.relay}`); continue; }
    const args = [PYTH_PRO, f.feed, PYTH_PRO_FEEDS.btcUsd, f.quote, MAX_DELAY, f.quote ? MAX_QUOTE_AGE : 0n, w.account.address];
    plan(`deploy PythProFeedRelay for ${f.label}: feed ${f.feed}, base 1${f.quote ? `, quote ${f.quote}` : ''}, maxDelay ${MAX_DELAY} s${f.quote ? `, maxQuoteAge ${MAX_QUOTE_AGE} s` : ''}, owner ${w.account.address}`);
    if (!SEND) continue;
    const r = await send(w, { data: encodeDeployData({ abi: art.abi, bytecode: art.bytecode.object, args }) }, `deploy PythProFeedRelay ${f.label}`);
    f.relay = r.contractAddress;
  }
  for (const f of FEEDS) {
    if (!f.relay) { plan(`${f.label} feed owner -> its new relay`); continue; }
    if (getAddress(await read(f.relay, 'feed')) !== getAddress(f.feed)) { console.error(`${f.label}: relay ${f.relay} does not write ${f.feed}`); process.exit(2); }
    const owner = getAddress(await read(f.feed, 'owner'));
    if (owner === getAddress(f.relay)) { console.log(`${f.label} feed already owned by its relay`); continue; }
    if (owner !== w.account.address) { console.error(`${f.label} feed owner is ${owner}, not this key`); process.exit(2); }
    plan(`${f.label} feed owner -> relay ${f.relay}`);
    if (SEND) await send(w, { to: f.feed, data: encodeFunctionData({ abi, functionName: 'transferOwnership', args: [f.relay] }) }, `feed ${f.label} owner -> relay`);
  }
  if (SEND) {
    const { u, fee } = await check();
    for (const f of FEEDS) await send(w, { to: f.relay, value: fee, data: encodeFunctionData({ abi, functionName: 'relay', args: [u.update] }) }, `first relayed price ${f.label}`);
    m.pythProRelays = {
      note: 'PythProFeedRelay owns each mock feed and writes only prices signed by Pyth Pro (verified on chain by the Pyth Pro contract). Anyone may relay; keeper/feed-refresher.mjs does with MOCK_PRICE_SOURCE=pyth-pro. The owner (the feed owner wallet) can releaseFeed for a proof run.',
      pythPro: PYTH_PRO,
      feeds: { btcUsd: 'Crypto.BTC/USD (1)', eurUsd: 'FX.EUR/USD (327)' },
      maxDelaySec: Number(MAX_DELAY),
      maxQuoteAgeSec: Number(MAX_QUOTE_AGE),
      owner: w.account.address,
      cirBtcUsd: FEEDS[0].relay,
      cirBtcEur: FEEDS[1].relay,
      deployedAt: new Date().toISOString(),
    };
    writeFileSync(MANIFEST, JSON.stringify(m, null, 2) + '\n');
    console.log('manifest updated: pythProRelays');
    await status();
  }
}

if (cmd === 'release' || cmd === 'restore') {
  const w = wallet();
  for (const f of FEEDS) {
    if (!f.relay) { console.error('no relays in the manifest; run deploy first'); process.exit(2); }
    const owner = getAddress(await read(f.feed, 'owner'));
    if (cmd === 'release') {
      if (owner === w.account.address) { console.log(`${f.label} feed already with the feed owner`); continue; }
      // Two steps, 24 h apart: queue now (EXECUTE_RELEASE unset), then EXECUTE_RELEASE=1 after the delay.
      const execute = process.env.EXECUTE_RELEASE === '1';
      plan(`${f.label}: relay ${f.relay} ${execute ? 'releases' : 'queues the release of'} the feed to ${w.account.address}`);
      if (SEND) await send(w, { to: f.relay, data: encodeFunctionData({ abi, functionName: execute ? 'executeReleaseFeed' : 'queueReleaseFeed', args: [w.account.address] }) }, `${execute ? 'execute' : 'queue'} release ${f.label} feed`);
    } else {
      if (owner === getAddress(f.relay)) { console.log(`${f.label} feed already with its relay`); continue; }
      plan(`${f.label}: feed owner gives the feed back to relay ${f.relay}`);
      if (SEND) await send(w, { to: f.feed, data: encodeFunctionData({ abi, functionName: 'transferOwnership', args: [f.relay] }) }, `restore ${f.label} feed to relay`);
    }
  }
  if (SEND) writeFileSync(MANIFEST, JSON.stringify(m, null, 2) + '\n');
}
