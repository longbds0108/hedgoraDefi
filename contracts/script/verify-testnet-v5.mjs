#!/usr/bin/env node
/**
 * Read-only check of the v5 testnet wiring (Arc Testnet, chain 5042002), plus the forge commands to verify the three
 * core sources on the explorer. Sends nothing, needs no key. The verify commands are printed, not run.
 *
 *   node script/verify-testnet-v5.mjs
 *   MANIFEST=deployments/arc-testnet-v5.json   (default)
 *   ARC_RPC_URL=https://rpc.testnet.arc.io     (default)
 *
 * Exit code 1 if any check fails.
 */
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicClient, defineChain, encodeAbiParameters, getAddress, http, parseAbi } from 'viem';

const here = dirname(fileURLToPath(import.meta.url));
const CONTRACTS = join(here, '..');
const MANIFEST = resolve(process.env.MANIFEST || join(CONTRACTS, 'deployments', 'arc-testnet-v5.json'));
const RPC = (process.env.ARC_RPC_URL || 'https://rpc.testnet.arc.io').trim();
const CHAIN_ID = 5042002;

if (!existsSync(MANIFEST)) { console.error(`Manifest not found: ${MANIFEST}`); process.exit(2); }
const m = JSON.parse(readFileSync(MANIFEST, 'utf8'));
if (m.version !== 5) { console.error(`Expected a v5 manifest, found version ${m.version}.`); process.exit(2); }

const chain = defineChain({ id: CHAIN_ID, name: 'Arc Testnet', nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const pub = createPublicClient({ chain, transport: http(RPC, { retryCount: 3, timeout: 30_000 }) });
if ((await pub.getChainId()) !== CHAIN_ID) { console.error('RPC is not Arc Testnet (chain id 5042002).'); process.exit(2); }

const manager = getAddress(m.core.ProtectionManager);
const vault = getAddress(m.core.ReserveVault);
const executor = getAddress(m.core.RepayExecutor);
const keeper = getAddress(m.keeper.address);
const admin = getAddress(m.admin.interimOwner);
const usdc = getAddress(m.tokens.USDC.address);
const usdcDecimals = BigInt(m.tokens.USDC.decimals);
const adapters = m.testnetMocks.markets.map((x) => getAddress(x.adapter));

const mgrAbi = parseAbi([
  'function vault() view returns (address)', 'function executor() view returns (address)', 'function owner() view returns (address)',
  'function isAdapter(address) view returns (bool)', 'function isKeeper(address) view returns (bool)', 'function paused() view returns (bool)',
  'function PAUSE_COOLDOWN() view returns (uint256)', 'function minRepay(address) view returns (uint256)',
]);
const vaultAbi = parseAbi(['function manager() view returns (address)', 'function executor() view returns (address)']);
const execAbi = parseAbi(['function manager() view returns (address)']);

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  ${detail}` : ''}`); };

for (const [label, a] of [['ProtectionManager', manager], ['ReserveVault', vault], ['RepayExecutor', executor]]) {
  const code = await pub.getCode({ address: a });
  check(`code at ${label}`, !!code && code !== '0x', a);
}
check('manager.vault == ReserveVault', getAddress(await pub.readContract({ address: manager, abi: mgrAbi, functionName: 'vault' })) === vault);
check('manager.executor == RepayExecutor', getAddress(await pub.readContract({ address: manager, abi: mgrAbi, functionName: 'executor' })) === executor);
check('vault.manager == ProtectionManager', getAddress(await pub.readContract({ address: vault, abi: vaultAbi, functionName: 'manager' })) === manager);
check('vault.executor == RepayExecutor', getAddress(await pub.readContract({ address: vault, abi: vaultAbi, functionName: 'executor' })) === executor);
check('executor.manager == ProtectionManager', getAddress(await pub.readContract({ address: executor, abi: execAbi, functionName: 'manager' })) === manager);
check('manager owner is the interim admin', getAddress(await pub.readContract({ address: manager, abi: mgrAbi, functionName: 'owner' })) === admin, admin);
for (const a of adapters) {
  check(`adapter enabled ${a.slice(0, 10)}…`, await pub.readContract({ address: manager, abi: mgrAbi, functionName: 'isAdapter', args: [a] }));
}
check('keeper allowlisted', await pub.readContract({ address: manager, abi: mgrAbi, functionName: 'isKeeper', args: [keeper] }), keeper);
check('not paused', !(await pub.readContract({ address: manager, abi: mgrAbi, functionName: 'paused' })));
check('PAUSE_COOLDOWN is 30 days', (await pub.readContract({ address: manager, abi: mgrAbi, functionName: 'PAUSE_COOLDOWN' })) === 30n * 24n * 3600n);
const minRepay = await pub.readContract({ address: manager, abi: mgrAbi, functionName: 'minRepay', args: [usdc] });
check('minRepay(USDC) is 2.00', minRepay === 2n * 10n ** usdcDecimals, `${minRepay}`);

// ---- forge verify commands (printed only)
const cargs = {
  ReserveVault: encodeAbiParameters([{ type: 'address[]' }], [[usdc, getAddress(m.tokens.EURC.address)]]),
  ProtectionManager: encodeAbiParameters(
    [{ type: 'address' }, { type: 'address' }, { type: 'uint256' }, { type: 'address[]' }],
    [vault, admin, 3600n, adapters],
  ),
  RepayExecutor: encodeAbiParameters([{ type: 'address' }], [manager]),
};
const srcFile = { ReserveVault: 'src/ReserveVault.sol', ProtectionManager: 'src/ProtectionManager.sol', RepayExecutor: 'src/RepayExecutor.sol' };
const addrOf = { ReserveVault: vault, ProtectionManager: manager, RepayExecutor: executor };
console.log('\nVerify on the explorer (printed, not run). Run from contracts/:');
for (const name of Object.keys(addrOf)) {
  console.log(`forge verify-contract ${addrOf[name]} ${srcFile[name]}:${name} --chain-id ${CHAIN_ID} --verifier blockscout --verifier-url https://explorer.testnet.arc.io/api/ --constructor-args ${cargs[name]} --compiler-version v0.8.28+commit.7893614a --num-of-optimizations 200 --evm-version cancun`);
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed} of ${results.length} checks pass.`);
process.exit(failed ? 1 : 0);
