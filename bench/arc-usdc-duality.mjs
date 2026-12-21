#!/usr/bin/env node
/**
 * Arc USDC duality probes (v5 1.6 part B). ARC TESTNET ONLY (chain id 5042002).
 * Purpose: check how native USDC (18 decimals, address.balance, msg.value) and the ERC-20 view (6 decimals,
 * 0x3600…0000) behave on Arc, and whether a contract's receive() runs in each case. Findings go to
 * docs/ARC_USDC_DUALITY.md. Probes only; no protocol contract is touched.
 *
 *   node arc-usdc-duality.mjs             dry-run: simulate what can be simulated, send nothing (default)
 *   node arc-usdc-duality.mjs --execute   send the transactions. Only with this flag.
 *
 * Environment:
 *   BENCH_PRIVATE_KEY   sending wallet (0x + 64 hex). Read from the environment only. Never printed, never written.
 *   ARC_RPC_URL         default https://rpc.testnet.arc.io
 *   BENCH_MAX_USDC      cap on the value this run moves, in whole USDC (default 20). Gas is not counted.
 *
 * Probes:
 *   a   ERC-20 transfer of 1 base unit into a receive()-logging contract: does receive() run?
 *   a'  the same into a contract whose receive() always reverts: does the transfer succeed?
 *   b1  native 1e12 wei with a 2,300-gas limit: does receive() run?
 *   b2  native 1e12 wei with all gas: does receive() run?
 *   c1  native 0.5e12 wei (half a base unit): does balanceOf change? (expected: floor, so no)
 *   c2  native 1.5e12 wei: does balanceOf change by 1 (floor)?
 *   d   forced native send: SELFDESTRUCT in the creation transaction, 1e12 wei. Bypasses receive()?
 *   e   native 1e12 wei to the always-reverting receive(): refused? (simulation only, nothing sent)
 *
 * Not in this script: the vault and policy path (deposit, withdraw, createPolicy, executeProtection,
 * executeProtectionWithPrice, payTip, revoke). That needs the v5 addresses (Part C).
 *
 * Output: bench/results/<UTC date>/arc-usdc-duality.md. A dry-run report says that nothing was sent.
 */
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createPublicClient, createWalletClient, defineChain, encodeFunctionData, formatEther, http, parseAbi,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(here, '..');
const EXECUTE = process.argv.includes('--execute');
const CHAIN_ID = 5042002;
const RPC = (process.env.ARC_RPC_URL ?? 'https://rpc.testnet.arc.io').trim();
const EXPLORER = 'https://explorer.testnet.arc.io/tx/';
const USDC = '0x3600000000000000000000000000000000000000';
const SCALE = 10n ** 12n; // native wei per ERC-20 base unit
const DEAD = '0x000000000000000000000000000000000000dEaD';

const maxUsdc = (process.env.BENCH_MAX_USDC ?? '20').trim();
if (!/^\d+$/.test(maxUsdc)) throw new Error('BENCH_MAX_USDC must be a whole number of USDC.');
const MAX_NATIVE = BigInt(maxUsdc) * 10n ** 18n;

const chain = defineChain({
  id: CHAIN_ID,
  name: 'Arc Testnet',
  nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 },
  rpcUrls: { default: { http: [RPC] } },
});
const transport = http(RPC, { timeout: 30_000, retryCount: 3 });
const pub = createPublicClient({ chain, transport });

const erc20 = parseAbi(['function balanceOf(address) view returns (uint256)', 'function transfer(address to, uint256 value) returns (bool)']);
const probeAbi = parseAbi(['function calls() view returns (uint256)', 'event Received(address indexed from, uint256 value)']);
const probe = (name) => JSON.parse(readFileSync(resolve(ROOT, 'contracts', 'out', 'ArcProbe.sol', `${name}.json`), 'utf8'));

const steps = [];
let movedWei = 0n;
const spend = (wei) => {
  movedWei += wei;
  if (movedWei > MAX_NATIVE) throw new Error(`BENCH_MAX_USDC exceeded (${formatEther(movedWei)} > ${formatEther(MAX_NATIVE)}). Nothing more was sent.`);
};
const link = (hash) => (hash ? `[${hash.slice(0, 10)}…](${EXPLORER}${hash})` : 'not sent');
const log = (step) => { steps.push(step); console.log(`[${step.id}] ${step.title}: ${step.result}`); };

