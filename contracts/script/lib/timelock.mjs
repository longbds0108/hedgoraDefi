/**
 * Shared logic for the v5 timelock executors on Arc Testnet (chain 5042002): executeSetKeeper and executePriceSources.
 *
 * Every function takes a `client` with three methods, so the tests can drive it with a fake and no network:
 *   chainNow()        -> number, the latest block timestamp (chain time, the clock the contract uses)
 *   read(fn, args)    -> the result of a view function on the ProtectionManager
 *   send(fn, args)    -> { hash, status, blockNumber }. It simulates first and throws if the call would revert.
 *
 * Nothing here sends a transaction unless the caller asks for it (execute = true) and every item is ready.
 */
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createPublicClient, createWalletClient, defineChain, encodeFunctionData, getAddress, http, parseAbi } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

export const CHAIN_ID = 5042002;
const ICT_OFFSET_SEC = 7 * 3600;

export const MANAGER_ABI = parseAbi([
  'function executeSetKeeper(address keeper, bool allowed)',
  'function setKeeperOpId(address keeper, bool allowed) pure returns (bytes32)',
  'function isKeeper(address) view returns (bool)',
  'function executePriceSources(address adapter, address[] sources)',
  'function priceSourcesOpId(address adapter, address[] sources) pure returns (bytes32)',
  'function sourcesOf(address adapter) view returns (address[])',
  'function readyAt(bytes32 opId) view returns (uint256)',
  'function ADMIN_GRACE() view returns (uint256)',
  'function owner() view returns (address)',
]);

/** "2026-12-23 22:51:17 ICT". Vietnam time is UTC+7 all year. */
export function ictText(sec) {
  return new Date((sec + ICT_OFFSET_SEC) * 1000).toISOString().replace('T', ' ').slice(0, 19) + ' ICT';
}
/** "2026-12-23 09:24:54 UTC". */
export function utcText(sec) {
  return new Date(sec * 1000).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}

/**
 * Where one queued change stands at chain time `now`.
 *   not-queued: readyAt is 0 (never queued, or cancelled)
 *   waiting:    now < readyAt
 *   ready:      readyAt <= now <= readyAt + grace
 *   expired:    past readyAt + grace (the contract refuses it; it must be queued again by the owner)
 */
export function stateOf({ readyAt, now, grace }) {
  if (!readyAt) return { state: 'not-queued', readyAt: 0, secondsLeft: null };
  if (now < readyAt) return { state: 'waiting', readyAt, secondsLeft: readyAt - now };
  if (now > readyAt + grace) return { state: 'expired', readyAt, secondsLeft: null };
  return { state: 'ready', readyAt, secondsLeft: 0 };
}

/** The keeper change: executeSetKeeper(keeper, true), as queued by the v5 deploy. */
export function keeperItem(keeper) {
  const args = [getAddress(keeper), true];
  return { kind: 'keeper', label: `executeSetKeeper ${args[0]}`, fn: 'executeSetKeeper', args, opFn: 'setKeeperOpId', opArgs: args };
}

/**
 * One price-source change: executePriceSources(adapter, [primary, reference]), the list API of the v5 source. The Chainlink
 * slot is not in the list (checkSources rejects address 0). Carries the opId and the readyAt the manifest recorded.
 */
export function priceSourceItem(entry) {
  const sources = [getAddress(entry.primary), getAddress(entry.reference)];
  const args = [getAddress(entry.adapter), sources];
  return {
    kind: 'priceSources', label: `executePriceSources ${entry.market}`, fn: 'executePriceSources', args,
    opFn: 'priceSourcesOpId', opArgs: args, expectedOpId: entry.opId, expectedReadyAt: entry.readyAt,
  };
}

/**
 * Reads each item's opId and readyAt on chain. Throws if an opId differs from the manifest (the wrong change would run) or
 * if the readyAt differs from the manifest. Returns one row per item, in the given order.
 */
export async function inspect(client, items) {
  const now = await client.chainNow();
  const grace = Number(await client.read('ADMIN_GRACE'));
  const rows = [];
  for (const item of items) {
    const opId = await client.read(item.opFn, item.opArgs);
    if (item.expectedOpId && opId.toLowerCase() !== item.expectedOpId.toLowerCase()) {
      throw new Error(`${item.label}: opId on chain ${opId} differs from the manifest ${item.expectedOpId}. Nothing sent.`);
    }
    const readyAt = Number(await client.read('readyAt', [opId]));
    if (item.expectedReadyAt && readyAt !== item.expectedReadyAt) {
      throw new Error(`${item.label}: readyAt on chain ${readyAt} differs from the manifest ${item.expectedReadyAt}. Nothing sent.`);
    }
    rows.push({ item, opId, now, grace, ...stateOf({ readyAt, now, grace }) });
  }
  return rows;
}

