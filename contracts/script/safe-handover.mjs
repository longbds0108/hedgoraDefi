#!/usr/bin/env node
/**
 * Plans the handover of the two Hedgora owner roles to Safe multisigs. DRY-RUN ONLY: this script sends nothing, on any
 * chain, never reads a private key, and has no --send option. It prints what each side must sign; humans sign in their
 * own wallets.
 *
 * Two roles, two Safes (they must differ):
 *   admin      ProtectionManager.owner(). Ownable2Step: step 1 transferOwnership(SAFE), step 2 acceptOwnership() by the Safe.
 *   feedOwner  each PythProFeedRelay.owner(). Plain Ownable: ONE step, transferOwnership(FEED_SAFE). There is no accept,
 *              so a wrong address cannot be taken back. Check the address twice before the owner sends it.
 *
 *   RPC_URL=https://rpc.testnet.arc.io   chain to read (default: Arc Testnet)
 *   MANAGER=0x...                        ProtectionManager (admin role)
 *   SAFE=0x...                           admin Safe
 *   FEED_RELAYS=0x...,0x...              optional: PythProFeedRelay addresses (feedOwner role)
 *   FEED_SAFE=0x...                      feed Safe; required with FEED_RELAYS; must differ from SAFE
 *   OUT=/path/batch.json                 optional: write the admin Safe Transaction Builder batch there
 *
 *   node script/safe-handover.mjs
 *
 * Steps (docs/ADMIN_AND_TRUST.md, "Handover to a multisig"):
 *   1. the current admin owner sends transferOwnership(SAFE)       -> calldata printed
 *   2. the admin Safe signers execute acceptOwnership()             -> Transaction Builder batch (JSON)
 *   3. the current relay owner sends transferOwnership(FEED_SAFE)   -> calldata printed, one per relay
 *   4. re-run this script: every line of the checklist must hold
 * Ownable2Step means nothing changes on the admin role until step 2. A typo in step 1 can be overwritten by sending step 1 again.
 * Step 3 has no such undo: confirm FEED_SAFE is a Safe you control before sending it.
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
const FEED_SAFE = (process.env.FEED_SAFE || '').trim() ? need('FEED_SAFE') : null;
const RELAYS = (process.env.FEED_RELAYS || '').split(',').map((s) => s.trim()).filter(Boolean).map((a) => getAddress(a));

const pub = createPublicClient({ transport: http(RPC, { retryCount: 3 }) });
const pmAbi = parseAbi([
  'function owner() view returns (address)', 'function pendingOwner() view returns (address)',
  'function transferOwnership(address)', 'function acceptOwnership()',
  'function paused() view returns (bool)', 'function ADMIN_DELAY() view returns (uint256)',
]);
const feedAbi = parseAbi(['function owner() view returns (address)', 'function transferOwnership(address)']);
const safeAbi = parseAbi([
  'function getOwners() view returns (address[])', 'function getThreshold() view returns (uint256)', 'function VERSION() view returns (string)',
]);

const CHECKLIST = [
  'ProtectionManager.owner() is the admin Safe and pendingOwner() is zero',
  'admin Safe: threshold 2 or more, 3 or more owners, no owner is the deployer or a single-key wallet',
  'each PythProFeedRelay.owner() is the feed Safe (one step: confirm the address before sending)',
  'the feed Safe and the admin Safe are different Safes with different signers',
  'isKeeper() is true for the keeper; no queued admin change is left unexecuted (AdminChangeQueued without AdminChangeExecuted or AdminChangeCancelled)',
  'pause and unpause were rehearsed by the admin Safe on testnet (pause never blocks execute, revoke or withdraw)',
  'queueReleaseFeed / executeReleaseFeed were not used on mainnet relays (they are 24 h timelocked and only for testnet)',
];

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

// feedOwner role: its own Safe, and not the admin Safe
if (RELAYS.length && !FEED_SAFE) problems.push('FEED_SAFE is required when FEED_RELAYS is set: the feed owner is a second Safe');
if (FEED_SAFE && FEED_SAFE.toLowerCase() === SAFE.toLowerCase()) problems.push('FEED_SAFE equals SAFE: admin and feedOwner must be separate Safes');
let feedSafeInfo = null;
if (FEED_SAFE) {
  const code = await pub.getCode({ address: FEED_SAFE });
  if (!code || code === '0x') problems.push(`FEED_SAFE ${FEED_SAFE} has no code on chain ${chainId}: create it first`);
  else {
    const [fo, ft] = await Promise.all([r(FEED_SAFE, safeAbi, 'getOwners').catch(() => []), r(FEED_SAFE, safeAbi, 'getThreshold').catch(() => 0n)]);
    feedSafeInfo = { address: FEED_SAFE, owners: fo, threshold: Number(ft) };
    if (ft < 2n) problems.push(`FEED_SAFE threshold is ${ft}: a multisig needs at least 2 signatures`);
    if (fo.map((a) => a.toLowerCase()).includes(owner.toLowerCase())) problems.push('the admin key is also a feed Safe signer: the roles must not share signers');
  }
}
const relayRows = [];
for (const relay of RELAYS) {
  const ro = await r(relay, feedAbi, 'owner').then((a) => getAddress(a), () => null);
  if (!ro) { problems.push(`relay ${relay} owner() cannot be read`); continue; }
  relayRows.push({ relay, owner: ro, done: FEED_SAFE !== null && ro.toLowerCase() === FEED_SAFE.toLowerCase() });
}

const adminDone = owner.toLowerCase() === SAFE.toLowerCase();
const feedsDone = relayRows.every((x) => x.done);
console.log(JSON.stringify({
  chainId, rpc: RPC, network: chainId === ARC_MAINNET ? 'Arc Mainnet' : chainId === 5042002 ? 'Arc Testnet' : 'other',
  manager: MANAGER, admin: { owner, pendingOwner: pending, adminSafe: SAFE, adminDone },
  paused, adminDelaySec: delay === null ? null : Number(delay),
  safe: { address: SAFE, version, singleton, singletonName: singletonName ?? null, owners: safeOwners, threshold: Number(threshold) },
  feedOwner: { feedSafe: feedSafeInfo, relays: relayRows, feedsDone },
  status: adminDone ? 'admin: done, the Safe owns ProtectionManager' : pending.toLowerCase() === SAFE.toLowerCase() ? 'admin step 2 pending: the Safe must call acceptOwnership()' : 'admin step 1 pending: the current owner must call transferOwnership(SAFE)',
  problems,
  checklist: CHECKLIST,
}, null, 2));
if (adminDone && feedsDone) process.exit(problems.length ? 1 : 0);

if (!adminDone) {
  // admin step 1: the current owner's wallet
  console.log('\nAdmin step 1, sent by the current owner', owner);
  console.log(JSON.stringify({ to: MANAGER, value: '0', data: encodeFunctionData({ abi: pmAbi, functionName: 'transferOwnership', args: [SAFE] }) }, null, 2));
  // admin step 2: Safe Transaction Builder batch (Safe app -> Apps -> Transaction Builder -> drag and drop this file)
  const batch = {
    version: '1.0', chainId: String(chainId), createdAt: Date.now(),
    meta: { name: 'Hedgora: accept ProtectionManager ownership', description: `acceptOwnership() on ${MANAGER}. Execute only after step 1 (pendingOwner == this Safe).` },
    transactions: [{ to: MANAGER, value: '0', data: encodeFunctionData({ abi: pmAbi, functionName: 'acceptOwnership' }), contractMethod: null, contractInputsValues: null }],
  };
  if (process.env.OUT) { writeFileSync(process.env.OUT, JSON.stringify(batch, null, 2)); console.log(`\nAdmin step 2 batch written to ${process.env.OUT}`); }
  else console.log('\nAdmin step 2, executed by the admin Safe (Transaction Builder batch):\n' + JSON.stringify(batch, null, 2));
}

// feedOwner step: one transaction per relay, from the relay's current owner. Ownable: no accept, no undo.
for (const row of relayRows.filter((x) => !x.done)) {
  console.log(`\nFeed step for ${row.relay}, sent by its current owner ${row.owner} (ONE step: double-check FEED_SAFE)`);
  console.log(JSON.stringify({ to: row.relay, value: '0', data: encodeFunctionData({ abi: feedAbi, functionName: 'transferOwnership', args: [FEED_SAFE] }) }, null, 2));
}

console.log('\nVerify checklist: run this script again after the steps; every line must hold before the handover is done:');
for (const line of CHECKLIST) console.log(`  [ ] ${line}`);
if (problems.length) { console.error(`\n${problems.length} problem(s) above: fix them before any step.`); process.exit(1); }
