/**
 * Borrow limit for the mock markets on Arc Testnet. Run with the other web tests: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { borrowBlock, borrowLimit, borrowStepLabel, exactAmount } from '../lib/borrow.ts';

const WAD = 10n ** 18n;
const usdc = (s: string) => { const [i, f = ''] = s.split('.'); return BigInt(i) * 1_000_000n + BigInt((f + '000000').slice(0, 6)); };
const fmt = (x: bigint) => `${(Number(x) / 1e6).toFixed(2)} USDC`;
// MockLendingMarket._healthy: collateralValue × lt / debt ≥ WAD
const healthy = (cv: bigint, lt: bigint, debt: bigint) => debt === 0n || (cv * lt) / debt >= WAD;

test('market holds 5 USDC, collateral allows 8.27 USDC: 8.27 is blocked by liquidity, 4 is allowed', () => {
  // 10.3375 USDC of collateral value at 80 % LT allows exactly 8.27 USDC of debt.
  const lim = borrowLimit({ collateralValue: usdc('10.3375'), lt: (8n * WAD) / 10n, debt: 0n, liquidity: usdc('5') });
  assert.equal(lim.byCollateral, usdc('8.27'));
  assert.equal(lim.available, usdc('5'));
  assert.equal(lim.limitedBy, 'liquidity');

  const blocked = borrowBlock(usdc('8.27'), lim, fmt);
  assert.equal(blocked?.reason, 'liquidity');
  assert.equal(blocked?.message, 'The market can lend only 5.00 USDC right now.');

  assert.equal(borrowBlock(usdc('4'), lim, fmt), null);
  assert.equal(borrowBlock(usdc('5'), lim, fmt), null);
  assert.equal(borrowBlock(usdc('5.000001'), lim, fmt)?.reason, 'liquidity');
});

test('with enough liquidity the collateral bound applies, and matches the contract health check', () => {
  const cv = usdc('10.3375'), lt = (8n * WAD) / 10n, debt = usdc('1');
  const lim = borrowLimit({ collateralValue: cv, lt, debt, liquidity: usdc('1000') });
  assert.equal(lim.limitedBy, 'collateral');
  assert.equal(lim.available, usdc('7.27'));
  assert.ok(healthy(cv, lt, debt + lim.available), 'the maximum the form allows passes _healthy');
  assert.ok(!healthy(cv, lt, debt + lim.available + 1n), 'one base unit more would revert Unhealthy');
  assert.equal(borrowBlock(lim.available + 1n, lim, fmt)?.reason, 'collateral');
});

test('no liquidity, or no headroom, blocks every amount with its own reason', () => {
  const dry = borrowLimit({ collateralValue: usdc('100'), lt: (8n * WAD) / 10n, debt: 0n, liquidity: 0n });
  assert.equal(dry.available, 0n);
  assert.equal(borrowBlock(1n, dry, fmt)?.message, 'The market has no liquidity to lend right now.');
  const full = borrowLimit({ collateralValue: usdc('10'), lt: (8n * WAD) / 10n, debt: usdc('8'), liquidity: usdc('50') });
  assert.equal(full.available, 0n);
  assert.equal(borrowBlock(1n, full, fmt)?.reason, 'collateral');
});

test('when both bounds are exceeded, the reason is the tighter one', () => {
  const lim = borrowLimit({ collateralValue: usdc('10.3375'), lt: (8n * WAD) / 10n, debt: 0n, liquidity: usdc('5') });
  assert.equal(borrowBlock(usdc('9'), lim, fmt)?.reason, 'liquidity');
  const lim2 = borrowLimit({ collateralValue: usdc('5'), lt: (8n * WAD) / 10n, debt: 0n, liquidity: usdc('20') });
  assert.equal(borrowBlock(usdc('25'), lim2, fmt)?.reason, 'collateral');
});

test('a 1.589034 USDC limit reads the same in the panel, the Max fill and the block message', () => {
  const lim = borrowLimit({ collateralValue: usdc('10.2125'), lt: (8n * WAD) / 10n, debt: usdc('3.410966'), liquidity: usdc('1.589034') });
  const fmtExact = (x: bigint) => `${exactAmount(x, 6)} USDC`;
  const shown = fmtExact(lim.available);
  assert.equal(shown, '1.589034 USDC');
  // Max fills plain(max) = formatUnits without trailing zeros; it must name the same number and parse back to the limit.
  const maxFill = '1.589034';
  assert.equal(usdc(maxFill), lim.available);
  assert.equal(shown, `${maxFill} USDC`);
  assert.equal(borrowBlock(lim.available, lim, fmtExact), null, 'the Max fill itself is allowed');
  assert.equal(borrowBlock(usdc('5'), lim, fmtExact)?.message, `The market can lend only ${shown} right now.`);
});

test('exactAmount keeps every significant decimal and at least two', () => {
  assert.equal(exactAmount(1_000_000n, 6), '1.00');
  assert.equal(exactAmount(1_500_000n, 6), '1.50');
  assert.equal(exactAmount(38_605_200_000n, 6), '38,605.20');
  assert.equal(exactAmount(1n, 6), '0.000001');
  assert.equal(exactAmount(0n, 6), '0.00');
  assert.equal(exactAmount(123_456_789_012_345_678_901n, 18), '123.456789012345678901');
  assert.equal(exactAmount(7n, 0), '7');
});

test('the Borrow step label names the exact amount sent and the debt token', () => {
  const USDC = { symbol: 'USDC', decimals: 6 }, EURC = { symbol: 'EURC', decimals: 6 };
  assert.equal(borrowStepLabel(usdc('1.589034'), USDC), 'Borrow 1.589034 USDC');
  // 1 USDC entered under a higher limit: the label follows the amount, not the limit.
  const lim = borrowLimit({ collateralValue: usdc('10.2125'), lt: (8n * WAD) / 10n, debt: usdc('3.410966'), liquidity: usdc('1.589034') });
  assert.ok(lim.available > usdc('1'));
  assert.equal(borrowStepLabel(usdc('1'), USDC), 'Borrow 1.00 USDC');
  assert.equal(borrowStepLabel(usdc('1.589034'), EURC), 'Borrow 1.589034 EURC');
  assert.equal(borrowStepLabel(usdc('1'), EURC), 'Borrow 1.00 EURC');
});
