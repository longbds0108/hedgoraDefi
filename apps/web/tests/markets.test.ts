/**
 * Row helpers for /markets. Run with the other web tests: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compact, compactUsd, normalizeMorpho, pct, sortBy } from '../lib/markets.ts';

const item = (over: Record<string, unknown> = {}) => ({
  marketId: '0xabc', listed: true, lltv: '860000000000000000', irmAddress: '0x1', oracle: { address: '0x2' },
  loanAsset: { symbol: 'USDC', decimals: 6, logoURI: 'u.svg', address: '0x3' },
  collateralAsset: { symbol: 'cirBTC', decimals: 8, logoURI: null, address: '0x4' },
  state: { supplyAssets: '193796053270000', borrowAssets: 67465085440000, liquidityAssets: '126330967830000', supplyAssetsUsd: 193796053.27, borrowAssetsUsd: 67465085.44, liquidityAssetsUsd: 126330968.8, supplyApy: 0.004, borrowApy: 0.0114, utilization: 0.348 },
  ...over,
});

test('normalizeMorpho converts token units with the loan decimals and LLTV from WAD', () => {
  const [m] = normalizeMorpho([item()]);
  assert.equal(m.lltv, 0.86);
  assert.equal(m.borrowed, 67_465_085.44);
  assert.equal(m.supplied, 193_796_053.27);
  assert.equal(m.loan.logo, 'u.svg');
  assert.equal(m.collateral.logo, undefined);
});

test('normalizeMorpho drops idle markets: no collateral, no oracle, no state or unknown loan', () => {
  const rows = normalizeMorpho([
    item({ collateralAsset: null }),
    item({ oracle: null }),
    item({ state: null }),
    item({ loanAsset: { symbol: 'UNKNOWN', decimals: 18 } }),
    item({ listed: false }),
  ]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].listed, false);
});

test('compact formats like the Morpho app', () => {
  assert.equal(compact(979_350_000), '979.35M');
  assert.equal(compact(1_284_302.83), '1.28M');
  assert.equal(compact(37_476.78), '37.48K');
  assert.equal(compact(99.62), '99.62');
  assert.equal(compact(0), '0');
  assert.equal(compact(0.0005), '<0.01');
  assert.equal(compact(null), '—');
  assert.equal(compactUsd(2_217_950.12), '$2.22M');
  assert.equal(compactUsd(0.0005), '<$0.01');
  assert.equal(pct(0.0114), '1.14%');
  assert.equal(pct(null), '—');
});

test('sortBy keeps nulls last in both directions', () => {
  const rows = [{ v: 2 }, { v: null }, { v: 5 }, { v: 1 }];
  assert.deepEqual(sortBy(rows, (r) => r.v, 'desc').map((r) => r.v), [5, 2, 1, null]);
  assert.deepEqual(sortBy(rows, (r) => r.v, 'asc').map((r) => r.v), [1, 2, 5, null]);
});
