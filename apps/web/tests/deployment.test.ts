/** Testnet core selection: one table, the active version, legacy cores read-only, env overrides. Run with npm test. */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activeCore, legacyCores, parseActiveVersion, TESTNET_CORES, type TestnetCore } from '../lib/deployment.ts';

test('parseActiveVersion: only "5" switches; anything else keeps v4', () => {
  assert.equal(parseActiveVersion('5'), 5);
  assert.equal(parseActiveVersion(' 5 '), 5);
  assert.equal(parseActiveVersion('4'), 4);
  assert.equal(parseActiveVersion('3'), 4);
  assert.equal(parseActiveVersion('five'), 4);
  assert.equal(parseActiveVersion(undefined), 4);
});

test('the v4 and v3 addresses are the ones already in the app', () => {
  assert.equal(TESTNET_CORES[4].protectionManager, '0x477f454357B245A74FBae66b62D9d4CC671F65b2');
  assert.equal(TESTNET_CORES[4].reserveVault, '0xfBf76f90a15229e6c1De55286067c7E5BA85C1db');
  assert.equal(TESTNET_CORES[3].protectionManager, '0xd21bc27Fce74BEc374F9454e4e79af1D522b2642');
  assert.equal(TESTNET_CORES[4].deployBlock, 76541139n);
});

test('legacy cores: everything below the active version that has addresses, newest first', () => {
  assert.deepEqual(legacyCores(4).map((c) => c.version), [3]);
  // v5 has no addresses until the owner deploys it, so it is not listed; v4 and v3 are.
  assert.deepEqual(legacyCores(5).map((c) => c.version), [4, 3]);
  const withV5: Record<3 | 4 | 5, TestnetCore> = { ...TESTNET_CORES, 5: { ...TESTNET_CORES[5], protectionManager: '0x0000000000000000000000000000000000000005', reserveVault: '0x0000000000000000000000000000000000000006' } };
  assert.deepEqual(legacyCores(5, withV5).map((c) => c.version), [4, 3]);
  assert.deepEqual(legacyCores(3, withV5), []);
});

test('v5 addresses are the ones in contracts/deployments/arc-testnet-v5.json (empty until that manifest exists)', (t) => {
  const manifestPath = fileURLToPath(new URL('../../../contracts/deployments/arc-testnet-v5.json', import.meta.url));
  if (!existsSync(manifestPath)) return t.skip('no v5 manifest in this checkout');
  const m = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const c = activeCore(5);
  assert.equal(c.version, 5);
  assert.equal(c.protectionManager, m.core.ProtectionManager);
  assert.equal(c.reserveVault, m.core.ReserveVault);
  assert.equal(c.repayExecutor, m.core.RepayExecutor);
  assert.equal(c.deployBlock, BigInt(m.deployBlock));
});

test('activeCore: env overrides for the same contracts keep the bundled mocks and deploy block', () => {
  const c = activeCore(4, { protectionManager: TESTNET_CORES[4].protectionManager, reserveVault: TESTNET_CORES[4].reserveVault });
  assert.equal(c.overridden, false);
  assert.equal(c.mocks, true);
  assert.equal(c.deployBlock, 76541139n);
});

test('activeCore: a different manager from env gets no mocks and no deploy block', () => {
  const c = activeCore(4, { protectionManager: '0x0000000000000000000000000000000000000009' });
  assert.equal(c.overridden, true);
  assert.equal(c.mocks, false);
  assert.equal(c.deployBlock, null);
});

test('activeCore: a numeric deploy block from env is used when the contracts are the bundled ones', () => {
  assert.equal(activeCore(5, { protectionManager: '0x0000000000000000000000000000000000000005', reserveVault: '0x0000000000000000000000000000000000000006', deployBlock: '123' }).deployBlock, null);
  assert.equal(activeCore(5, { deployBlock: '123' }).deployBlock, 123n);
  // A value that is not digits is ignored: the bundled deploy block stays.
  assert.equal(activeCore(5, { deployBlock: 'abc' }).deployBlock, TESTNET_CORES[5].deployBlock);
});