async function simulate(account, req) {
  try {
    await pub.call({ account, ...req });
    return 'ok';
  } catch (e) {
    return `revert: ${(e.shortMessage ?? e.message ?? String(e)).split('\n')[0]}`;
  }
}

async function snap(addr, fromBlock) {
  if (addr === DEAD) return { native: 0n, erc: 0n, calls: 0n, events: 0n };
  const [native, erc, calls, logs] = await Promise.all([
    pub.getBalance({ address: addr }),
    pub.readContract({ address: USDC, abi: erc20, functionName: 'balanceOf', args: [addr] }),
    pub.readContract({ address: addr, abi: probeAbi, functionName: 'calls' }).catch(() => 0n),
    pub.getContractEvents({ address: addr, abi: probeAbi, eventName: 'Received', fromBlock }).catch(() => []),
  ]);
  return { native, erc, calls, events: BigInt(logs.length) };
}

async function main() {
  if ((await pub.getChainId()) !== CHAIN_ID) throw new Error('Refusing to run: not Arc Testnet (chain id 5042002).');

  const key = (process.env.BENCH_PRIVATE_KEY ?? '').trim();
  const haveKey = /^0x[0-9a-fA-F]{64}$/.test(key);
  if (EXECUTE && !haveKey) throw new Error('--execute needs BENCH_PRIVATE_KEY (0x + 64 hex). Nothing was sent.');
  const account = haveKey ? privateKeyToAccount(key) : null;
  const wallet = account ? createWalletClient({ account, chain, transport }) : null;
  const who = account ? account.address : '(no key: plan only)';
  console.log(`mode: ${EXECUTE ? 'EXECUTE: transactions will be sent' : 'dry-run: nothing will be sent'}; wallet ${who}; cap ${maxUsdc} USDC`);

  const startBlock = await pub.getBlockNumber();

  // Sends only with --execute and a wallet. Otherwise returns a placeholder.
  const send = async (req) => {
    if (!EXECUTE || !wallet) return { hash: null, status: 'dry-run' };
    const hash = await wallet.sendTransaction(req);
    const r = await pub.waitForTransactionReceipt({ hash });
    return { hash, status: r.status === 'success' ? 'success' : 'REVERTED' };
  };
  const deploy = async (abi, bytecode, args, value) => {
    if (!EXECUTE || !wallet) return { address: DEAD, hash: null, status: 'dry-run' };
    const hash = await wallet.deployContract({ abi, bytecode, args, value });
    const r = await pub.waitForTransactionReceipt({ hash });
    return { address: r.contractAddress, hash, status: r.status === 'success' ? 'success' : 'REVERTED' };
  };

  // Deploy the probes (only with --execute).
  const RCV = probe('ArcProbeReceiver');
  const RVT = probe('ArcProbeReverter');
  const FRC = probe('ArcForceSender');
  const rx = await deploy(RCV.abi, RCV.bytecode.object);
  const rv = await deploy(RVT.abi, RVT.bytecode.object);
  console.log(`probes: receiver ${rx.address} ${link(rx.hash)}; reverter ${rv.address} ${link(rv.hash)}`);
  const RX = rx.address;
  const RV = rv.address;

  // (a) ERC-20 transfer, 1 base unit = 1e12 wei of native.
  {
    spend(SCALE);
    const data = encodeFunctionData({ abi: erc20, functionName: 'transfer', args: [RX, 1n] });
    const sim = account ? await simulate(account, { to: USDC, data }) : 'skipped (no key)';
    const before = await snap(RX, startBlock);
    const tx = await send({ to: USDC, data });
    const after = await snap(RX, startBlock);
    log({ id: 'a', title: 'ERC-20 transfer of 1 base unit into receive()-logging contract', expected: 'receive() not run; balanceOf +1',
      result: `simulate ${sim}; calls +${after.calls - before.calls}; Received +${after.events - before.events}; balanceOf +${after.erc - before.erc}; tx ${link(tx.hash)} ${tx.status}` });
  }

  // (a') ERC-20 transfer into the always-reverting receive(): must succeed.
  {
    spend(SCALE);
    const data = encodeFunctionData({ abi: erc20, functionName: 'transfer', args: [RV, 1n] });
    const sim = account ? await simulate(account, { to: USDC, data }) : 'skipped (no key)';
    const tx = await send({ to: USDC, data });
    log({ id: "a'", title: 'ERC-20 transfer of 1 base unit into always-reverting receive()', expected: 'succeeds',
      result: `simulate ${sim}; tx ${link(tx.hash)} ${tx.status}` });
  }

  // (b) native sends into the receiver.
  for (const [id, gas, title, expected] of [
    ['b1', 2300n, 'native 1e12 wei with a 2,300-gas limit', 'receive() may not finish within 2,300 gas'],
    ['b2', undefined, 'native 1e12 wei with all gas', 'receive() runs (calls +1)'],
  ]) {
    spend(SCALE);
    const req = { to: RX, value: SCALE, ...(gas ? { gas } : {}) };
    const sim = account ? await simulate(account, req) : 'skipped (no key)';
    const before = await snap(RX, startBlock);
    const tx = await send(req);
    const after = await snap(RX, startBlock);
    log({ id, title, expected,
      result: `simulate ${sim}; calls +${after.calls - before.calls}; Received +${after.events - before.events}; native +${after.native - before.native}; tx ${link(tx.hash)} ${tx.status}` });
  }

  // (c) native sub-unit amounts and the ERC-20 floor.
  for (const [id, wei] of [['c1', SCALE / 2n], ['c2', (3n * SCALE) / 2n]]) {
    spend(wei);
    const before = await snap(RX, startBlock);
    const tx = await send({ to: RX, value: wei });
    const after = await snap(RX, startBlock);
    const floorPredict = after.native / SCALE - before.native / SCALE;
    log({ id, title: `native ${wei} wei to the receiver`, expected: `balanceOf +${floorPredict} (floor of native / 1e12)`,
      result: `native +${after.native - before.native}; balanceOf +${after.erc - before.erc}; tx ${link(tx.hash)} ${tx.status}` });
  }

  // (d) forced native send: SELFDESTRUCT in the creation transaction.
  {
    spend(SCALE);
    const before = await snap(RX, startBlock);
    const tx = await deploy(FRC.abi, FRC.bytecode.object, [RX], SCALE);
    const after = await snap(RX, startBlock);
    log({ id: 'd', title: 'forced native send via SELFDESTRUCT in the creation transaction, 1e12 wei',
      expected: 'bypasses receive(): calls +0; native +1e12',
      result: `calls +${after.calls - before.calls}; Received +${after.events - before.events}; native +${after.native - before.native}; balanceOf +${after.erc - before.erc}; tx ${link(tx.hash)} ${tx.status}` });
  }

  // (e) native send to the reverting receive(): simulation only. A real send would cost gas just to revert.
  {
    const sim = account ? await simulate(account, { to: RV, value: SCALE }) : 'skipped (no key)';
    log({ id: 'e', title: 'native 1e12 wei to always-reverting receive()', expected: 'refused',
      result: `simulate ${sim}; no transaction sent` });
  }

  writeReport(who);
  console.log(EXECUTE ? 'done. See the report.' : 'dry-run complete. Nothing was sent. Run with --execute to send.');
}

function writeReport(who) {
  const day = new Date().toISOString().slice(0, 10);
  const dir = resolve(here, 'results', day);
  mkdirSync(dir, { recursive: true });
  const out = [
    `# Arc USDC duality probes: ${EXECUTE ? 'EXECUTED' : 'DRY-RUN (nothing sent)'}`,
    '',
    `Date (UTC): ${new Date().toISOString()}. Chain: Arc Testnet (5042002). Sender: ${who}.`,
    `Cap ${maxUsdc} USDC. Native value moved by this run: ${formatEther(movedWei)}.`,
    '',
    '| Step | What | Expected | Observed |',
    '|---|---|---|---|',
    ...steps.map((s) => `| ${s.id} | ${s.title} | ${s.expected} | ${s.result} |`),
    '',
    'Not covered: vault and policy flows (Part C, needs v5 addresses).',
    '',
  ];
  const file = resolve(dir, 'arc-usdc-duality.md');
  writeFileSync(file, out.join('\n'));
  console.log(`report: ${file}`);
}

main().catch((e) => {
  console.error(`stopped: ${e.shortMessage ?? e.message}`);
  process.exitCode = 1;
});
