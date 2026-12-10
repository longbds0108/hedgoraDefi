#!/usr/bin/env node
/**
 * Prepares (or re-arms) the policies the latency benchmark uses, on the two mcirBTC markets of contract v4, and
 * writes bench/cases.json for bench/price-drop.mjs. Real Arc Testnet transactions; nothing is simulated.
 *
 *   node bench/prepare-bench.mjs auto             # 12 cases: 6 USDC + 6 EURC, the first of each cap-binding
 *   node bench/prepare-bench.mjs permissionless   # 5 cases after re-arming the same policies
 *
 * Owner of the two loans and policies: PROOF_PROTECTED_PRIVATE_KEY (a plain user wallet). USDC market liquidity comes
 * from the deployer (DEPLOYER_PRIVATE_KEY), topped up from BENCH_EXECUTOR_PRIVATE_KEY when short; EURC liquidity, when
 * the bench wallet holds too little EURC, is supplied by the owner from its own EURC (a market deposit, not a transfer).
 * The base price is the live BTC price from Coinbase (BTC-USD; for EUR, BTC-USD / EUR-USD), read here and posted by the
 * feed owner, the same source as keeper/feed-refresher.mjs; pause the refresher first (Railway service feed-refresher:
 * FEED_REFRESHER_PAUSED=true, keeper/README.md). Keys stay in keeper/.env and contracts/.env and are never printed.
 *
 * Each loan is brought back to a 32.00 debt at HF 1.60 at the base price (borrowing back what earlier runs repaid), and
 * its policy funds are topped up to 25.00, so every phase starts from the same place. Policy terms: trigger 1.30,
 * target 1.60, max per repayment 5.00, daily limit 60.00, no cooldown (runs follow each other), expiry 90 days,
 * tip 0.1 % (cap 1.00), anyone may execute.
 * Sizing for v4 (repayment >= 2.00 unless it clears the loan): the six runs of one policy repay 4.99 (fall to HF 1.20,
 * asks 8.00, cap-binding), 4.99, 4.82, 3.76, 2.94 and 2.30 (a fall to HF 1.25 asks 21.9 % of the debt), 23.8 in all.
 * The cap-binding fall stops at HF 1.20, not lower: one capped repayment must lift the HF over the 1.30 trigger, or the
 * keeper repays again in the same run (no cooldown) and the later runs fall under 2.00 (attempt 1 of 2026-12-10, v4).
 */
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { livePrices } from '../keeper/feed-refresher.mjs';
import { FEEDS, MARKETS, PM, ROOT, TOKENS, VAULT, WAD, abi, assertArcTestnet, events, fmt, hfOf, pub, read, send, wallet } from './lib.mjs';

const mode = process.argv[2];
if (mode !== 'auto' && mode !== 'permissionless') { console.error('usage: prepare-bench.mjs auto|permissionless'); process.exit(2); }
const TARGET_DEBT = 32_000_000n; // 32.00 per loan
const START_HF = 16n * WAD / 10n;
const MAX_PER = 5_000_000n, DAILY = 60_000_000n, FUNDS = 25_000_000n;
const vaultAbi = [{ type: 'function', name: 'allocation', stateMutability: 'view', inputs: [{ type: 'uint256' }], outputs: [{ type: 'uint256' }] }];

