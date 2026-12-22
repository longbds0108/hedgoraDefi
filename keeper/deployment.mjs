/**
 * Reads the deployment the keeper is allowed to run against. The keeper runs only on a v5 manifest on Arc Testnet.
 * v4 is read-only (revoke and withdraw in the web app) and is refused here, even if it is the manifest that is given.
 */
import { readFileSync } from 'node:fs';
import { getAddress, isAddress } from 'viem';

export const TESTNET_ID = 5042002;
// Deployments the keeper must never execute against. v1 had an exposed admin key; v4 is read-only.
export const REFUSED_MANAGERS = new Map([
  ['0x9e9e5594e93eb5df6b1055ad0dca43180bd1dce8', 'v1 manager (exposed admin key)'],
  ['0x477f454357b245a74fbae66b62d9d4cc671f65b2', 'v4 manager (read-only: revoke and withdraw only)'],
  ['0x7bd6da958c0b0479b1eac0bceba386b0e6ed0109', 'superseded v5 manager (pair API, redeployed 2026-12-22; arc-testnet-v5-deprecated.json)'],
]);

/**
 * Parses a manifest object. Returns the addresses the keeper uses, or throws with the reason it must not run.
 * @param {object} m  parsed JSON of deployments/arc-testnet-v5.json
 */
export function parseDeployment(m) {
  if (!m || typeof m !== 'object') throw new Error('deployment manifest is not a JSON object');
  if (m.version !== 5) throw new Error(`deployment manifest is version ${m.version}; the keeper runs only v5 (v4 is read-only)`);
  if (m.chainId !== TESTNET_ID) throw new Error(`deployment manifest is for chain ${m.chainId}; expected ${TESTNET_ID}`);
  const core = m.core ?? {};
  for (const k of ['ProtectionManager', 'ReserveVault', 'RepayExecutor']) {
    if (!isAddress(core[k] ?? '')) throw new Error(`deployment manifest core.${k} is missing or not an address`);
  }
  const manager = getAddress(core.ProtectionManager);
  if (REFUSED_MANAGERS.has(manager.toLowerCase())) throw new Error(`refusing ${REFUSED_MANAGERS.get(manager.toLowerCase())}`);
  return {
    version: 5,
    chainId: TESTNET_ID,
    manager,
    vault: getAddress(core.ReserveVault),
    executor: getAddress(core.RepayExecutor),
    keeper: m.keeper?.address && isAddress(m.keeper.address) ? getAddress(m.keeper.address) : null,
  };
}

/** Reads and parses the manifest file. Throws (with the path, never a secret) if it is missing or not v5. */
export function loadDeployment(path) {
  let text;
  try { text = readFileSync(path, 'utf8'); }
  catch { throw new Error(`no deployment manifest at ${path}. Deploy v5, then run keeper/scripts/sync-deployment.mjs.`); }
  return { ...parseDeployment(JSON.parse(text)), path };
}