/** The on-chain effect of an item, read back: isKeeper for the keeper, priceSources for a source change. */
export async function verifyItem(client, item) {
  if (item.kind === 'keeper') {
    return (await client.read('isKeeper', [item.args[0]])) === true;
  }
  const list = await client.read('sourcesOf', [item.args[0]]);
  const want = item.args[1];
  return list.length === want.length && list.every((a, i) => getAddress(a) === want[i]);
}

/**
 * Executes one ready item and checks its effect. Refuses (throws, sends nothing) unless the row is ready.
 * Returns { label, hash, blockNumber }.
 */
export async function executeItem(client, row) {
  const { item } = row;
  if (row.state !== 'ready') {
    if (row.state === 'waiting') {
      throw new Error(`${item.label}: not executable before ${utcText(row.readyAt)} = ${ictText(row.readyAt)}. Nothing sent.`);
    }
    throw new Error(`${item.label}: ${row.state} (readyAt ${utcText(row.readyAt)}). Nothing sent.`);
  }
  const r = await client.send(item.fn, item.args);
  if (r.status !== 'success') throw new Error(`${item.label}: transaction ${r.hash} reverted`);
  if (!(await verifyItem(client, item))) throw new Error(`${item.label}: transaction ${r.hash} succeeded but the state does not match`);
  return { label: item.label, hash: r.hash, blockNumber: r.blockNumber };
}

/**
 * All items in order, all or nothing. Dry-run (execute = false) returns the rows only. With execute = true it sends
 * nothing unless every item is ready, so a single early item stops the whole run before any transaction.
 * Returns { mode: 'dry-run' | 'not-ready' | 'done', rows, results }.
 */
export async function runAll(client, items, { execute }) {
  const rows = await inspect(client, items);
  if (!execute) return { mode: 'dry-run', rows, results: [] };
  const notReady = rows.filter((r) => r.state !== 'ready');
  if (notReady.length) return { mode: 'not-ready', rows, results: [] };
  const results = [];
  for (const row of rows) results.push(await executeItem(client, row));
  return { mode: 'done', rows, results };
}

/** A readable line for one row: label, state, readyAt in UTC and Vietnam time, and the seconds left when waiting. */
export function describeRow(row) {
  const when = row.readyAt ? `readyAt ${utcText(row.readyAt)} = ${ictText(row.readyAt)}` : 'not queued';
  const left = row.state === 'waiting' ? ` (${row.secondsLeft} s left)` : '';
  return `${row.item.label.padEnd(44)} ${row.state.padEnd(10)} ${when}${left}`;
}

/** Reads the owner key: DEPLOYER_KEY or DEPLOYER_PRIVATE_KEY, else DEPLOYER_PRIVATE_KEY in contracts/.env. Never printed. */
export function readOwnerAccount(contractsDir, env = process.env) {
  const raw = (env.DEPLOYER_KEY || env.DEPLOYER_PRIVATE_KEY || '').trim() || fromEnvFile(join(contractsDir, '.env'), 'DEPLOYER_PRIVATE_KEY');
  const key = raw.startsWith('0x') ? raw : `0x${raw}`;
  if (!/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error('the owner key is missing: set DEPLOYER_PRIVATE_KEY in contracts/.env, or DEPLOYER_KEY');
  return privateKeyToAccount(key);
}

function fromEnvFile(file, name) {
  if (!existsSync(file)) return '';
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && m[1] === name) return m[2].replace(/^['"]|['"]$/g, '');
  }
  return '';
}

/** The client over viem, for the ProtectionManager at `manager`. `account` is needed only to send. */
export function viemClient({ rpc, manager, account = null }) {
  const chain = defineChain({ id: CHAIN_ID, name: 'Arc Testnet', nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 }, rpcUrls: { default: { http: [rpc] } } });
  const pub = createPublicClient({ chain, transport: http(rpc, { retryCount: 3, timeout: 30_000 }) });
  const wal = account ? createWalletClient({ account, chain, transport: http(rpc, { retryCount: 0, timeout: 30_000 }) }) : null;
  const address = getAddress(manager);
  return {
    async chainNow() {
      return Number((await pub.getBlock({ blockTag: 'latest' })).timestamp);
    },
    async read(fn, args = []) {
      return pub.readContract({ address, abi: MANAGER_ABI, functionName: fn, args });
    },
    async send(fn, args) {
      if (!wal || !account) throw new Error('send needs the owner account');
      const data = encodeFunctionData({ abi: MANAGER_ABI, functionName: fn, args });
      // simulate first: a revert stops the run before anything is signed
      await pub.call({ account: account.address, to: address, data }).catch((e) => {
        throw new Error(`${fn} would revert: ${(e.shortMessage || e.message).split('\n')[0]}`);
      });
      const gas = (await pub.estimateGas({ account: account.address, to: address, data })) * 3n / 2n;
      const hash = await wal.sendTransaction({ account, chain, to: address, data, gas });
      const r = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
      return { hash, status: r.status, blockNumber: Number(r.blockNumber) };
    },
  };
}

export function loadManifest(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}
