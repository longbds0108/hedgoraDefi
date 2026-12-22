#!/usr/bin/env node
/**
 * Plan for redeploying the EUR market (cirbtc-eurc) with a ChroniclePriceAdapter as primary and the Pyth relay feed
 * as reference. This script only READS the chain and prints the plan, the addresses it expects, the admin timelock
 * steps and the checks to run after a real deploy.
 *
 * It sends nothing. --send is refused by this script: the real redeploy is a separate, owner-approved step.
 *   node script/redeploy-market-chronicle.mjs
 *
 * Environment:
 *   SOURCE_MANIFEST     the manifest of the current market. Default deployments/arc-testnet.json (v4).
 *   MANAGER_ADDRESS     the ProtectionManager the new adapter would be enabled on. Default: the manifest's (v4).
 *                       The plan is a blocker until this is a v5 manager (it has priceSources).
 *   DEPLOYER_ADDRESS    the account that would deploy. Default: the manifest's deployer. Only its address is read.
 *   ARC_RPC_URL         default https://rpc.testnet.arc.io
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicClient, defineChain, getAddress, http, isAddress } from 'viem';
import { CHAIN_ID, buildRedeployPlan, chainNow } from './lib/chronicle.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const CONTRACTS = join(here, '..');

if (process.argv.includes('--send')) {
  console.error('--send is refused: this script does not send transactions. The redeploy is a separate, owner-approved step. Nothing was sent.');
  process.exit(2);
}

const RPC = (process.env.ARC_RPC_URL || 'https://rpc.testnet.arc.io').trim();
const manifestPath = resolve(process.env.SOURCE_MANIFEST || join(CONTRACTS, 'deployments', 'arc-testnet.json'));
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
if (manifest.chainId !== CHAIN_ID) { console.error('Manifest is not Arc Testnet.'); process.exit(2); }

const managerRaw = (process.env.MANAGER_ADDRESS || manifest.core.ProtectionManager).trim();
const deployerRaw = (process.env.DEPLOYER_ADDRESS || manifest.deployer.address).trim();
if (!isAddress(managerRaw) || !isAddress(deployerRaw)) { console.error('MANAGER_ADDRESS or DEPLOYER_ADDRESS is not an address.'); process.exit(2); }

const chain = defineChain({ id: CHAIN_ID, name: 'Arc Testnet', nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const client = createPublicClient({ chain, transport: http(RPC, { retryCount: 3, timeout: 30_000 }) });
if ((await client.getChainId()) !== CHAIN_ID) { console.error('Refusing to run: the RPC is not Arc Testnet.'); process.exit(2); }

const { lines, problems } = await buildRedeployPlan({
  client,
  manifest,
  deployer: getAddress(deployerRaw),
  managerAddress: getAddress(managerRaw),
  now: await chainNow(client),
});
console.log(lines.join('\n'));
console.log(`\nDRY-RUN. Nothing was signed or sent. ${problems.length} blocker(s).`);
