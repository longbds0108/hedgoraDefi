/**
 * Morpho position maths used for Arc Mainnet reads. Run with the other web tests: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { morphoHealthFactor, morphoLiquidity } from '../lib/morpho-math.ts';

const WAD = 10n ** 18n;

test('health factor is collateral value times LLTV over debt, in WAD', () => {
  // 1,000 USDC of collateral value, 860k LLTV (86 %), 500 USDC debt: HF = 1000 * 0.86 / 500 = 1.72
  assert.equal(morphoHealthFactor(1_000_000_000n, 860_000_000_000_000_000n, 500_000_000n), 1_720_000_000_000_000_000n);
});

test('health factor is null when there is no debt', () => {
  assert.equal(morphoHealthFactor(1_000_000_000n, 860_000_000_000_000_000n, 0n), null);
});

test('health factor is below 1 WAD once debt exceeds the LLTV-adjusted collateral', () => {
  const hf = morphoHealthFactor(1_000_000_000n, 860_000_000_000_000_000n, 900_000_000n);
  assert.ok(hf !== null && hf < WAD);
});

test('liquidity is supply minus borrow and never negative', () => {
  assert.equal(morphoLiquidity(193_829_425_020_828n, 69_679_189_850_754n), 124_150_235_170_074n);
  assert.equal(morphoLiquidity(10n, 20n), 0n);
});
