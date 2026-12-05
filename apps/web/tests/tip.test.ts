/**
 * Tip defaults and the gas-cost warning. The measured cost comes from one real Arc Testnet receipt
 * (see lib/tip.ts). Run with the other web tests: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_TIP_MAX_6DP, DEFAULT_TIP_MAX_DISPLAY, MEASURED_EXEC_COST_6DP, MEASURED_EXEC_COST_WEI, MEASURED_EXEC_GAS_USED,
  MEASURED_EXEC_TX, measuredCostShort, tipGasWarning,
} from '../lib/tip.ts';

test('measured cost is gasUsed × 25 gwei from the cited receipt', () => {
  assert.equal(MEASURED_EXEC_GAS_USED, 290_752n);
  assert.equal(MEASURED_EXEC_COST_WEI, 7_268_800_000_000_000n); // 0.0072688 USDC, 18 dp native
  assert.equal(MEASURED_EXEC_COST_6DP, 7_269n); // rounded up to 6 dp
  assert.match(MEASURED_EXEC_TX, /^0x[0-9a-f]{64}$/);
});

test('default tip cap is at least the measured execution cost', () => {
  assert.equal(Number(DEFAULT_TIP_MAX_DISPLAY) * 1e6, Number(DEFAULT_TIP_MAX_6DP));
  assert.ok(DEFAULT_TIP_MAX_6DP >= MEASURED_EXEC_COST_6DP, 'default tipMax must cover the measured cost');
  assert.equal(tipGasWarning(DEFAULT_TIP_MAX_6DP), null, 'the default must not trigger the warning');
});

test('tip cap below the measured cost is warned, with the value and source tx', () => {
  const w = tipGasWarning(1_000n); // 0.001 USDC
  assert.ok(w);
  assert.match(w!, /Below the measured execution cost/);
  assert.ok(w!.includes('0.0072688 USDC'));
  assert.ok(w!.includes(MEASURED_EXEC_TX.slice(0, 10)));
  assert.ok(w!.includes(MEASURED_EXEC_TX.slice(-4)));
});

test('a cap exactly at the measured cost is not warned; zero means no tip and is not warned', () => {
  assert.equal(tipGasWarning(MEASURED_EXEC_COST_6DP), null);
  assert.equal(tipGasWarning(0n), null);
  assert.ok(tipGasWarning(MEASURED_EXEC_COST_6DP - 1n) !== null);
});

test('form hint text names the measured value and the source tx', () => {
  const s = measuredCostShort();
  assert.ok(s.startsWith('0.0072688 USDC'));
  assert.ok(s.includes(MEASURED_EXEC_TX.slice(0, 8)));
});
