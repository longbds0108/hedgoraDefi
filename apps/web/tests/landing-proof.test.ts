/**
 * The landing evidence must match the documents it cites: every transaction hash appears in JUDGE.md, and the three
 * core addresses equal the manifest. Run: node --test tests/landing-proof.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CORE_CONTRACTS, MAINNET_CONTRACTS, PROOF_TX } from '../components/landing-proof-data.ts';

const judge = readFileSync(new URL('../../../JUDGE.md', import.meta.url), 'utf8');
const manifest = JSON.parse(readFileSync(new URL('../../../contracts/deployments/arc-testnet.json', import.meta.url), 'utf8'));
const mainnet = JSON.parse(readFileSync(new URL('../../../contracts/deployments/arc-mainnet.json', import.meta.url), 'utf8'));

test('every proof transaction is written in JUDGE.md, in full', () => {
  for (const [name, hash] of Object.entries(PROOF_TX)) {
    assert.match(hash, /^0x[0-9a-f]{64}$/, name);
    assert.ok(judge.includes(hash), `${name} ${hash} is not in JUDGE.md`);
  }
});

test('the three core contracts equal the deployment manifest', () => {
  for (const c of CORE_CONTRACTS) {
    assert.equal(c.address, manifest.core[c.name], c.name);
  }
  assert.equal(manifest.deployBlock, 76541139);
});

test('the Arc Mainnet v1 contracts equal the mainnet manifest', () => {
  for (const c of MAINNET_CONTRACTS) {
    assert.equal(c.address, mainnet.contracts[c.name], c.name);
  }
  assert.equal(mainnet.chainId, 5042);
});
