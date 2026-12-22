#!/usr/bin/env node
/**
 * Local test fixture only. Deploys a v4-shaped set of testnet mocks (tokens, two price feeds, four lending markets and
 * their adapters) to a LOCAL anvil with chain id 5042002, then writes a v4-shaped manifest. deploy-testnet-v5.mjs can
 * then be rehearsed with SOURCE_MANIFEST pointing at that file. It refuses any RPC that is not localhost, so it cannot
 * touch Arc Testnet.
 *
 *   anvil --chain-id 5042002 --port 8547 &
 *   ANVIL_PRIVATE_KEY=0x... FIXTURE_KEEPER_ADDRESS=0x... node script/anvil-fixture-v4.mjs /tmp/fixture-v4.json
 *
 * The key is read from the environment only and is never printed or written.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicClient, createWalletClient, defineChain, encodeDeployData, getAddress, http, parseEther } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

const here = dirname(fileURLToPath(import.meta.url));
const OUT = join(here, '..', 'out');
const dest = process.argv[2];
if (!dest) { console.error('usage: node script/anvil-fixture-v4.mjs <output manifest path>'); process.exit(2); }
const RPC = (process.env.ARC_RPC_URL || 'http://127.0.0.1:8547').trim();
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(RPC)) {
  console.error(`Refusing: RPC ${RPC} is not localhost. This fixture only runs on a local anvil.`);
  process.exit(2);
}
const keyText = (process.env.ANVIL_PRIVATE_KEY || '').trim();
if (!/^(0x)?[0-9a-fA-F]{64}$/.test(keyText)) { console.error('Set ANVIL_PRIVATE_KEY (local anvil key).'); process.exit(2); }
const keeper = getAddress(process.env.FIXTURE_KEEPER_ADDRESS || '');

const account = privateKeyToAccount(keyText.startsWith('0x') ? keyText : `0x${keyText}`);
const chain = defineChain({ id: 5042002, name: 'anvil fixture', nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const pub = createPublicClient({ chain, transport: http(RPC) });
const wal = createWalletClient({ account, chain, transport: http(RPC) });
if ((await pub.getChainId()) !== 5042002) { console.error('anvil must run with --chain-id 5042002'); process.exit(2); }

const art = (name) => JSON.parse(readFileSync(join(OUT, `${name}.sol`, `${name}.json`), 'utf8'));
async function deploy(name, args = []) {
  const a = art(name);
  const hash = await wal.sendTransaction({ data: encodeDeployData({ abi: a.abi, bytecode: a.bytecode.object, args }) });
  const r = await pub.waitForTransactionReceipt({ hash });
  if (r.status !== 'success') throw new Error(`deploy ${name} reverted`);
  return getAddress(r.contractAddress);
}

const tokens = {
  USDC: { address: await deploy('MockERC20', ['USD Coin (fixture)', 'USDC', 6]), decimals: 6 },
  EURC: { address: await deploy('MockERC20', ['Euro Coin (fixture)', 'EURC', 6]), decimals: 6 },
  cirBTC: { address: await deploy('MockERC20', ['cirBTC (fixture)', 'cirBTC', 8]), decimals: 8 },
};
const mcirBTC = await deploy('MockERC20', ['mcirBTC (fixture)', 'mcirBTC', 8]);
const feedUsd = await deploy('MockPriceFeed', [8, 80000n * 10n ** 8n]);
const feedEur = await deploy('MockPriceFeed', [8, 74000n * 10n ** 8n]);
const LT = parseEther('0.86');
const specs = [
  ['cirbtc-usdc', 'cirBTC', tokens.cirBTC.address, 'USDC', tokens.USDC.address, feedUsd],
  ['cirbtc-eurc', 'cirBTC', tokens.cirBTC.address, 'EURC', tokens.EURC.address, feedEur],
  ['mock-usdc', 'mcirBTC', mcirBTC, 'USDC', tokens.USDC.address, feedUsd],
  ['mock-eurc', 'mcirBTC', mcirBTC, 'EURC', tokens.EURC.address, feedEur],
];
const markets = [];
for (const [key, col, colAddr, debt, debtAddr, feed] of specs) {
  const market = await deploy('MockLendingMarket', [colAddr, debtAddr, feed, LT]);
  const adapter = await deploy('MockLendingAdapter', [market]);
  markets.push({ key, collateral: col, collateralAddress: colAddr, debt, market, adapter, feed });
}

const zero = '0x0000000000000000000000000000000000000000';
const manifest = {
  version: 4,
  network: 'anvil-fixture',
  chainId: 5042002,
  fixture: 'LOCAL ONLY. Not Arc Testnet. Written by script/anvil-fixture-v4.mjs.',
  keeper: { address: keeper, allowlisted: true },
  feedOwner: { address: account.address, note: 'fixture' },
  execution: 'fixture',
  core: { ProtectionManager: zero, ReserveVault: zero, RepayExecutor: zero },
  tokens: {
    USDC: { address: tokens.USDC.address, decimals: 6 },
    EURC: { address: tokens.EURC.address, decimals: 6 },
    cirBTC: { address: tokens.cirBTC.address, decimals: 8 },
  },
  testnetMocks: { markets },
  pythProRelays: { note: 'fixture: none' },
  notDeployed: {},
};
writeFileSync(dest, JSON.stringify(manifest, null, 2) + '\n');
console.log(`fixture v4 manifest written: ${dest} (${markets.length} markets, local anvil only)`);
