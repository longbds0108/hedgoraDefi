/**
 * Shared helpers for the v3 proof and benchmark scripts (Arc Testnet only).
 * - Keys come from keeper/.env and contracts/.env (git-ignored) or the environment. They are never printed or written.
 * - ABIs come from the Foundry build (contracts/out), so run `forge build` in contracts/ first.
 * - Every write is simulated first and waits for its receipt; a reverted receipt throws.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicClient, createWalletClient, defineChain, formatUnits, http, parseEventLogs } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

const here = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(here, '..');
export const manifest = JSON.parse(readFileSync(resolve(ROOT, 'contracts', 'deployments', 'arc-testnet.json'), 'utf8'));

const envFiles = [resolve(ROOT, 'keeper', '.env'), resolve(ROOT, 'contracts', '.env')];
const fileEnv = {};
for (const f of envFiles) {
  let text = '';
  try { text = readFileSync(f, 'utf8'); } catch { continue; }
  for (const line of text.split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in fileEnv)) fileEnv[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
/** A private key by variable name, from the environment or the git-ignored .env files. Throws without printing it. */
export function keyFor(name) {
  const raw = (process.env[name] ?? fileEnv[name] ?? '').trim();
  const k = raw.startsWith('0x') ? raw : `0x${raw}`;
  if (!/^0x[0-9a-fA-F]{64}$/.test(k)) throw new Error(`${name} is missing (keeper/.env or contracts/.env); stopping.`);
  return k;
}

export const RPC = (process.env.ARC_RPC_URL ?? 'https://rpc.testnet.arc.io').trim();
export const chain = defineChain({ id: 5042002, name: 'Arc Testnet', nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
export const pub = createPublicClient({ chain, transport: http(RPC, { timeout: 30_000, retryCount: 3 }) });
export async function assertArcTestnet() {
  if ((await pub.getChainId()) !== 5042002) throw new Error('Refusing to run: not Arc Testnet (chain id 5042002).');
}

const artifact = (name) => JSON.parse(readFileSync(resolve(ROOT, 'contracts', 'out', `${name}.sol`, `${name}.json`), 'utf8')).abi;
export const abi = {
  manager: artifact('ProtectionManager'),
  market: artifact('MockLendingMarket'),
  adapter: artifact('MockLendingAdapter'),
  feed: artifact('MockPriceFeed'),
  erc20: artifact('MockERC20'),
  vault: artifact('ReserveVault'),
};
export const permitAbi = [
  { type: 'function', name: 'nonces', stateMutability: 'view', inputs: [{ type: 'address' }], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'name', stateMutability: 'view', inputs: [], outputs: [{ type: 'string' }] },
  { type: 'function', name: 'version', stateMutability: 'view', inputs: [], outputs: [{ type: 'string' }] },
];

export const PM = manifest.core.ProtectionManager;
export const VAULT = manifest.core.ReserveVault;
export const TOKENS = {
  USDC: { address: manifest.tokens.USDC.address, decimals: 6 },
  EURC: { address: manifest.tokens.EURC.address, decimals: 6 },
  cirBTC: { address: manifest.tokens.cirBTC.address, decimals: 8 },
  mcirBTC: { address: manifest.testnetMocks.MockCirBTC, decimals: 8 },
};
export const MARKETS = Object.fromEntries(manifest.testnetMocks.markets.map((m) => [m.key, m]));
export const FEEDS = { USD: manifest.testnetMocks.MockFeedCirBtcUsd, EUR: manifest.testnetMocks.MockFeedCirBtcEur };
export const feedFor = (marketKey) => (MARKETS[marketKey].debt === 'USDC' ? FEEDS.USD : FEEDS.EUR);
export const WAD = 10n ** 18n;
export const EXPLORER = 'https://explorer.testnet.arc.io';

export function wallet(name) {
  const account = privateKeyToAccount(keyFor(name));
  return { name, account, address: account.address, client: createWalletClient({ account, chain, transport: http(RPC, { timeout: 30_000, retryCount: 0 }) }) };
}

export const read = (address, contractAbi, functionName, args = [], blockNumber) =>
  pub.readContract({ address, abi: contractAbi, functionName, args, ...(blockNumber !== undefined ? { blockNumber } : {}) });

/** Simulate, send, wait. Returns { hash, receipt, block } and throws on a reverted receipt. */
export async function send(w, address, contractAbi, functionName, args = [], label = functionName) {
  const { request } = await pub.simulateContract({ account: w.account, address, abi: contractAbi, functionName, args });
  // Arc estimates can come out a few hundred gas short (a borrow paying native USDC ran out at 121,588 of 121,873):
  // send with estimate + 20 %, as the web app does. Only the limit changes; gas used is what the receipt shows.
  const gas = (await pub.estimateContractGas({ account: w.account, address, abi: contractAbi, functionName, args })) * 12n / 10n;
  // The public RPC sometimes answers eth_sendRawTransaction with "method does not exist": nothing was sent, so
  // retrying is safe (same nonce, same request): up to 7 more tries, 3, 6, 9 then 10 s apart (outages of 20 s were seen).
  let hash;
  for (let attempt = 0; ; attempt++) {
    try { hash = await w.client.writeContract({ ...request, gas }); break; } catch (e) {
      if (attempt >= 7 || !/eth_sendRawTransaction" does not exist/.test(e.shortMessage ?? e.message ?? '')) throw e;
      await sleep(Math.min(3000 * (attempt + 1), 10_000));
    }
  }
  const receipt = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (receipt.status !== 'success') throw new Error(`${label} reverted: ${hash}`);
  const block = await pub.getBlock({ blockNumber: receipt.blockNumber });
  console.log(JSON.stringify({ step: label, from: w.address, hash, block: receipt.blockNumber.toString(), status: receipt.status }));
  return { hash, receipt, block: { number: receipt.blockNumber, time: Number(block.timestamp) } };
}

export const events = (receipt, contractAbi, eventName) => parseEventLogs({ abi: contractAbi, logs: receipt.logs, eventName });
export const fmt = (x, d, dp = 6) => Number(formatUnits(x, d)).toFixed(dp);
export const hfOf = (s) => (s.debt === 0n ? null : (s.collateralValue * s.lt) / s.debt);
export const iso = (t) => new Date(t * 1000).toISOString();
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
export const json = (v) => JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? x.toString() : x), 2);

/** Waits for ProtectionExecuted(id) from `fromBlock`; returns { log, receipt, block } or null after timeoutMs. */
export async function waitExecuted(id, fromBlock, timeoutMs = 180_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const latest = await pub.getBlockNumber();
    const logs = await pub.getContractEvents({ address: PM, abi: abi.manager, eventName: 'ProtectionExecuted', args: { id }, fromBlock, toBlock: latest }).catch(() => []);
    if (logs.length) {
      const log = logs[0];
      const receipt = await pub.getTransactionReceipt({ hash: log.transactionHash });
      const b = await pub.getBlock({ blockNumber: log.blockNumber });
      return { log, receipt, block: { number: log.blockNumber, time: Number(b.timestamp) } };
    }
    await sleep(1000);
  }
  return null;
}
