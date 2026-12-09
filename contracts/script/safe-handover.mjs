#!/usr/bin/env node
/**
 * Plans moving ProtectionManager ownership to a Safe multisig. READ-ONLY: this script sends nothing, on any chain,
 * and never reads a private key. It prints what each side must sign; humans sign it in their own wallets.
 *
 *   RPC_URL=https://rpc.mainnet.arc.io   chain to read (default: Arc Testnet)
 *   MANAGER=0x...                        ProtectionManager to hand over
 *   SAFE=0x...                           the Safe that will own it (create it first: Safe app or Safe{Core} SDK)
 *   OUT=/path/batch.json                 optional: write the Safe Transaction Builder batch there
 *
 *   node script/safe-handover.mjs
 *
 * Steps it prepares (docs/ADMIN_AND_TRUST.md, "Handover to a multisig"):
 *   1. the current owner sends transferOwnership(SAFE)       -> calldata printed below
 *   2. the Safe signers execute acceptOwnership()            -> Transaction Builder batch (JSON)
 *   3. re-run this script: it reports owner() == SAFE and no pending owner
 * Ownable2Step means nothing changes until step 2, and a typo in step 1 can be overwritten by sending step 1 again.
 */
import { writeFileSync } from 'node:fs';
import { createPublicClient, encodeFunctionData, getAddress, http, parseAbi } from 'viem';

// Safe v1.4.1 canonical deployments. Bytecode hash checked equal on Arc Mainnet, Arc Testnet and Ethereum
// (eth_getCode, 2026-12-09; docs/SOURCES.md "Safe contracts on Arc").
const SAFE_SINGLETONS = {
  '0x41675c099f32341bf84bfc5382af534df5c7461a': 'Safe 1.4.1',
  '0x29fcb43b46531bca003ddc8fcb67ffe91900c762': 'SafeL2 1.4.1',
};
const ARC_MAINNET = 5042;

const RPC = process.env.RPC_URL || 'https://rpc.testnet.arc.io';
const need = (k) => {
  const v = (process.env[k] || '').trim();
  if (!v) { console.error(`${k} is required`); process.exit(2); }
  return getAddress(v);
};
const MANAGER = need('MANAGER');
const SAFE = need('SAFE');

const pub = createPublicClient({ transport: http(RPC, { retryCount: 3 }) });
const pmAbi = parseAbi([
  'function owner() view returns (address)', 'function pendingOwner() view returns (address)',
  'function transferOwnership(address)', 'function acceptOwnership()',
  'function paused() view returns (bool)', 'function ADMIN_DELAY() view returns (uint256)',
]);
const safeAbi = parseAbi([
  'function getOwners() view returns (address[])', 'function getThreshold() view returns (uint256)', 'function VERSION() view returns (string)',
]);

const chainId = await pub.getChainId();
const problems = [];
const [pmCode, safeCode] = await Promise.all([pub.getCode({ address: MANAGER }), pub.getCode({ address: SAFE })]);
if (!pmCode || pmCode === '0x') { console.error(`MANAGER ${MANAGER} has no code on chain ${chainId}`); process.exit(2); }
if (!safeCode || safeCode === '0x') { console.error(`SAFE ${SAFE} has no code on chain ${chainId}: create the Safe first`); process.exit(2); }

const r = (address, abi, functionName) => pub.readContract({ address, abi, functionName });
const [owner, pending, paused, delay] = await Promise.all([
  r(MANAGER, pmAbi, 'owner'), r(MANAGER, pmAbi, 'pendingOwner'), r(MANAGER, pmAbi, 'paused'),
  r(MANAGER, pmAbi, 'ADMIN_DELAY').catch(() => null), // null: a manager built before the timelock
]);
const [safeOwners, threshold, version, slot0] = await Promise.all([
  r(SAFE, safeAbi, 'getOwners'), r(SAFE, safeAbi, 'getThreshold'), r(SAFE, safeAbi, 'VERSION'),
  pub.getStorageAt({ address: SAFE, slot: '0x0' }),
]).catch((e) => {
  console.error(`SAFE ${SAFE} does not answer as a Safe proxy (getOwners / getThreshold / VERSION): ${e.shortMessage || e.message}`);
  process.exit(2);
});
const singleton = getAddress(`0x${slot0.slice(-40)}`);
const singletonName = SAFE_SINGLETONS[singleton.toLowerCase()];

if (threshold < 2n) problems.push(`Safe threshold is ${threshold}: a multisig needs at least 2 signatures`);
if (safeOwners.length < 3) problems.push(`Safe has ${safeOwners.length} owner(s): use at least 3 so one lost key does not lock the admin`);
if (!singletonName) problems.push(`Safe proxy points at ${singleton}, not a canonical Safe 1.4.1 singleton`);
if (safeOwners.map((a) => a.toLowerCase()).includes(owner.toLowerCase())) problems.push('the current single-key owner is also a Safe signer: replace it');
if (delay === null) problems.push('this ProtectionManager has no ADMIN_DELAY: it predates the 24-hour timelock (redeploy before a handover)');

const done = owner.toLowerCase() === SAFE.toLowerCase();
console.log(JSON.stringify({
  chainId, rpc: RPC, network: chainId === ARC_MAINNET ? 'Arc Mainnet' : chainId === 5042002 ? 'Arc Testnet' : 'other',
  manager: MANAGER, owner, pendingOwner: pending, paused, adminDelaySec: delay === null ? null : Number(delay),
  safe: { address: SAFE, version, singleton, singletonName: singletonName ?? null, owners: safeOwners, threshold: Number(threshold) },
  status: done ? 'done: the Safe owns ProtectionManager' : pending.toLowerCase() === SAFE.toLowerCase() ? 'step 2 pending: the Safe must call acceptOwnership()' : 'step 1 pending: the current owner must call transferOwnership(SAFE)',
  problems,
}, null, 2));
if (done) process.exit(problems.length ? 1 : 0);

// Step 1: for the current owner's wallet (any wallet UI that sends raw calldata, or cast send by the owner).
console.log('\nStep 1, sent by the current owner', owner);
console.log(JSON.stringify({ to: MANAGER, value: '0', data: encodeFunctionData({ abi: pmAbi, functionName: 'transferOwnership', args: [SAFE] }) }, null, 2));

// Step 2: Safe Transaction Builder batch (Safe app -> Apps -> Transaction Builder -> drag and drop this file).
const batch = {
  version: '1.0', chainId: String(chainId), createdAt: Date.now(),
  meta: { name: 'Hedgora: accept ProtectionManager ownership', description: `acceptOwnership() on ${MANAGER}. Execute only after step 1 (pendingOwner == this Safe).` },
  transactions: [{ to: MANAGER, value: '0', data: encodeFunctionData({ abi: pmAbi, functionName: 'acceptOwnership' }), contractMethod: null, contractInputsValues: null }],
};
if (process.env.OUT) { writeFileSync(process.env.OUT, JSON.stringify(batch, null, 2)); console.log(`\nStep 2 batch written to ${process.env.OUT}`); }
else console.log('\nStep 2, executed by the Safe (Transaction Builder batch):\n' + JSON.stringify(batch, null, 2));
if (problems.length) { console.error(`\n${problems.length} problem(s) above: fix them before step 1.`); process.exit(1); }