await assertArcTestnet();
const owner = wallet('PROOF_PROTECTED_PRIVATE_KEY'), deployer = wallet('DEPLOYER_PRIVATE_KEY'), bench = wallet('BENCH_EXECUTOR_PRIVATE_KEY'), feedOwner = wallet('FEED_OWNER_PRIVATE_KEY');
const policyIds = {}, basePrices = {};
// live prices, 8 decimals (not the feed's current value: a benchmark run leaves the feed at its last drop price)
const live = await livePrices();
// BENCH_MARKETS limits the markets (rehearsals on a fork, where Arc's native USDC cannot be emulated).
const marketKeys = (process.env.BENCH_MARKETS ?? 'mock-usdc,mock-eurc').split(',').map((x) => x.trim()).filter(Boolean);
for (const key of marketKeys) {
  const m = MARKETS[key], sym = m.debt, token = TOKENS[sym].address, feed = sym === 'USDC' ? FEEDS.USD : FEEDS.EUR;
  const dec = Number(await read(feed, abi.feed, 'decimals'));
  const live8 = live[sym === 'USDC' ? 'cirBTC/USD' : 'cirBTC/EUR'];
  const base = dec >= 8 ? live8 * 10n ** BigInt(dec - 8) : live8 / 10n ** BigInt(8 - dec);
  basePrices[key] = base;
  await send(feedOwner, feed, abi.feed, 'setPrice', [base], `base price ${key}`);
  const lt = await read(m.market, abi.market, 'lt');

  // collateral for TARGET_DEBT at HF 1.60: value = debt × 1.6 / LT, in mcirBTC (8 dp) at the base price
  const valueNeeded = (TARGET_DEBT * START_HF) / lt;
  const collNeeded = (valueNeeded * 10n ** BigInt(8 + dec - 6) + base - 1n) / base;
  const held = await read(m.market, abi.market, 'collateralOf', [owner.address]);
  if (held < collNeeded) {
    const gap = collNeeded - held;
    await send(owner, TOKENS.mcirBTC.address, abi.erc20, 'mint', [owner.address, gap], `mint ${fmt(gap, 8, 8)} mcirBTC`);
    await send(owner, TOKENS.mcirBTC.address, abi.erc20, 'approve', [m.market, gap], `approve mcirBTC ${key}`);
    await send(owner, m.market, abi.market, 'depositCollateral', [gap], `deposit collateral ${key}`);
  }
  // collateral above what TARGET_DEBT needs goes back to the owner (it was deposited at a lower price), so the loan
  // is TARGET_DEBT at HF 1.60 and not a larger one; only while the debt is at most TARGET_DEBT, so HF stays >= 1.60
  const heldNow = await read(m.market, abi.market, 'collateralOf', [owner.address]);
  const debtNow = await read(m.market, abi.market, 'debtOf', [owner.address]);
  if (heldNow > collNeeded && debtNow <= TARGET_DEBT) await send(owner, m.market, abi.market, 'withdrawCollateral', [heldNow - collNeeded], `withdraw extra collateral ${key}`);
  // borrow back to HF 1.60 at the base price
  const [value] = await read(m.market, abi.market, 'collateralValue', [owner.address]);
  const debt = await read(m.market, abi.market, 'debtOf', [owner.address]);
  const room = (value * lt) / START_HF;
  if (room > debt + 10_000n) {
    const want = room - debt;
    const liquidity = await read(token, abi.erc20, 'balanceOf', [m.market]);
    if (liquidity < want) {
      const gap = want - liquidity + 1_000_000n;
      const dBal = await read(token, abi.erc20, 'balanceOf', [deployer.address]);
      // USDC is also Arc's gas token: the deployer keeps 0.50 for the approve and supply transactions.
      const keep = sym === 'USDC' ? 500_000n : 0n;
      const bBal = await read(token, abi.erc20, 'balanceOf', [bench.address]);
      let supplier = deployer;
      if (dBal < gap + keep) {
        if (sym === 'USDC' || bBal >= gap + keep - dBal) await send(bench, token, abi.erc20, 'transfer', [deployer.address, gap + keep - dBal], `${sym} to deployer for liquidity`);
        else supplier = owner; // the bench wallet is short of EURC: the owner supplies from its own EURC
      }
      await send(supplier, token, abi.erc20, 'approve', [m.market, gap], `approve ${sym} supply`);
      await send(supplier, m.market, abi.market, 'supply', [gap], `supply ${fmt(gap, 6, 2)} ${sym} to ${key}`);
    }
    await send(owner, m.market, abi.market, 'borrow', [want], `borrow back to HF 1.60 ${key}`);
  }

  // policy: create once (approve + createPolicyWithDeposit), then keep its funds at FUNDS
  const positionId = await read(m.adapter, abi.adapter, 'positionIdOf', [owner.address]);
  let id = await read(PM, abi.manager, 'livePolicyOf', [m.adapter, positionId]);
  if (id === 0n) {
    const now = Number((await pub.getBlock()).timestamp);
    const p = { adapter: m.adapter, positionId, trigger: 13n * WAD / 10n, target: 16n * WAD / 10n, maxPerExecution: MAX_PER, dailyLimit: DAILY, cooldown: 0, expiry: BigInt(now + 90 * 86400), tipBps: 10, tipMax: 1_000_000n, keeperOnly: false };
    await send(owner, token, abi.erc20, 'approve', [VAULT, FUNDS], `approve ${sym} for policy funds`);
    const r = await send(owner, PM, abi.manager, 'createPolicyWithDeposit', [p, FUNDS], `create bench policy ${key}`);
    id = events(r.receipt, abi.manager, 'PolicyCreated')[0].args.id;
  } else {
    const alloc = await read(VAULT, vaultAbi, 'allocation', [id]);
    if (alloc < FUNDS) {
      await send(owner, token, abi.erc20, 'approve', [VAULT, FUNDS - alloc], `approve ${sym} top-up`);
      await send(owner, PM, abi.manager, 'topUpPolicy', [id, FUNDS - alloc], `top up policy #${id}`);
    }
  }
  policyIds[key] = id;
  const s = await read(m.adapter, abi.adapter, 'positionState', [positionId]);
  console.log(JSON.stringify({ market: key, policyId: id.toString(), debt: fmt(s.debt, 6, 2), hf: fmt(hfOf(s), 18, 4), funds: fmt(await read(VAULT, vaultAbi, 'allocation', [id]), 6, 2) }));
}

const c = (key, dropToHf, capBinding) => ({ policyId: policyIds[key].toString(), feed: MARKETS[key].debt === 'USDC' ? FEEDS.USD : FEEDS.EUR, basePrice: basePrices[key].toString(), dropToHf, expectedSymbol: MARKETS[key].debt, capBinding });
const U = 'mock-usdc', E = 'mock-eurc';
// A fall to HF 1.20 on a 32.00 loan wants 8.00 back, above the 5.00 cap, and 4.99 lifts the HF to 1.42; to HF 1.25 it
// wants 21.9 % of the debt (5.9 on the 27.01 left after the first run, so that one binds too; 4.8, 3.8, 2.9 and 2.3 after it).
const cases = marketKeys.length < 2 ? [] : mode === 'auto'
  ? [c(U, '1.20', true), c(E, '1.20', true), c(U, '1.25', false), c(E, '1.25', false), c(U, '1.25', false), c(E, '1.25', false),
     c(U, '1.25', false), c(E, '1.25', false), c(U, '1.25', false), c(E, '1.25', false), c(U, '1.25', false), c(E, '1.25', false)]
  : [c(U, '1.25', false), c(E, '1.25', false), c(U, '1.25', false), c(E, '1.25', false), c(U, '1.25', false)];
if (cases.length) await writeFile(resolve(ROOT, 'bench', 'cases.json'), JSON.stringify(cases, null, 2) + '\n');
console.log(JSON.stringify({ wrote: 'bench/cases.json', mode, cases: cases.length, manager: PM }));
