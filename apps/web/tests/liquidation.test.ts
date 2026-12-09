/**
 * Mock market liquidation and interest maths, checked against the figures in contracts/test/MockMarketRisk.t.sol.
 * Run with the other web tests: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aprBps, aprText, maxLiquidation, seizedFor } from '../lib/liquidation.ts';

const USD = 1_000_000n;
const base = { collateral: 1_000_000n, feedDecimals: 8, collateralDecimals: 8, debtDecimals: 6 }; // 0.01 cirBTC

test('250 USDC repaid at 60,000 seizes 0.004375 cirBTC (5 % bonus), as in the Foundry test', () => {
  assert.equal(seizedFor(250n * USD, { ...base, debt: 500n * USD, price: 60_000n * 10n ** 8n }), 437_500n);
});

test('seizure never exceeds the collateral held (bad debt at 10,000)', () => {
  assert.equal(seizedFor(250n * USD, { ...base, debt: 500n * USD, price: 10_000n * 10n ** 8n }), 1_000_000n);
});

test('close factor: half the debt, rounded up', () => {
  assert.equal(maxLiquidation(500n * USD), 250n * USD);
  assert.equal(maxLiquidation(3n), 2n);
  assert.equal(maxLiquidation(0n), 0n);
});

test('10 % a year, stored as a per-second rate rounded down, reads back as 10.00 %', () => {
  const rate = (10n ** 17n) / (365n * 24n * 3600n); // what the deploy script sets
  assert.equal(rate, 3_170_979_198n);
  assert.equal(aprBps(rate), 1000n);
  assert.equal(aprText(rate), '10.00 % a year');
  assert.equal(aprText(31_709_791_983n), '100.00 % a year'); // MAX_BORROW_RATE_PER_SECOND
  assert.equal(aprText(0n), '0.00 % a year');
});
