#!/usr/bin/env node
/**
 * Top up a Hedgora reserve on Arc Testnet with USDC from another testnet, through Circle CCTP V2.
 * Same steps as the app's /topup page: burn on the source chain, wait for Circle's attestation (Iris sandbox),
 * mint on Arc with MessageTransmitterV2.receiveMessage, then deposit into ReserveVault.
 *
 *   SOURCE=base-sepolia     eth-sepolia | base-sepolia | arb-sepolia | avax-fuji | op-sepolia
 *   SOURCE_KEY=0x...        burns USDC on the source chain (needs source USDC and gas). Env only.
 *   AMOUNT=5                USDC to move
 *   ARC_KEY=0x...           submits receiveMessage on Arc and, if it is the recipient, deposits into the reserve
 *   RECIPIENT=0x...         optional: Arc recipient, default the ARC_KEY address
 *   FAST=1                  optional: fast transfer (finality threshold 1000, small fee); 0 = standard (free, slower)
 *   DEPOSIT=1               optional: deposit the minted USDC into Hedgora's ReserveVault (needs ARC_KEY = RECIPIENT)
 *
 * Addresses: CCTP V2 contracts and domains from docs.arc.io (cctp-bridging, contract-addresses) and
 * developers.circle.com (supported chains and domains, USDC contract addresses). See docs/SOURCES.md.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicClient, createWalletClient, defineChain, encodeFunctionData, formatUnits, http, keccak256, pad, parseAbi, parseEventLogs, parseUnits } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

export const TOKEN_MESSENGER_V2 = '0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA'; // same address on every CCTP V2 testnet
export const MESSAGE_TRANSMITTER_V2 = '0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275';
export const ARC_DOMAIN = 26;
export const IRIS = 'https://iris-api-sandbox.circle.com';
export const SOURCES = {
  'eth-sepolia': { id: 11155111, name: 'Ethereum Sepolia', domain: 0, rpc: 'https://ethereum-sepolia-rpc.publicnode.com', usdc: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238', explorer: 'https://sepolia.etherscan.io' },
  'avax-fuji': { id: 43113, name: 'Avalanche Fuji', domain: 1, rpc: 'https://api.avax-test.network/ext/bc/C/rpc', usdc: '0x5425890298aed601595a70AB815c96711a31Bc65', explorer: 'https://testnet.snowtrace.io' },
  'op-sepolia': { id: 11155420, name: 'OP Sepolia', domain: 2, rpc: 'https://sepolia.optimism.io', usdc: '0x5fd84259d66Cd46123540766Be93DFE6D43130D7', explorer: 'https://sepolia-optimism.etherscan.io' },
  'arb-sepolia': { id: 421614, name: 'Arbitrum Sepolia', domain: 3, rpc: 'https://sepolia-rollup.arbitrum.io/rpc', usdc: '0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d', explorer: 'https://sepolia.arbiscan.io' },
  'base-sepolia': { id: 84532, name: 'Base Sepolia', domain: 6, rpc: 'https://sepolia.base.org', usdc: '0x036CbD53842c5426634e7929541eC2318f3dCF7e', explorer: 'https://sepolia.basescan.org' },
};
const abi = parseAbi([
  'function approve(address,uint256) returns (bool)', 'function allowance(address,address) view returns (uint256)', 'function balanceOf(address) view returns (uint256)',
  'function depositForBurn(uint256 amount, uint32 destinationDomain, bytes32 mintRecipient, address burnToken, bytes32 destinationCaller, uint256 maxFee, uint32 minFinalityThreshold)',
  'function receiveMessage(bytes message, bytes attestation) returns (bool)',
  'function deposit(address token, uint256 amount)',
  'event MintAndWithdraw(address indexed mintRecipient, uint256 amount, address indexed mintToken, uint256 feeCollected)',
]);

/** Fee for a fast transfer, in USDC base units, rounded up, from Iris' published minimum (basis points). */
export async function fastFee(srcDomain, amount) {
  const r = await fetch(`${IRIS}/v2/burn/USDC/fees/${srcDomain}/${ARC_DOMAIN}`);
  const rows = await r.json();
  const fast = rows.find((x) => x.finalityThreshold === 1000);
  if (!fast) return null;
  const bpsMicro = BigInt(Math.ceil(fast.minimumFee * 1e6)); // bps * 1e6
  return (amount * bpsMicro + 10_000n * 1_000_000n - 1n) / (10_000n * 1_000_000n) + 1n; // +1 unit of headroom
}

export async function waitAttestation(srcDomain, txHash, log = console.log) {
  for (let i = 0; i < 400; i++) {
    const r = await fetch(`${IRIS}/v2/messages/${srcDomain}?transactionHash=${txHash}`);
    if (r.ok) {
      const j = await r.json();
      const msg = j.messages?.[0];
      if (msg?.status === 'complete' && msg.attestation && msg.attestation !== 'PENDING') return msg;
      if (i % 6 === 0) log(`attestation: ${msg?.status ?? 'not indexed yet'}`);
    }
    await new Promise((res) => setTimeout(res, 5000));
  }
  throw new Error('attestation not ready after ~33 minutes');
}

