#!/usr/bin/env node
/**
 * Arc USDC duality probes (v5 1.6 part B). ARC TESTNET ONLY (chain id 5042002).
 * Purpose: check how native USDC (18 decimals, address.balance, msg.value) and the ERC-20 view (6 decimals,
 * 0x3600…0000) behave on Arc, and whether a contract's receive() runs in each case. Findings go to
 * docs/ARC_USDC_DUALITY.md. Probes only; no protocol contract is touched.
 *
 *   node arc-usdc-duality.mjs             dry-run: lists the plan, sends nothing (default)
 *   node arc-usdc-duality.mjs --execute   deploys the probe contracts and sends the transactions. Only with this flag.
 *
 * Environment:
 *   BENCH_PRIVATE_KEY   sending wallet (0x + 64 hex). Read from the environment only. Never printed, never written.
 *   ARC_RPC_URL         default https://rpc.testnet.arc.io
 *   BENCH_MAX_USDC      cap on the native value this run moves, in whole USDC (default 20). Gas is not counted.
 *
 * Needs the probe artifacts: run `forge build` in contracts/ first.
 *
 * Probes (each one runs even if an earlier one failed; a failure is written to the report as `error:`):
 *   a    ERC-20 transfer of 1 base unit into a receive()-logging contract: does receive() run?
 *   a'   the same into a contract whose receive() always reverts: does the transfer succeed?
 *   b1   native 1e12 wei through ArcStipendSender.send (call with gas 2300 forwarded; the recipient gets 4,600):
 *        does receive() finish? The sender's `ok` is reported.
 *   b1s  same through ArcStipendSender.sendStipend (call with gas 0: the recipient gets exactly the 2,300 stipend)
 *   b1t  same through ArcStipendSender.sendTransfer (Solidity transfer; reverts if the recipient fails)
 *   b2   native 1e12 wei sent directly, with all gas: does receive() run?
 *   c1   native 0.5e12 wei sent directly: does balanceOf change? (expected: floor, so no)
 *   c2   native 1.5e12 wei sent directly: does balanceOf change by 1 (floor)?
 *   d    forced native send: SELFDESTRUCT in the creation transaction, 1e12 wei. Bypasses receive()?
 *   e    native 1e12 wei to the always-reverting receive(): refused? (simulation only, nothing sent)
 *
 * Not in this script: the vault and policy path (deposit, withdraw, createPolicy, executeProtection,
 * executeProtectionWithPrice, payTip, revoke). That needs the v5 addresses (Part C).
 *
 * Output: bench/results/<UTC date>/arc-usdc-duality.md, written even when a step fails.
 */
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicClient, createWalletClient, defineChain, formatEther, http, parseAbi } from 'viem';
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
if (!/^\d+$/.test(maxUsdc)) {
  console.error('BENCH_MAX_USDC must be a whole number of USDC. Nothing was sent.');
  process.exit(1);
}
const MAX_NATIVE = BigInt(maxUsdc) * 10n ** 18n;

// The probe artifacts come from `forge build`. Check first, so the run does not stop halfway with ENOENT.
const ARTIFACT_NAMES = ['ArcProbeReceiver', 'ArcProbeReverter', 'ArcForceSender', 'ArcStipendSender'];
const artifactFile = (name) => resolve(ROOT, 'contracts', 'out', 'ArcProbe.sol', `${name}.json`);
const missing = ARTIFACT_NAMES.filter((n) => !existsSync(artifactFile(n)));
if (missing.length) {
  console.error(`Missing ${missing.map((n) => `contracts/out/ArcProbe.sol/${n}.json`).join(', ')}.`);
  console.error('Run `forge build` in contracts/ first. Nothing was sent.');
  process.exit(1);
}
const artifact = (name) => JSON.parse(readFileSync(artifactFile(name), 'utf8'));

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
const stipendAbi = parseAbi([
  'function send(address payable to) payable returns (bool ok)',
  'function sendStipend(address payable to) payable returns (bool ok)',
  'function sendTransfer(address payable to) payable',
]);

const link = (hash) => (hash ? `[${hash.slice(0, 10)}…](${EXPLORER}${hash})` : 'not sent');
const short = (e) => (e?.shortMessage ?? e?.message ?? String(e)).split('\n')[0];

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

const delta = (b, a) =>
  `calls +${a.calls - b.calls}; Received +${a.events - b.events}; native +${a.native - b.native}; balanceOf +${a.erc - b.erc}`;

function writeReport({ rows, who, sent, movedWei }) {
  const day = new Date().toISOString().slice(0, 10);
  const dir = resolve(here, 'results', day);
  mkdirSync(dir, { recursive: true });
  const out = [
    `# Arc USDC duality probes: ${EXECUTE ? 'run with --execute' : 'dry-run'}; transactions sent: ${sent}`,
    '',
    `Date (UTC): ${new Date().toISOString()}. Chain: Arc Testnet (5042002). Sender: ${who}.`,
    `Cap ${maxUsdc} USDC. Native value moved by this run: ${formatEther(movedWei)}.`,
    'A row starting with `error:` or `skipped:` did not produce its observation. The other probes still ran.',
    '',
    '| Step | What | Expected | Observed |',
    '|---|---|---|---|',
    ...rows.map((r) => `| ${r.id} | ${r.title} | ${r.expected} | ${r.result} |`),
    '',
    'Not covered: vault and policy flows (Part C, needs v5 addresses).',
    '',
  ];
  const file = resolve(dir, 'arc-usdc-duality.md');
  writeFileSync(file, out.join('\n'));
  console.log(`report: ${file}`);
}

