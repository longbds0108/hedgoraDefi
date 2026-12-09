/**
 * Row helpers for /markets (Morpho Read API). Run with the other web tests: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMorphoRow, compact, compactUsd, isBorrowable, liquidationIncentive, oracleHumanPrice, pct, sortBy, ZERO,
  type ApiMarket,
} from '../lib/markets.ts';

const USDC = '0x3600000000000000000000000000000000000000';
const CIRBTC = '0x171A4217b86A807A64eB94757Db6849fb4bDbAA0';
const market = (over: Partial<ApiMarket> = {}): ApiMarket => ({
  market_id: '0xc2db', loan_token: USDC, collateral_token: CIRBTC,
  oracle_address: '0x2AA87fF48933Ce6aBA240BEE916Fc2e6Ec1e51Ab', irm_address: '0xF02615d094Fc02fC031C35fe705e175aA4653f20',
  lltv_wad: '860000000000000000', ...over,
});
const tokens = new Map([
  [USDC.toLowerCase(), { symbol: 'USDC', decimals: 6, logo_uri: 'usdc.svg', price: 1 }],
  [CIRBTC.toLowerCase(), { symbol: 'cirBTC', decimals: 8, logo_uri: null, price: 47_000 }],
]);

test('buildMorphoRow converts base units with the loan decimals, and LLTV and fee from WAD', () => {
  // Values captured from the live API for the cirBTC / USDC market.
  const r = buildMorphoRow(market(), true, {
    state: { total_supply_assets: '193825260343446', total_borrow_assets: '67475264839512', fee_wad: '100000000000000000', last_indexed_block: '35418845' },
    apy: { supply_apy_averages: { '6h': 0.0042, '24h': 0.0046 }, borrow_apy_averages: { '6h': 0.0118, '7d': 0.0184 } },
    liq: { market_liquidity: '126349995503934', reallocatable_liquidity: '39939699472396' },
  }, tokens);
  assert.equal(r.lltv, 0.86);
  assert.equal(r.fee, 0.1);
  assert.equal(r.supplied, 193_825_260.343446);
  assert.equal(r.borrowed, 67_475_264.839512);
  assert.equal(r.liquidity, 126_349_995.503934);
  assert.equal(r.reallocatable, 39_939_699.472396);
  assert.equal(r.borrowedUsd, 67_475_264.839512);
  assert.equal(r.borrowApy, 0.0118);
  assert.equal(r.supplyApy, 0.0042);
  assert.equal(r.borrowApys['7d'], 0.0184);
  assert.ok(Math.abs((r.utilization ?? 0) - 0.34813) < 1e-4);
  assert.equal(r.collateral.symbol, 'cirBTC');
  assert.equal(r.collateral.logo, undefined);
  assert.equal(r.lastBlock, '35418845');
});

test('buildMorphoRow survives missing parts: no state, no APY, no price', () => {
  const r = buildMorphoRow(market({ loan_token: '0x1111111111111111111111111111111111111111' }), false, { state: null, apy: null, liq: null }, tokens);
  assert.equal(r.borrowed, 0);
  assert.equal(r.utilization, null);
  assert.equal(r.borrowApy, null);
  assert.equal(r.borrowedUsd, null);
  assert.equal(r.reallocatable, null);
  assert.equal(r.loan.symbol, '0x1111…');
});

test('isBorrowable drops idle markets: no collateral, oracle, IRM or loan token', () => {
  assert.equal(isBorrowable(market()), true);
  assert.equal(isBorrowable(market({ collateral_token: ZERO })), false);
  assert.equal(isBorrowable(market({ oracle_address: ZERO })), false);
  assert.equal(isBorrowable(market({ irm_address: ZERO })), false);
  assert.equal(isBorrowable(market({ loan_token: ZERO })), false);
});

test('oracle price is scaled by 1e36 and the decimals gap', () => {
  // Live oracle for cirBTC (8 decimals) / USDC (6 decimals): 4.7596371e38 means 47,596.371 USDC per cirBTC.
  assert.equal(oracleHumanPrice('475963710000000000000000000000000000000', 6, 8), 47_596.371);
  // Docs example: 1e39 for cbBTC (8) / USDC (6) is 100,000 USDC per cbBTC.
  assert.equal(oracleHumanPrice(10n ** 39n, 6, 8), 100_000);
});

test('liquidation incentive follows the Morpho formula with the 1.15 cap', () => {
  assert.ok(Math.abs(liquidationIncentive(0.86) - 1.0438) < 1e-4);
  assert.equal(liquidationIncentive(0.385), 1.15);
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
