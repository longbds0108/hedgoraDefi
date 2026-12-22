// Unit tests for script/lib/chronicle.mjs (the whitelist and redeploy scripts). No RPC: every client is a mock.
// Run: node --test script/test/chronicle-scripts.test.mjs   (from contracts/)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeFunctionData, getAddress, getContractAddress } from 'viem';
import {
  ADMIN_DELAY_SEC, CHRONICLE_FEEDS, MAX_FEED_AGE_SEC, SELF_KISSER, SELF_KISSER_ABI, buildRedeployPlan, formatWhitelistPlan,
  freshness, planWhitelist, sendWhitelistRows,
} from '../lib/chronicle.mjs';

const NOW = 1_797_922_014;
const EUR = CHRONICLE_FEEDS.find((f) => f.name === 'CIRBTC/EUR').address;
const ADAPTER = getAddress('0x00000000000000000000000000000000000000ad');
const DEPLOYER = getAddress('0xB154F7928c3C38b2e44AaED02b63ee47952228Be');
const MANIFEST = {
  chainId: 5042002,
  deployer: { address: DEPLOYER },
  core: { ProtectionManager: getAddress('0x477f454357B245A74FBae66b62D9d4CC671F65b2') },
  tokens: { cirBTC: { address: getAddress('0xf0C4a4CE82A5746AbAAd9425360Ab04fbBA432BF') }, EURC: { address: getAddress('0x89B50855Aa3bE2F677cD6303Cec089B5F319D72a') } },
  testnetMocks: {
    MockFeedCirBtcEur: getAddress('0x629B6C38b64Edf89b67A1AD23E4054Ca318028D5'),
    markets: [{
      key: 'cirbtc-eurc',
      market: getAddress('0xb7E3579dfc334cc1847CFDB698c05a056d998909'),
      adapter: getAddress('0xBc533482d459D28076BC4BAed5aC75B3186EdE45'),
      feed: getAddress('0x629B6C38b64Edf89b67A1AD23E4054Ca318028D5'),
    }],
  },
};

/**
 * A mock viem client. `feeds[address]` = { answer, updatedAt } for Chronicle reads; a feed in `reverting` throws.
 * `manager` = { v5: bool, maxOracleAge, maxDeviationBps } for the ProtectionManager reads.
 * Every method that could send is a spy, so a test can assert it was never called.
 */
function mockClient({ feeds = {}, reverting = new Set(), tolled = {}, manager = {}, nonce = 7 } = {}) {
  const sendTransaction = [];
  const writeContract = [];
  const sent = [];
  const m = {
    maxOracleAge: 3600n, maxDeviationBps: 200n, v5: false, ...manager,
  };
  const market = { lt: 800000000000000000n, feed: MANIFEST.testnetMocks.markets[0].feed, collateralToken: MANIFEST.tokens.cirBTC.address, debtToken: MANIFEST.tokens.EURC.address };
  const client = {
    sendTransaction,
    writeContract,
    sent,
    async getChainId() { return 5042002; },
    async getBlock() { return { timestamp: BigInt(NOW) }; },
    async getTransactionCount() { return nonce; },
    async waitForTransactionReceipt({ hash }) { sent.push(hash); return { status: feeds.__receipt ?? 'success' }; },
    async readContract({ address, functionName, args }) {
      const a = getAddress(address);
      if (functionName === 'latestRoundData') {
        if (reverting.has(a)) throw new Error('NotTolled(address)');
        const f = feeds[a];
        if (!f) throw new Error(`no mock feed ${a}`);
        return [1n, f.answer, 0n, BigInt(f.updatedAt), 1n];
      }
      if (functionName === 'tolled') return tolled[`${a}:${getAddress(args[0])}`] ?? false;
      if (functionName === 'lt') return market.lt;
      if (functionName === 'feed') return market.feed;
      if (functionName === 'collateralToken') return market.collateralToken;
      if (functionName === 'debtToken') return market.debtToken;
      if (functionName === 'market') return MANIFEST.testnetMocks.markets[0].market;
      if (functionName === 'isAdapter') return true;
      if (functionName === 'maxOracleAge') return m.maxOracleAge;
      if (functionName === 'maxDeviationBps') return m.maxDeviationBps;
      if (functionName === 'priceSources') {
        if (!m.v5) throw new Error('execution reverted (no such function on v4)');
        return [ADAPTER, MANIFEST.testnetMocks.MockFeedCirBtcEur];
      }
      throw new Error(`unexpected read ${functionName}`);
    },
  };
  return client;
}

const fresh = (answer = 46_000n * 10n ** 18n) => ({ answer, updatedAt: NOW - 600 });
const stale = (answer = 46_000n * 10n ** 18n) => ({ answer, updatedAt: NOW - 925_000 });

