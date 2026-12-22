// The keeper's ProtectionManager calls must exist, with the same argument types, in the ABI of the build it runs against
// (contracts/out, compiled from the source the v5 deployment used). Only the two v2 overloads, which take no version
// argument, may be missing: the v5 manifest never uses them. Runs with no network.
// Run: node --test test/abi-signatures.test.mjs   (from keeper/)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const keeperSrc = readFileSync(join(here, '..', 'keeper.mjs'), 'utf8');
const artifactPath = join(here, '..', '..', 'contracts', 'out', 'ProtectionManager.sol', 'ProtectionManager.json');

test('keeper pmAbi: every ProtectionManager function it calls exists in the build with the same argument types', { skip: !existsSync(artifactPath) && 'contracts/out is not built (run forge build in contracts/)' }, () => {
  const block = keeperSrc.match(/const pmAbi = parseAbi\(\[([\s\S]*?)\]\);/);
  assert.ok(block, 'the keeper defines pmAbi');
  const abi = JSON.parse(readFileSync(artifactPath, 'utf8')).abi;
  const have = new Set(abi.filter((x) => x.type === 'function').map((f) => `${f.name}(${f.inputs.map((i) => i.type).join(',')})`));
  const wanted = [...block[1].matchAll(/'function ([A-Za-z0-9_]+)\(([^)]*)\)/g)].map((m) => ({
    name: m[1],
    types: m[2].split(',').map((p) => p.trim().split(/\s+/)[0]).filter(Boolean),
  }));
  assert.ok(wanted.length >= 10, `found ${wanted.length} functions in pmAbi`);
  const sig = (w) => `${w.name}(${w.types.join(',')})`;
  const missing = wanted.filter((w) => !have.has(sig(w)));
  // the v2 overloads (executeProtection(uint256), executeProtectionWithPrice(uint256,bytes)) have no version argument
  const legacy = missing.filter((w) => w.name.startsWith('executeProtection') && !w.types.includes('uint32'));
  const unexpected = missing.filter((w) => !legacy.includes(w)).map(sig);
  assert.deepEqual(unexpected, [], 'every function the keeper calls exists in the build');
  assert.deepEqual(legacy.map(sig), ['executeProtection(uint256)', 'executeProtectionWithPrice(uint256,bytes)'], 'only the two v2 overloads are absent');
  // the v5 path the keeper takes (ADMIN_DELAY present, so it sends the versioned calls)
  for (const s of ['executeProtection(uint256,uint32)', 'executeProtectionWithPrice(uint256,uint32,bytes)', 'quote(uint256)', 'policy(uint256)', 'isKeeper(address)', 'ADMIN_DELAY()']) {
    assert.ok(have.has(s), `build has ${s}`);
  }
});
