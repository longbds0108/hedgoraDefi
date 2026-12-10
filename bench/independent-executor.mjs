#!/usr/bin/env node
/**
 * Small permissionless executor used only for the stopped-keeper benchmark phase.
 * On a v3 manager it passes the policy version read in the same Multicall3 snapshot as the quote
 * (executeProtection(id, expectedVersion)); on v2 it calls executeProtection(id).
 */
import { createPublicClient, createWalletClient, defineChain, http, parseAbi, webSocket } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

const val = (key, fallback = '') => (process.env[key] ?? fallback).trim();
const rpc = val('ARC_RPC_URL', 'https://rpc.testnet.arc.io');
const ws = val('ARC_WS_URL', rpc.replace(/^https:/, 'wss:').replace(/^http:/, 'ws:'));
const manager = val('PROTECTION_MANAGER', '0x477f454357B245A74FBae66b62D9d4CC671F65b2');
const key = val('BENCH_EXECUTOR_PRIVATE_KEY');
const ids = val('BENCH_POLICY_IDS').split(',').map((s) => s.trim()).filter(Boolean).map(BigInt);
if (!/^0x[0-9a-fA-F]{64}$/.test(key) || ids.length !== 1) throw new Error('Set BENCH_EXECUTOR_PRIVATE_KEY and one BENCH_POLICY_IDS id.');
const account = privateKeyToAccount(key);
const id = ids[0];
const abi = parseAbi([
  'function quote(uint256 id) view returns ((uint8 skip, uint256 hf, uint256 debt, uint256 desired, uint256 amount, uint256 tip))',
  'function policy(uint256 id) view returns ((address owner, address token, uint8 status, uint32 version, uint64 lastExecutedAt, uint64 spentDay, uint256 spentToday, (address adapter, bytes32 positionId, uint256 trigger, uint256 target, uint256 maxPerExecution, uint256 dailyLimit, uint32 cooldown, uint64 expiry, uint16 tipBps, uint256 tipMax, bool keeperOnly) params))',
  'function ADMIN_DELAY() view returns (uint256)',
  'function executeProtection(uint256 id, uint32 expectedVersion) returns (uint256 amount)',
  'function executeProtection(uint256 id) returns (uint256 amount)',
  'event ProtectionExecuted(uint256 indexed id, address indexed keeper, address indexed token, uint256 amount, uint256 hfBefore, uint256 hfAfter, uint256 debtBefore, uint256 debtAfter, uint256 tip)',
]);
// Multicall3 (code checked on Arc Testnet, 2026-12-09): quote and version are read in one call at one block.
const chain = defineChain({ id: 5042002, name: 'Arc Testnet', nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 }, rpcUrls: { default: { http: [rpc], webSocket: [ws] } },
  contracts: { multicall3: { address: '0xcA11bde05977b3631167028862bE2a173976CA11' } } });
const pub = createPublicClient({ chain, transport: http(rpc) });
const wallet = createWalletClient({ account, chain, transport: http(rpc) });
const emit = (msg, data = {}) => console.log(JSON.stringify({ at: new Date().toISOString(), msg, id: id.toString(), executor: account.address, ...data }, (_, v) => typeof v === 'bigint' ? v.toString() : v));
if (await pub.getChainId() !== 5042002) throw new Error('Refusing non-Arc-Testnet execution.');
// v3 (timelock and expectedVersion ship together) exposes ADMIN_DELAY(); v2 does not.
const versioned = await pub.readContract({ address: manager, abi, functionName: 'ADMIN_DELAY' }).then(() => true, () => false);
emit('independent executor started', { interface: versioned ? 'v3+: executeProtection(id, expectedVersion)' : 'v2: executeProtection(id)' });
let stopped = false;
// Exit on a stop signal: the driver waits for this process to end, and an open block subscription would keep it alive
// (on 2026-12-10 another executor won the race, this one kept watching and the driver waited 24 minutes).
process.on('SIGINT', () => { stopped = true; process.exit(0); });
process.on('SIGTERM', () => { stopped = true; process.exit(0); });
let busy = false;
const tryExecute = async (blockNumber) => {
  if (busy || stopped) return;
  busy = true;
  try {
    // quote and version from one block: the execution runs only on the terms that were quoted
    const [q, pol] = await pub.multicall({ allowFailure: false, blockNumber, contracts: [
      { address: manager, abi, functionName: 'quote', args: [id] },
      { address: manager, abi, functionName: 'policy', args: [id] },
    ] });
    if (q.skip !== 0) return;
    const args = versioned ? [id, pol.version] : [id];
    const { request } = await pub.simulateContract({ account, address: manager, abi, functionName: 'executeProtection', args });
    // estimate + 20 %: Arc estimates can fall a few hundred gas short (seen on borrow and setPrice)
    const gas = (await pub.estimateContractGas({ account, address: manager, abi, functionName: 'executeProtection', args })) * 12n / 10n;
    const hash = await wallet.writeContract({ ...request, gas });
    emit('execution sent', { txHash: hash, quotedAmount: q.amount.toString(), quotedTip: q.tip.toString(), version: pol.version, block: blockNumber.toString() });
    const receipt = await pub.waitForTransactionReceipt({ hash, timeout: 60000 });
    const logs = await pub.getContractEvents({ address: manager, abi, eventName: 'ProtectionExecuted', fromBlock: receipt.blockNumber, toBlock: receipt.blockNumber });
    const event = logs.find((l) => l.transactionHash === hash);
    emit('execution receipt', { txHash: hash, status: receipt.status, block: receipt.blockNumber.toString(), tip: event?.args.tip?.toString() ?? null, amount: event?.args.amount?.toString() ?? null });
    if (receipt.status === 'success') process.exit(0);
    process.exit(1);
  } catch (e) { emit('execution attempt failed', { block: blockNumber.toString(), error: e.shortMessage ?? e.message }); }
  finally { busy = false; }
};
try {
  const sub = createPublicClient({ chain, transport: webSocket(ws, { retryCount: 0, keepAlive: true }) });
  await sub.getBlockNumber();
  sub.watchBlocks({ emitOnBegin: true, onBlock: (b) => void tryExecute(b.number), onError: (e) => { emit('websocket failed; polling fallback', { error: e.shortMessage ?? e.message }); void poll(); } });
} catch (e) { emit('websocket unavailable; polling fallback', { error: e.shortMessage ?? e.message }); void poll(); }
async function poll() {
  let last = 0n;
  while (!stopped) {
    try { const n = await pub.getBlockNumber(); if (n > last) { last = n; await tryExecute(n); } } catch (e) { emit('poll failed', { error: e.shortMessage ?? e.message }); }
    await new Promise((r) => setTimeout(r, 1000));
  }
}
while (!stopped) await new Promise((r) => setTimeout(r, 500));
