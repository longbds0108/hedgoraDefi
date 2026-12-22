#!/usr/bin/env node
/**
 * Copies contracts/deployments/arc-testnet-v5.json into keeper/deployments/ so the Docker image carries the same
 * addresses. Run after the v5 deployment, then rebuild the image. Refuses a source that is not version 5.
 */
import { copyFileSync, readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const keeperDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(keeperDir, '..', 'contracts', 'deployments', 'arc-testnet-v5.json');
const dst = join(keeperDir, 'deployments', 'arc-testnet-v5.json');
if (!existsSync(src)) { console.error(`No v5 manifest at ${src}. Deploy v5 first.`); process.exit(2); }
const m = JSON.parse(readFileSync(src, 'utf8'));
if (m.version !== 5) { console.error(`Refusing: ${src} is version ${m.version}, expected 5.`); process.exit(2); }
copyFileSync(src, dst);
console.log(`copied v5 manifest to ${dst} (ProtectionManager ${m.core.ProtectionManager})`);
