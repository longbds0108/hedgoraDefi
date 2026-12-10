/**
 * Aave V4 scope and totals, and token logos keyed by chain + address. Run with the other web tests: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aaveTotals, drawnApr, hubAssetKey, hubDebtToSupplied, reserveUsd, type AaveV4Reserve } from '../lib/aave-v4-rows.ts';
import { LOCAL_TOKEN_ART, pickTokenLogo, tokenKey } from '../lib/token-logos.ts';

const HUB = '0xCca852Bc40e560adC3b1Cc58CA5b55638ce826c9';
// USDC reserve 7 on the Main Spoke, read on-chain at Ethereum block 26591364.
const usdc: AaveV4Reserve = {
  reserveId: 7, underlying: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', symbol: 'USDC', decimals: 6, hub: HUB, assetId: 5,
  spoke: { supplied: '124420541155393', debt: '87236915741731' },
  hubAsset: { added: '129259454927548', owed: '100908163681936', liquidity: '28427576557788', drawnRateRay: '46642585045809093004597655' },
  priceRaw: '99990498', collateralFactorBps: 7800, maxLiquidationBonusBps: 10500,
};
const wbtc: AaveV4Reserve = {
  ...usdc, reserveId: 3, underlying: '0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599', symbol: 'WBTC', decimals: 8, assetId: 11,
  spoke: { supplied: '164776940211', debt: '263951917' },
  hubAsset: { added: '164832304709', owed: '651043034', liquidity: '164181411485', drawnRateRay: '2697486300831901767768640' },
  priceRaw: '4830793510533',
};

test('Aave V4: Spoke and Hub figures stay apart; APR comes from the RAY drawn rate', () => {
  assert.ok(Math.abs(reserveUsd(usdc.spoke.debt, usdc, 8)! - 87_236_915.741731 * 0.99990498) < 1e-6, 'Main Spoke debt in USD');
  assert.ok(Math.abs(drawnApr(usdc.hubAsset.drawnRateRay)! - 0.046642585) < 1e-9);
  assert.ok(Math.abs(hubDebtToSupplied(usdc.hubAsset)! - 100908163681936 / 129259454927548) < 1e-9);
  assert.equal(hubDebtToSupplied({ ...usdc.hubAsset, added: '0' }), null);
  assert.equal(reserveUsd(usdc.spoke.debt, { ...usdc, priceRaw: null }, 8), null, 'no price, no USD');
});

test('Aave V4 totals count each Hub asset once and report rows without a USD value', () => {
  const twin = { ...usdc, reserveId: 99 }; // a second reserve pointing at the same Hub asset
  assert.equal(hubAssetKey(twin), hubAssetKey(usdc));
  const t = aaveTotals({ reserves: [usdc, wbtc, twin], priceDecimals: 8 });
  const once = reserveUsd(usdc.hubAsset.liquidity, usdc, 8)! + reserveUsd(wbtc.hubAsset.liquidity, wbtc, 8)!;
  assert.ok(Math.abs(t.hubLiquidityUsd.total! - once) < 1e-6, 'USDC Hub liquidity counted once');
  assert.equal(t.hubLiquidityUsd.count, 2);
  assert.equal(t.spokeDebtUsd.count, 3, 'Spoke debt is per reserve');
  const noPrice = aaveTotals({ reserves: [usdc, { ...wbtc, priceRaw: null }], priceDecimals: 8 });
  assert.equal(noPrice.spokeDebtUsd.missing, 1);
  assert.equal(noPrice.hubLiquidityUsd.missing, 1);
});

test('logos are chosen by chain + address, not by symbol', () => {
  const ethUsdc = pickTokenLogo({ chainId: 1, address: usdc.underlying, symbol: 'USDC' });
  const arcUsdc = pickTokenLogo({ chainId: 5042, address: '0x3600000000000000000000000000000000000000', symbol: 'USDC' });
  assert.deepEqual(ethUsdc, { src: '/tokens/usdc.png', source: 'local' });
  assert.deepEqual(arcUsdc, { src: '/tokens/usdc.png', source: 'local' }, 'same artwork only because both addresses are listed');
  // Same symbol, unlisted address: no artwork borrowed from the real token.
  assert.deepEqual(pickTokenLogo({ chainId: 1, address: '0x000000000000000000000000000000000000dEaD', symbol: 'USDC' }), { src: null, source: 'none' });
  // cirBTC on Ethereum (0x72DF…075E) is not verified: neutral, even though cirBTC on Arc has a logo.
  assert.equal(pickTokenLogo({ chainId: 1, address: '0x72DFB2E44f59C5AD2bAFE84314E5b99a7cd5075E', symbol: 'cirBTC' }).source, 'none');
  // Listed address whose source reports another symbol: no artwork.
  assert.equal(pickTokenLogo({ chainId: 1, address: usdc.underlying, symbol: 'USDT' }).source, 'none');
  // Metadata logo only from the trusted CDN.
  assert.equal(pickTokenLogo({ chainId: 5042, address: '0x0dC6b79F3c3854E4d74514fD4d29BE6c96Beee39', symbol: 'syrupUSDC', logoUri: 'https://cdn.morpho.org/assets/logos/syrupusdc.svg' }).source, 'metadata');
  // Listed locally (an Aave V4 Main Spoke underlying on Arc Mainnet): the local file wins.
  assert.equal(pickTokenLogo({ chainId: 5042, address: '0x171A4217b86A807A64eB94757Db6849fb4bDbAA0', symbol: 'cirBTC', logoUri: 'https://cdn.morpho.org/assets/logos/cirbtc.svg' }).source, 'local');
  assert.equal(pickTokenLogo({ chainId: 5042, address: '0x1234567890123456789012345678901234567890', symbol: 'X', logoUri: 'https://evil.example/x.svg' }).source, 'none');
  // Keys are normalized.
  assert.equal(tokenKey(1, '0xABC'), tokenKey(1, '0xabc'));
  for (const k of Object.keys(LOCAL_TOKEN_ART)) assert.equal(k, k.toLowerCase());
});

test('snapshot route: refresh is throttled, a failed read serves the last snapshot marked stale', async () => {
  const { snapshotRoute } = await import('../lib/snapshot-cache.ts');
  let n = 0, fail = false;
  const GET = snapshotRoute(async () => { if (fail) throw new Error('upstream 503'); n++; return { fetchedAt: Date.now() - (n === 1 ? 20_000 : 0), n }; }, { ttlMs: 60_000, minRefreshMs: 15_000 });
  const get = async (q = '') => { const r = await GET(new Request(`http://x/api${q}`)); return { status: r.status, body: await r.json() }; };

  const first = await get();
  assert.equal(first.body.n, 1);
  assert.equal(first.body.stale, false);
  assert.equal((await get()).body.n, 1, 'served from cache within the TTL');
  const forced = await get('?refresh=1'); // first read is 20 s old: a refresh is allowed
  assert.equal(forced.body.n, 2);
  const tooSoon = await get('?refresh=1');
  assert.equal(tooSoon.body.n, 2);
  assert.equal(tooSoon.body.throttled, true);

  fail = true;
  const GET2 = snapshotRoute(async () => { if (fail) throw new Error('upstream 503'); return { fetchedAt: 0 }; }, { ttlMs: 60_000, minRefreshMs: 15_000 });
  const none = await GET2(new Request('http://x/api'));
  assert.equal(none.status, 502, 'nothing cached: an error, not an empty success');

  fail = false;
  const GET3 = snapshotRoute(async () => { if (fail) throw new Error('upstream 503'); return { fetchedAt: Date.now() - 120_000, v: 1 }; }, { ttlMs: 60_000, minRefreshMs: 15_000 });
  await GET3(new Request('http://x/api'));
  fail = true;
  const stale = await (await GET3(new Request('http://x/api'))).json();
  assert.equal(stale.v, 1);
  assert.equal(stale.stale, true);
  assert.equal(stale.error, 'upstream 503');
});
