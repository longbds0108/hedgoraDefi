/**
 * Row helpers for /markets (Morpho Read API). Run with the other web tests: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMorphoRow, compact, compactRaw, compactUsd, fullRaw, isBorrowable, liquidationIncentive, maxBlock, oracleHumanPrice, pct, sortBy, sumUsd, units, ZERO,
  type ApiMarket,
} from '../lib/markets.ts';

const C2DB = '0xc2db905f174e5defcce01d321b09f15f78856a36a21b90cc7e1abbc29225815d';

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

test('buildMorphoRow keeps the source fields raw, with the loan decimals, and LLTV and fee from WAD', () => {
  // Values from the live API for market 5042:0xc2db…815d at block 35427344–35427346.
  const r = buildMorphoRow(market({ market_id: C2DB }), true, {
    state: { total_supply_assets: '193825390357936', total_borrow_assets: '67475368894246', fee_wad: '100000000000000000', last_indexed_block: '35427344' },
    apy: { supply_apy_averages: { '6h': 0.004170335172386963, '24h': 0.0046 }, borrow_apy_averages: { '6h': 0.011707661893635146, '7d': 0.0184 }, last_indexed_block: '35427346' },
    liq: { market_liquidity: '126350021463690', reallocatable_liquidity: '39939670253268', last_indexed_block: '35427345' },
  }, tokens);
  assert.equal(r.chainId, 5042);
  assert.equal(r.id, C2DB);
  assert.equal(r.lltv, 0.86);
  assert.equal(r.fee, 0.1);
  assert.deepEqual(r.raw, {
    supplyAssets: '193825390357936', borrowAssets: '67475368894246', marketLiquidity: '126350021463690',
    reallocatableLiquidity: '39939670253268', feeWad: '100000000000000000', lltvWad: '860000000000000000',
  });
  assert.equal(r.loan.decimals, 6);
  assert.equal(units(r.raw.supplyAssets, r.loan.decimals), 193_825_390.357936);
  assert.equal(compactRaw(r.raw.borrowAssets, r.loan.decimals), '67.48M');
  assert.equal(compactRaw(r.raw.marketLiquidity, r.loan.decimals), '126.35M');
  assert.equal(compactRaw(r.raw.reallocatableLiquidity, r.loan.decimals), '39.94M');
  assert.equal(fullRaw(r.raw.marketLiquidity, r.loan.decimals), '126,350,021.46369');
  assert.equal(r.borrowedUsd, 67_475_368.894246);
  assert.equal(r.borrowApy, 0.011707661893635146);
  assert.equal(r.supplyApy, 0.004170335172386963);
  assert.equal(r.borrowApys['7d'], 0.0184);
  assert.ok(Math.abs((r.utilization ?? 0) - 0.34813) < 1e-4);
  assert.deepEqual(r.blocks, { state: '35427344', liquidity: '35427345', apy: '35427346' });
  assert.deepEqual(r.missing, []);
  // market_liquidity equals supply − borrow at the same index.
  assert.equal(BigInt(r.raw.supplyAssets!) - BigInt(r.raw.borrowAssets!), BigInt(r.raw.marketLiquidity!));
});

test('buildMorphoRow shows a missing source as missing, never as 0 or with guessed decimals', () => {
  const r = buildMorphoRow(market({ loan_token: '0x1111111111111111111111111111111111111111' }), false, { state: null, apy: null, liq: null }, tokens);
  assert.equal(r.raw.borrowAssets, null);
  assert.equal(r.raw.marketLiquidity, null);
  assert.equal(r.loan.decimals, null, 'unknown token: no 18-decimals guess');
  assert.equal(compactRaw(r.raw.borrowAssets, r.loan.decimals), '—');
  assert.equal(r.utilization, null);
  assert.equal(r.borrowApy, null);
  assert.equal(r.borrowedUsd, null);
  assert.equal(r.loan.symbol, '0x1111…1111');
  assert.deepEqual(r.missing, ['loan token metadata', 'loan token USD price', 'market state', 'liquidity', 'APY averages']);
  // A real zero from the source stays 0.
  const z = buildMorphoRow(market(), true, { state: { total_supply_assets: '0', total_borrow_assets: '0', fee_wad: '0' }, apy: null, liq: { market_liquidity: '0', reallocatable_liquidity: '0' } }, tokens);
  assert.equal(compactRaw(z.raw.marketLiquidity, z.loan.decimals), '0');
});

test('sumUsd flags totals that leave rows out', () => {
  assert.deepEqual(sumUsd([1, 2, null, 3]), { total: 6, missing: 1, count: 4 });
  assert.deepEqual(sumUsd([null, null]), { total: null, missing: 2, count: 2 });
  assert.deepEqual(sumUsd([0, 0]), { total: 0, missing: 0, count: 2 });
  assert.equal(maxBlock(['35427344', null, '35427346', '35427345']), '35427346');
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