async function main() {
  const rows = [];
  let sent = 0;
  let movedWei = 0n;
  let who = '(not started)';
  let failed = false;

  const record = (id, title, expected, result) => {
    rows.push({ id, title, expected, result });
    if (result.startsWith('error:') || result.startsWith('skipped:')) failed = true;
    console.log(`[${id}] ${title}: ${result}`);
  };

  try {
    if ((await pub.getChainId()) !== CHAIN_ID) throw new Error('Refusing to run: not Arc Testnet (chain id 5042002).');

    const key = (process.env.BENCH_PRIVATE_KEY ?? '').trim();
    const haveKey = /^0x[0-9a-fA-F]{64}$/.test(key);
    if (EXECUTE && !haveKey) throw new Error('--execute needs BENCH_PRIVATE_KEY (0x + 64 hex). Nothing was sent.');
    const account = haveKey ? privateKeyToAccount(key) : null;
    const wallet = account ? createWalletClient({ account, chain, transport }) : null;
    who = account ? account.address : '(no key: plan only)';
    console.log(`mode: ${EXECUTE ? 'EXECUTE: transactions will be sent' : 'dry-run: nothing will be sent'}; wallet ${who}; cap ${maxUsdc} USDC`);

    const startBlock = await pub.getBlockNumber();

    // Every value transfer counts against the cap before it is sent.
    const spend = (wei) => {
      if (movedWei + wei > MAX_NATIVE) {
        throw new Error(`BENCH_MAX_USDC would be exceeded (${formatEther(movedWei + wei)} > ${formatEther(MAX_NATIVE)}). Not sent.`);
      }
      movedWei += wei;
    };
    const plainSend = async (req) => {
      spend(req.value ?? 0n);
      const hash = await wallet.sendTransaction(req);
      sent++;
      const r = await pub.waitForTransactionReceipt({ hash });
      return { hash, status: r.status === 'success' ? 'success' : 'REVERTED' };
    };
    // Simulates first. A simulation revert is a result (nothing is sent). Otherwise the call is sent.
    const callContract = async ({ address, abi, functionName, args, value }) => {
      let sim;
      try {
        sim = await pub.simulateContract({ account, address, abi, functionName, args, value });
      } catch (e) {
        return { simulated: `simulation reverted: ${short(e)}`, hash: null, status: 'not sent' };
      }
      spend(value ?? 0n);
      const hash = await wallet.writeContract(sim.request);
      sent++;
      const r = await pub.waitForTransactionReceipt({ hash });
      return { simulated: 'ok', result: sim.result, hash, status: r.status === 'success' ? 'success' : 'REVERTED' };
    };
    const txText = (c) => (c.simulated === 'ok' ? `tx ${link(c.hash)} ${c.status}` : `${c.simulated}; not sent`);

    // Deploy the probe contracts (--execute only). A failed deploy is recorded, and its probes are skipped.
    const deployed = {};
    const deployErr = {};
    const toDeploy = [['receiver', 'ArcProbeReceiver'], ['reverter', 'ArcProbeReverter'], ['stipend', 'ArcStipendSender']];
    for (const [key2, name] of toDeploy) {
      if (!EXECUTE) {
        deployed[key2] = DEAD; // placeholder so the plan shows the dependencies
        continue;
      }
      try {
        const a = artifact(name);
        spend(0n);
        const hash = await wallet.deployContract({ abi: a.abi, bytecode: a.bytecode.object });
        sent++;
        const r = await pub.waitForTransactionReceipt({ hash });
        if (r.status !== 'success') throw new Error(`deployment reverted ${hash}`);
        deployed[key2] = r.contractAddress;
        record(`deploy-${key2}`, `deploy ${name}`, 'deployed', `${r.contractAddress} ${link(hash)}`);
      } catch (e) {
        deployErr[key2] = short(e);
        record(`deploy-${key2}`, `deploy ${name}`, 'deployed', `error: ${short(e)}`);
      }
    }

    // Runs one probe. Skips it when a needed contract is missing; runs it (or only plans it in dry-run) otherwise.
    const probe = async (id, title, expected, needs, fn) => {
      const blocked = needs.filter((n) => !deployed[n]);
      if (blocked.length) {
        return record(id, title, expected, `skipped: ${blocked.map((n) => `${n} not deployed (${deployErr[n] ?? 'no address'})`).join('; ')}`);
      }
      if (!EXECUTE) return record(id, title, expected, 'dry-run: planned, nothing sent');
      try {
        record(id, title, expected, await fn());
      } catch (e) {
        record(id, title, expected, `error: ${short(e)}`);
      }
    };

    const RX = deployed.receiver;
    const RV = deployed.reverter;
    const STP = deployed.stipend;

    await probe('a', 'ERC-20 transfer of 1 base unit into receive()-logging contract', 'receive() not run; balanceOf +1', ['receiver'], async () => {
      const before = await snap(RX, startBlock);
      const c = await callContract({ address: USDC, abi: erc20, functionName: 'transfer', args: [RX, 1n] });
      const after = await snap(RX, startBlock);
      return `${txText(c)}; ${delta(before, after)}`;
    });

    await probe("a'", 'ERC-20 transfer of 1 base unit into always-reverting receive()', 'succeeds', ['reverter'], async () => {
      const c = await callContract({ address: USDC, abi: erc20, functionName: 'transfer', args: [RV, 1n] });
      return txText(c);
    });

    await probe('b1', 'native 1e12 wei via ArcStipendSender.send (call, gas 2300 forwarded)',
      'sender ok=false: receive() does not finish in the gas given (ok=true: it does)', ['receiver', 'stipend'], async () => {
        const before = await snap(RX, startBlock);
        const c = await callContract({ address: STP, abi: stipendAbi, functionName: 'send', args: [RX], value: SCALE });
        const after = await snap(RX, startBlock);
        return `ok=${c.result ?? 'n/a'}; ${delta(before, after)}; ${txText(c)}`;
      });

    await probe('b1s', 'native 1e12 wei via ArcStipendSender.sendStipend (call, gas 0: exactly the 2,300 stipend)',
      'sender ok=false: receive() does not finish in 2,300 gas (ok=true: it does)', ['receiver', 'stipend'], async () => {
        const before = await snap(RX, startBlock);
        const c = await callContract({ address: STP, abi: stipendAbi, functionName: 'sendStipend', args: [RX], value: SCALE });
        const after = await snap(RX, startBlock);
        return `ok=${c.result ?? 'n/a'}; ${delta(before, after)}; ${txText(c)}`;
      });

    await probe('b1t', 'native 1e12 wei via ArcStipendSender.sendTransfer (Solidity transfer)',
      'reverts if receive() does not finish in 2,300 gas', ['receiver', 'stipend'], async () => {
        const before = await snap(RX, startBlock);
        const c = await callContract({ address: STP, abi: stipendAbi, functionName: 'sendTransfer', args: [RX], value: SCALE });
        const after = await snap(RX, startBlock);
        return `${delta(before, after)}; ${txText(c)}`;
      });

    await probe('b2', 'native 1e12 wei sent directly, all gas', 'receive() runs (calls +1)', ['receiver'], async () => {
      const before = await snap(RX, startBlock);
      const tx = await plainSend({ to: RX, value: SCALE });
      const after = await snap(RX, startBlock);
      return `${delta(before, after)}; tx ${link(tx.hash)} ${tx.status}`;
    });

    for (const [id, wei] of [['c1', SCALE / 2n], ['c2', (3n * SCALE) / 2n]]) {
      await probe(id, `native ${wei} wei sent directly`, 'balanceOf changes by floor(native / 1e12)', ['receiver'], async () => {
        const before = await snap(RX, startBlock);
        const tx = await plainSend({ to: RX, value: wei });
        const after = await snap(RX, startBlock);
        const floorPredict = after.native / SCALE - before.native / SCALE;
        return `native +${after.native - before.native}; balanceOf +${after.erc - before.erc} (floor predicts +${floorPredict}); tx ${link(tx.hash)} ${tx.status}`;
      });
    }

    await probe('d', 'forced native send via SELFDESTRUCT in the creation transaction, 1e12 wei',
      'bypasses receive(): calls +0; native +1e12', ['receiver'], async () => {
        const a = artifact('ArcForceSender');
        const before = await snap(RX, startBlock);
        spend(SCALE);
        const hash = await wallet.deployContract({ abi: a.abi, bytecode: a.bytecode.object, args: [RX], value: SCALE });
        sent++;
        const r = await pub.waitForTransactionReceipt({ hash });
        const after = await snap(RX, startBlock);
        return `${delta(before, after)}; tx ${link(hash)} ${r.status === 'success' ? 'success' : 'REVERTED'}`;
      });

    await probe('e', 'native 1e12 wei to always-reverting receive()', 'refused', ['reverter'], async () => {
      try {
        await pub.call({ account, to: RV, value: SCALE });
        return 'simulation ok (unexpected: the send is accepted); no transaction sent';
      } catch (e) {
        return `simulation reverted: ${short(e)}; no transaction sent`;
      }
    });

    console.log(EXECUTE ? 'done.' : 'dry-run complete. Nothing was sent. Run with --execute to send.');
    process.exitCode = failed ? 1 : 0;
  } catch (e) {
    record('stop', 'run stopped', '-', `error: ${short(e)}`);
    process.exitCode = 1;
  } finally {
    writeReport({ rows, who, sent, movedWei });
  }
}

main();
