/** Figures on screen. Run with: npm test */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fmtHf, w } from '../lib/risk.ts';
import { fmtMoney } from '../lib/presets.ts';

test('a health factor is cut, not rounded up', () => {
  for (const [x, s] of [['0.999999', '0.99'], ['1', '1.00'], ['1.297', '1.29'], ['1.3', '1.30'], ['1.5999999', '1.60'], ['1.5966', '1.59'], ['150', '>99']] as const) assert.equal(fmtHf(w(x)), s, x);
  assert.equal(fmtHf(null), '∞');
});
test('prices go to the nearest whole, amounts with cents are cut', () => {
  assert.equal(fmtMoney(3_035_151_000_000n, 'USDC', 8), '$30,352');
  assert.equal(fmtMoney(2_159_999n, 'EURC', 6, 2), '€2.15');
});