// ---- freshness rules (same as ChroniclePriceAdapter)

test('freshness: fresh under the limit, refused at and above it', () => {
  assert.equal(freshness({ answer: 1n, updatedAt: NOW - 3599, now: NOW }).fresh, true);
  assert.equal(freshness({ answer: 1n, updatedAt: NOW - MAX_FEED_AGE_SEC, now: NOW }).fresh, false);
  assert.match(freshness({ answer: 1n, updatedAt: NOW - 925_000, now: NOW }).reason, /stale: 925000 s old/);
});

test('freshness: refuses a zero or negative answer, a zero timestamp and a future timestamp', () => {
  assert.equal(freshness({ answer: 0n, updatedAt: NOW - 60, now: NOW }).fresh, false);
  assert.equal(freshness({ answer: -1n, updatedAt: NOW - 60, now: NOW }).fresh, false);
  assert.equal(freshness({ answer: 1n, updatedAt: 0, now: NOW }).reason, 'updatedAt is zero');
  assert.equal(freshness({ answer: 1n, updatedAt: NOW + 5, now: NOW }).reason, 'updatedAt is in the future');
});

// ---- whitelist plan and dry-run

test('plan: the four feeds, the transaction for each, and only fresh unlisted feeds are sent', async () => {
  const client = mockClient({ feeds: {
    [CHRONICLE_FEEDS[0].address]: stale(),
    [CHRONICLE_FEEDS[1].address]: stale(),
    [EUR]: fresh(),
    [CHRONICLE_FEEDS[3].address]: stale(),
  } });
  const rows = await planWhitelist({ client, adapter: ADAPTER, now: NOW });
  assert.equal(rows.length, 4);
  assert.deepEqual(rows.filter((r) => r.send).map((r) => r.name), ['CIRBTC/EUR']);
  const eur = rows.find((r) => r.name === 'CIRBTC/EUR');
  assert.equal(eur.to, SELF_KISSER);
  const decoded = decodeFunctionData({ abi: SELF_KISSER_ABI, data: eur.data });
  assert.equal(decoded.functionName, 'selfKiss');
  assert.deepEqual(decoded.args.map((x) => getAddress(x)), [EUR, ADAPTER], 'selfKiss(feed, adapter)');
});

test('plan: a feed that already whitelists the adapter is not sent again', async () => {
  const client = mockClient({ feeds: { [EUR]: fresh() }, tolled: { [`${EUR}:${ADAPTER}`]: true } });
  const rows = await planWhitelist({ client, adapter: ADAPTER, now: NOW });
  const eur = rows.find((r) => r.name === 'CIRBTC/EUR');
  assert.equal(eur.send, false);
  assert.equal(eur.reason, 'already whitelisted');
});