async function sendRaw(wal, pub, acct, chain, req, label) {
  const prep = await wal.prepareTransactionRequest({ account: acct, chain, ...req });
  const raw = await wal.signTransaction(prep);
  const hash = keccak256(raw);
  for (let i = 0; ; i++) {
    try { await wal.request({ method: 'eth_sendRawTransaction', params: [raw] }); break; }
    catch (e) {
      const t = `${e.shortMessage || e.message} ${e.details || ''}`;
      if (/already known|nonce too low/i.test(t)) break;
      if (i < 8 && /not supported|timeout|fetch failed|50[234]|rate/i.test(t)) { await new Promise((r) => setTimeout(r, 1500 * (i + 1))); continue; }
      throw e;
    }
  }
  const r = await pub.waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (r.status !== 'success') throw new Error(`${label} reverted: ${hash}`);
  console.log(`${label.padEnd(36)} ${hash}  block ${r.blockNumber}`);
  return r;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const env = (k, d) => (process.env[k] ?? '').trim() || d;
  const src = SOURCES[env('SOURCE', 'base-sepolia')];
  if (!src) { console.error('unknown SOURCE'); process.exit(2); }
  const k = (v) => (v.startsWith('0x') ? v : `0x${v}`);
  if (!env('SOURCE_KEY') || !env('ARC_KEY')) { console.error('SOURCE_KEY and ARC_KEY are required'); process.exit(2); }
  const srcAcct = privateKeyToAccount(k(env('SOURCE_KEY')));
  const arcAcct = privateKeyToAccount(k(env('ARC_KEY')));
  const recipient = env('RECIPIENT', arcAcct.address);
  const amount = parseUnits(env('AMOUNT', '5'), 6);
  const fast = env('FAST', '1') === '1';
  const manifest = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'deployments', 'arc-testnet.json'), 'utf8'));

  const sChain = defineChain({ id: src.id, name: src.name, nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [src.rpc] } } });
  const aChain = defineChain({ id: 5042002, name: 'Arc Testnet', nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 }, rpcUrls: { default: { http: ['https://rpc.testnet.arc.io'] } } });
  const sPub = createPublicClient({ chain: sChain, transport: http(src.rpc) });
  const sWal = createWalletClient({ account: srcAcct, chain: sChain, transport: http(src.rpc, { retryCount: 0 }) });
  const aPub = createPublicClient({ chain: aChain, transport: http(undefined, { retryCount: 3 }) });
  const aWal = createWalletClient({ account: arcAcct, chain: aChain, transport: http(undefined, { retryCount: 0 }) });

  const maxFee = fast ? await fastFee(src.domain, amount) : 0n;
  console.log(`${src.name} (domain ${src.domain}) -> Arc Testnet (domain ${ARC_DOMAIN}): ${formatUnits(amount, 6)} USDC to ${recipient}, ${fast ? `fast, maxFee ${formatUnits(maxFee, 6)}` : 'standard'}`);
  const bal = await sPub.readContract({ address: src.usdc, abi, functionName: 'balanceOf', args: [srcAcct.address] });
  if (bal < amount) { console.error(`source USDC balance ${formatUnits(bal, 6)} is below the amount`); process.exit(2); }
  const allowance = await sPub.readContract({ address: src.usdc, abi, functionName: 'allowance', args: [srcAcct.address, TOKEN_MESSENGER_V2] });
  if (allowance < amount) await sendRaw(sWal, sPub, srcAcct, sChain, { to: src.usdc, data: encodeFunctionData({ abi, functionName: 'approve', args: [TOKEN_MESSENGER_V2, amount] }) }, `approve USDC (${src.name})`);
  const burn = await sendRaw(sWal, sPub, srcAcct, sChain, {
    to: TOKEN_MESSENGER_V2,
    data: encodeFunctionData({ abi, functionName: 'depositForBurn', args: [amount, ARC_DOMAIN, pad(recipient), src.usdc, pad('0x0'), maxFee, fast ? 1000 : 2000] }),
  }, `depositForBurn (${src.name})`);
  const t0 = Date.now();
  const msg = await waitAttestation(src.domain, burn.transactionHash);
  console.log(`attestation complete after ${Math.round((Date.now() - t0) / 1000)} s`);
  const usdcBefore = await aPub.readContract({ address: '0x3600000000000000000000000000000000000000', abi, functionName: 'balanceOf', args: [recipient] });
  const mint = await sendRaw(aWal, aPub, arcAcct, aChain, { to: MESSAGE_TRANSMITTER_V2, data: encodeFunctionData({ abi, functionName: 'receiveMessage', args: [msg.message, msg.attestation] }) }, 'receiveMessage (Arc Testnet)');
  const ev = parseEventLogs({ abi, logs: mint.logs, eventName: 'MintAndWithdraw' })[0]?.args;
  const minted = ev ? ev.amount : (await aPub.readContract({ address: '0x3600000000000000000000000000000000000000', abi, functionName: 'balanceOf', args: [recipient] })) - usdcBefore;
  console.log(`minted on Arc: ${formatUnits(minted, 6)} USDC to ${recipient}${ev ? `, fee ${formatUnits(ev.feeCollected, 6)}` : ''}`);
  if (env('DEPOSIT', '0') === '1') {
    if (recipient.toLowerCase() !== arcAcct.address.toLowerCase()) { console.error('DEPOSIT needs ARC_KEY to be the recipient'); process.exit(2); }
    const vault = manifest.core.ReserveVault;
    const usdc = '0x3600000000000000000000000000000000000000';
    await sendRaw(aWal, aPub, arcAcct, aChain, { to: usdc, data: encodeFunctionData({ abi, functionName: 'approve', args: [vault, minted] }) }, 'approve USDC -> ReserveVault');
    await sendRaw(aWal, aPub, arcAcct, aChain, { to: vault, data: encodeFunctionData({ abi, functionName: 'deposit', args: [usdc, minted] }) }, 'ReserveVault.deposit');
    console.log(`deposited ${formatUnits(minted, 6)} USDC into the Hedgora reserve of ${recipient}`);
  }
}