test('dry-run: prints the plan and never calls sendTransaction or writeContract', async () => {
  const client = mockClient({ feeds: { [EUR]: fresh(), [CHRONICLE_FEEDS[0].address]: stale() } });
  const rows = await planWhitelist({ client, adapter: ADAPTER, now: NOW });
  const text = formatWhitelistPlan(rows, { adapter: ADAPTER, send: false }).join('\n');
  assert.match(text, /DRY-RUN/);
  assert.match(text, /selfKiss\(oracle=/);
  assert.match(text, /REFUSED/);
  assert.match(text, /1 of 4 feeds would be whitelisted/);
  assert.equal(client.sendTransaction.length, 0);
  assert.equal(client.writeContract.length, 0);
  assert.equal(client.sent.length, 0);
});

test('plan: a feed that cannot be read is refused, not sent', async () => {
  const client = mockClient({ feeds: { [EUR]: fresh() }, reverting: new Set([CHRONICLE_FEEDS[0].address]) });
  const rows = await planWhitelist({ client, adapter: ADAPTER, now: NOW });
  const usd = rows.find((r) => r.name === 'CIRBTC/USD');
  assert.equal(usd.fresh, false);
  assert.equal(usd.send, false);
  assert.match(usd.reason, /read failed/);
});

// ---- the send path: refuses stale feeds, sends only fresh ones

test('send: a stale feed is refused and nothing is sent for it; the fresh one is sent once', async () => {
  const sends = [];
  const wallet = { async sendTransaction(req) { sends.push(req); return '0x' + 'ab'.repeat(32); } };
  const client = mockClient({ feeds: {
    [CHRONICLE_FEEDS[0].address]: stale(), [CHRONICLE_FEEDS[1].address]: stale(), [EUR]: fresh(), [CHRONICLE_FEEDS[3].address]: stale(),
  } });
  const results = await sendWhitelistRows({ client, wallet, adapter: ADAPTER, now: NOW });
  assert.equal(sends.length, 1, 'only the fresh feed gets a transaction');
  assert.equal(sends[0].to, SELF_KISSER);
  assert.equal(decodeFunctionData({ abi: SELF_KISSER_ABI, data: sends[0].data }).args[0].toLowerCase(), EUR.toLowerCase());
  assert.equal(results.find((r) => r.name === 'CIRBTC/USD').status, 'refused');
  assert.match(results.find((r) => r.name === 'CIRBTC/USD').reason, /stale/);
  assert.equal(results.find((r) => r.name === 'CIRBTC/EUR').status, 'sent');
});

test('send: when every feed is stale, the wallet is never called', async () => {
  let calls = 0;
  const wallet = { async sendTransaction() { calls++; return '0x'; } };
  const client = mockClient({ feeds: Object.fromEntries(CHRONICLE_FEEDS.map((f) => [f.address, stale()])) });
  const results = await sendWhitelistRows({ client, wallet, adapter: ADAPTER, now: NOW });
  assert.equal(calls, 0);
  assert.ok(results.every((r) => r.status === 'refused'));
});

test('send: a reverted receipt is reported as reverted', async () => {
  const wallet = { async sendTransaction() { return '0x' + '11'.repeat(32); } };
  const client = mockClient({ feeds: { [EUR]: fresh(), __receipt: 'reverted' } });
  const results = await sendWhitelistRows({ client, wallet, adapter: ADAPTER, now: NOW, feeds: [CHRONICLE_FEEDS[2]] });
  assert.equal(results[0].status, 'reverted');
});

// ---- redeploy plan (read-only)

test('redeploy plan on v4: names the old and expected addresses, the timelock and the blocker', async () => {
  const client = mockClient({ feeds: { [EUR]: fresh() }, manager: { v5: false }, nonce: 7 });
  const { lines, problems, predicted } = await buildRedeployPlan({ client, manifest: MANIFEST, deployer: DEPLOYER, managerAddress: MANIFEST.core.ProtectionManager, now: NOW });
  const text = lines.join('\n');
  assert.equal(predicted.adapter, getContractAddress({ from: DEPLOYER, nonce: 7n }));
  assert.equal(predicted.market, getContractAddress({ from: DEPLOYER, nonce: 8n }));
  assert.equal(predicted.lendingAdapter, getContractAddress({ from: DEPLOYER, nonce: 9n }));
  assert.match(text, /old market\s+0xb7E3/);
  assert.match(text, /old adapter\s+0xBc53/);
  assert.match(text, /queuePriceSources/);
  assert.match(text, new RegExp(`wait ${ADMIN_DELAY_SEC / 3600} h`));
  assert.match(text, /Verify after deploy/);
  assert.ok(problems.some((p) => /no priceSources/.test(p)), 'v4 manager is a blocker');
  assert.match(text, /BLOCKERS/);
});

test('redeploy plan on v5 with a fresh feed: no blockers, and the checklist includes the NotTolled check', async () => {
  const client = mockClient({ feeds: { [EUR]: fresh() }, manager: { v5: true } });
  const { lines, problems } = await buildRedeployPlan({ client, manifest: MANIFEST, deployer: DEPLOYER, managerAddress: MANIFEST.core.ProtectionManager, now: NOW });
  assert.deepEqual(problems, []);
  const text = lines.join('\n');
  assert.match(text, /No blockers found/);
  assert.match(text, /reverts NotTolled/);
  assert.match(text, /maxDeviationBps\(\) = 200/);
  assert.match(text, /CIRBTC\/EUR/, 'the EUR pair is CIRBTC/EUR, not EURC/USD');
  assert.doesNotMatch(text, /EURC\/USD/);
});

test('redeploy plan: a stale feed and a maxOracleAge above 1 hour are blockers', async () => {
  const client = mockClient({ feeds: { [EUR]: stale() }, manager: { v5: true, maxOracleAge: 86_400n } });
  const { problems } = await buildRedeployPlan({ client, manifest: MANIFEST, deployer: DEPLOYER, managerAddress: MANIFEST.core.ProtectionManager, now: NOW });
  assert.ok(problems.some((p) => /not fresh/.test(p)));
  assert.ok(problems.some((p) => /maxOracleAge is 86400/.test(p)));
});

test('redeploy plan: never sends', async () => {
  const client = mockClient({ feeds: { [EUR]: fresh() }, manager: { v5: true } });
  await buildRedeployPlan({ client, manifest: MANIFEST, deployer: DEPLOYER, managerAddress: MANIFEST.core.ProtectionManager, now: NOW });
  assert.equal(client.sendTransaction.length, 0);
  assert.equal(client.writeContract.length, 0);
  assert.equal(client.sent.length, 0);
});
