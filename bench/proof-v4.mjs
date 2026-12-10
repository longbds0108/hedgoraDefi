#!/usr/bin/env node
/**
 * B1 proof on contract v4, Arc Testnet: with identical loans, the protected one survives a price fall and the
 * unprotected one is liquidated. Real transactions; every figure in the output is read from chain.
 *
 *   node bench/proof-v4.mjs setup [USDC|EURC] # base price = the feed's current (live) price; liquidity; two identical loans
 *   node bench/proof-v4.mjs run USDC|EURC    # one proof: preview, create (permit), two price steps, liquidations
 *   node bench/proof-v4.mjs revoke USDC|EURC # revoke the run's policy (funds back to the owner's reserve) before the next phase
 *   node bench/proof-v4.mjs toosmall         # RepayTooSmall case: allocation 1.50, debt above 2.00; the keeper must not act
 *   node bench/proof-v4.mjs verify           # re-reads every recorded tx receipt (status, contract, event)
 *
 * Markets: the two mcirBTC markets (mock-usdc, mock-eurc). The wallets hold about 0.0006 of Circle's cirBTC in total;
 * a loan whose repayment at the trigger is at least 2.00 (v4 minimum) needs about 0.0005 per loan at today's price.
 * The feed refresher must be paused: the proof moves the price on purpose. It runs on Railway (service feed-refresher):
 * set FEED_REFRESHER_PAUSED=true there, wait for "due but paused" in its log, then run this with
 * FEED_REFRESHER_PAUSED_CONFIRMED=yes. Resume it afterwards (keeper/README.md, "Feed refresher on Railway").
 *
 * Wallets (keys in keeper/.env or contracts/.env, never printed): PROOF_PROTECTED_PRIVATE_KEY, PROOF_UNPROTECTED_PRIVATE_KEY,
 * FEED_OWNER_PRIVATE_KEY (moves the mock price), BENCH_EXECUTOR_PRIVATE_KEY (third party: funds, liquidates),
 * DEPLOYER_PRIVATE_KEY (supplies market liquidity). The hosted Hedgora keeper executes the protection.
 * Output: bench/results/<date>/proof-v4.json (raw) and proof-v4.md (generated from the JSON).
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { BaseError, ContractFunctionRevertedError, parseSignature } from 'viem';
import {
  EXPLORER, FEEDS, MARKETS, PM, ROOT, manifest, TOKENS, VAULT, WAD, abi, assertArcTestnet, events, fmt, hfOf, iso, json, permitAbi, pub, read, send,
  sleep, today, waitExecuted, wallet,
} from './lib.mjs';

const EXPECT = {
  PROOF_PROTECTED_PRIVATE_KEY: '0x42614A8782C36D94125d995f14BD12260e6E31D4',
  PROOF_UNPROTECTED_PRIVATE_KEY: '0x098Ca371DB842c725DE34a184BFF9aac743Ca9b1',
  BENCH_EXECUTOR_PRIVATE_KEY: '0xe56215b0b64bca8Bb0ee456314C0a8b32beC63d9',
  FEED_OWNER_PRIVATE_KEY: '0x0B9559b67F06F9e04F88423c6d67F3cA715DB4c4',
  DEPLOYER_PRIVATE_KEY: '0xB154F7928c3C38b2e44AaED02b63ee47952228Be',
};
const w = (name) => {
  const x = wallet(name);
  if (x.address.toLowerCase() !== EXPECT[name].toLowerCase()) throw new Error(`${name} is not the expected wallet ${EXPECT[name]}; stopping.`);
  return x;
};
const CASE = { USDC: { market: 'mock-usdc', feed: FEEDS.USD }, EURC: { market: 'mock-eurc', feed: FEEDS.EUR } };
const DEBT = 12_000_000n; // 12.00 per loan: at the 1.30 trigger the target 1.60 asks for 18.75 % of it, 2.25 (>= 2.00)
const START_HF = 16n * WAD / 10n; // 1.60
const STEP1_HF = 115n * WAD / 100n; // between the 1.30 trigger and 1.00
const STEP2_HF = 95n * WAD / 100n; // the unprotected loan falls below 1.00
const TRIGGER = 13n * WAD / 10n, TARGET = 16n * WAD / 10n;
const MIN_MAX_PER = 2_000_000n; // 2.00: minRepay(token) on v4, also the app's floor
const MIN_REPAY = 2_000_000n;
// The refresher runs on Railway, so this script cannot see whether it is paused: the operator confirms it.
const assertRefresherPaused = () => {
  if (process.env.FEED_REFRESHER_PAUSED_CONFIRMED !== 'yes') throw new Error('Pause the feed refresher first (Railway service feed-refresher: FEED_REFRESHER_PAUSED=true, then "due but paused" in its log), and run again with FEED_REFRESHER_PAUSED_CONFIRMED=yes. The proof moves the price on purpose.');
};

// PROOF_OUT_DIR is for rehearsals on a local fork, so they never write into bench/results.
const outDir = process.env.PROOF_OUT_DIR ? resolve(process.env.PROOF_OUT_DIR) : resolve(ROOT, 'bench', 'results', today());
const outJson = resolve(outDir, 'proof-v4.json');
const load = async () => JSON.parse(await readFile(outJson, 'utf8').catch(() => '{"runs":{}}'));
const save = async (data) => { await mkdir(outDir, { recursive: true }); await writeFile(outJson, json(data) + '\n'); await writeFile(resolve(outDir, 'proof-v4.md'), render(data)); };

const feedDecimals = async (feed) => Number(await read(feed, abi.feed, 'decimals'));
const priceUnits = async (feed, whole) => whole * 10n ** BigInt(await feedDecimals(feed));
const loanState = async (marketKey, user, blockNumber) => {
  const m = MARKETS[marketKey];
  const s = await read(m.adapter, abi.adapter, 'positionState', [await read(m.adapter, abi.adapter, 'positionIdOf', [user])], blockNumber);
  return { debt: s.debt, collateralValue: s.collateralValue, lt: s.lt, hf: hfOf(s), priceUpdatedAt: s.priceUpdatedAt };
};
const feedPrice = async (feed, blockNumber) => (await read(feed, abi.feed, 'latestRoundData', [], blockNumber))[1];

async function setup(only = 'both') {
  const picked = Object.entries(CASE).filter(([sym]) => only === 'both' || only === sym);
  if (!picked.length) throw new Error('usage: proof-v4.mjs setup [USDC|EURC|both]');
  await assertArcTestnet();
  assertRefresherPaused();
  const prot = w('PROOF_PROTECTED_PRIVATE_KEY'), unprot = w('PROOF_UNPROTECTED_PRIVATE_KEY'), bench = w('BENCH_EXECUTOR_PRIVATE_KEY');
  const deployer = w('DEPLOYER_PRIVATE_KEY');
  const data = await load();
  data.setup ??= {};
  const mc = TOKENS.mcirBTC.address;
  for (const [sym, c] of picked) {
    const m = MARKETS[c.market];
    const token = TOKENS[sym].address;
    // base price: the feed's current price, which the refresher kept on the live BTC price until it was paused
    const [, P0, , updatedAt] = await read(c.feed, abi.feed, 'latestRoundData');
    const dec = await feedDecimals(c.feed);
    const lt = await read(m.market, abi.market, 'lt');
    // collateral for DEBT at HF 1.60 at P0, identical for both wallets (8-dp mcirBTC)
    const coll = ((DEBT * START_HF / lt) * 10n ** BigInt(8 + dec - 6) + P0 - 1n) / P0;
    data.setup[sym] = { market: c.market, basePrice: P0.toString(), basePriceText: fmt(P0, dec, 2), feedUpdatedAt: iso(Number(updatedAt)), collateral: fmt(coll, 8, 8), debtTarget: fmt(DEBT, 6, 2) };
    // liquidity: what the two loans still need to borrow, plus 1.00
    let need = 0n;
    for (const x of [prot, unprot]) { const d = await read(m.market, abi.market, 'debtOf', [x.address]); if (d < DEBT) need += DEBT - d; }
    const liquidity = await read(token, abi.erc20, 'balanceOf', [m.market]);
    if (need > 0n && liquidity < need + 1_000_000n) {
      const gap = need + 1_000_000n - liquidity;
      // USDC: the deployer supplies, funded from the bench wallet (recorded). EURC: the bench wallet keeps its EURC for the
      // liquidation, so the protected wallet supplies from its own EURC (a market deposit, not a transfer between wallets).
      let supplier = deployer;
      if (sym === 'USDC') {
        const dBal = await read(token, abi.erc20, 'balanceOf', [deployer.address]);
        const keep = 500_000n; // USDC is also Arc's gas token
        if (dBal < gap + keep) {
          const t = await send(bench, token, abi.erc20, 'transfer', [deployer.address, gap + keep - dBal], `${sym} to deployer for liquidity`);
          (data.setup.transfers ??= []).push({ what: `${fmt(gap + keep - dBal, 6)} ${sym} bench → deployer (market liquidity)`, tx: t.hash, block: t.block.number.toString() });
        }
      } else supplier = prot;
      await send(supplier, token, abi.erc20, 'approve', [m.market, gap], `approve ${sym} supply`);
      const sup = await send(supplier, m.market, abi.market, 'supply', [gap], `supply ${fmt(gap, 6, 2)} ${sym} to ${c.market}`);
      (data.setup.liquidity ??= []).push({ market: c.market, supplier: supplier.address, amount: fmt(gap, 6), tx: sup.hash, block: sup.block.number.toString() });
    }
    for (const x of [prot, unprot]) {
      // 1. collateral up to `coll` (mint the test token if short)
      let held = await read(m.market, abi.market, 'collateralOf', [x.address]);
      if (held < coll) {
        const gap = coll - held;
        await send(x, mc, abi.erc20, 'mint', [x.address, gap], `mint ${fmt(gap, 8, 8)} mcirBTC`);
        await send(x, mc, abi.erc20, 'approve', [m.market, gap], `approve mcirBTC ${c.market}`);
        await send(x, m.market, abi.market, 'depositCollateral', [gap], `deposit collateral ${c.market}`);
      }
      // 2. debt to exactly DEBT
      const debt = await read(m.market, abi.market, 'debtOf', [x.address]);
      if (debt > DEBT) {
        await send(x, token, abi.erc20, 'approve', [m.market, debt - DEBT], `approve ${sym} repay`);
        await send(x, m.market, abi.market, 'repay', [x.address, debt - DEBT], `repay to ${fmt(DEBT, 6, 2)} ${c.market}`);
      } else if (debt < DEBT) {
        await send(x, m.market, abi.market, 'borrow', [DEBT - debt], `borrow to ${fmt(DEBT, 6, 2)} ${c.market}`);
      }
      // 3. extra collateral back, so both loans hold the same amount
      held = await read(m.market, abi.market, 'collateralOf', [x.address]);
      if (held > coll) await send(x, m.market, abi.market, 'withdrawCollateral', [held - coll], `withdraw extra collateral ${c.market}`);
      const st = await loanState(c.market, x.address);
      console.log(JSON.stringify({ wallet: x.name, market: c.market, debt: fmt(st.debt, 6), collateral: fmt(await read(m.market, abi.market, 'collateralOf', [x.address]), 8, 8), hf: fmt(st.hf, 18, 4), basePrice: fmt(P0, dec, 2) }));
    }
  }
  await save(data);
}

/** Simulates a third-party liquidation of `user` at one pinned block; the HF is read at that same block. */
async function simulateLiquidation(marketKey, user, liquidator, blockNumber) {
  const m = MARKETS[marketKey];
  const debt = await read(m.market, abi.market, 'debtOf', [user], blockNumber);
  const hf = fmt((await loanState(marketKey, user, blockNumber)).hf, 18, 4);
  const base = { simulated: true, atBlock: blockNumber.toString(), hf, note: 'simulated only; a transaction that reverts is not sent' };
  try {
    await pub.simulateContract({ account: liquidator.account, address: m.market, abi: abi.market, functionName: 'liquidate', args: [user, debt / 4n || 1n], blockNumber });
    return { ...base, reverted: false };
  } catch (e) {
    return { ...base, reverted: true, ...decodeRevert(e) };
  }
}

const secondRec = (again, cooldownEnds) => ({
  tx: again.log.transactionHash, block: again.block.number, time: iso(again.block.time), amount: fmt(again.log.args.amount, 6), tip: fmt(again.log.args.tip, 6),
  tipOverRepayPct: pct(again.log.args.tip, again.log.args.amount), hfBefore: fmt(again.log.args.hfBefore, 18, 4), hfAfter: fmt(again.log.args.hfAfter, 18, 4),
  cooldownEndedAt: iso(cooldownEnds), secondsAfterCooldown: again.block.time - cooldownEnds,
});

/** Fills secondExecution of a recorded run from chain logs (the first version of `run` stopped watching before the cooldown ended). */
async function second(sym) {
  const data = await load();
  const rec = data.runs[sym];
  if (!rec) throw new Error(`no recorded run for ${sym}`);
  const step2 = rec.steps.find((s) => s.step.startsWith('price step 2'));
  const again = await waitExecuted(BigInt(rec.policyId), BigInt(step2.block), 1);
  if (!again || BigInt(again.block.number) >= BigInt(rec.liquidateUnprotected.block)) { console.log('no second execution before the liquidation'); return; }
  rec.secondExecution = secondRec(again, Math.floor(Date.parse(rec.execution.time) / 1000) + 60);
  await save(data);
  console.log(json(rec.secondExecution));
}

/** Re-runs the protected-loan simulation of a recorded run at the block just before the unprotected liquidation. */
async function recheck(sym) {
  const data = await load();
  const rec = data.runs[sym];
  if (!rec) throw new Error(`no recorded run for ${sym}`);
  rec.liquidateProtected = await simulateLiquidation(rec.market, rec.protectedWallet, w('BENCH_EXECUTOR_PRIVATE_KEY'), BigInt(rec.liquidateUnprotected.block) - 1n);
  await save(data);
  console.log(json(rec.liquidateProtected));
}

function decodeRevert(e) {
  if (e instanceof BaseError) {
    const r = e.walk((x) => x instanceof ContractFunctionRevertedError);
    if (r instanceof ContractFunctionRevertedError) return { error: r.data?.errorName ?? r.reason ?? r.shortMessage, args: r.data?.args?.map(String) ?? [] };
  }
  return { error: e.shortMessage ?? e.message, args: [] };
}

async function run(sym) {
  await assertArcTestnet();
  const c = CASE[sym];
  if (!c) throw new Error('usage: proof-v4.mjs run USDC|EURC');
  assertRefresherPaused();
  const setupRec = (await load()).setup?.[sym];
  if (!setupRec) throw new Error(`Run setup ${sym} first.`);
  const m = MARKETS[c.market];
  const token = TOKENS[sym];
  const prot = w('PROOF_PROTECTED_PRIVATE_KEY'), unprot = w('PROOF_UNPROTECTED_PRIVATE_KEY'), bench = w('BENCH_EXECUTOR_PRIVATE_KEY'), feedOwner = w('FEED_OWNER_PRIVATE_KEY');
  const rec = { token: sym, market: c.market, marketAddress: m.market, adapter: m.adapter, feed: c.feed, manager: PM, protectedWallet: prot.address, unprotectedWallet: unprot.address, startedAt: new Date().toISOString(), steps: [] };
  const dec = await feedDecimals(c.feed);
  const P0 = BigInt(setupRec.basePrice);
  const priceText = (p) => fmt(p, dec, 2);

  // 0. fresh base price
  const base = await send(feedOwner, c.feed, abi.feed, 'setPrice', [P0], `base price ${sym}`);
  const p0 = await loanState(c.market, prot.address), u0 = await loanState(c.market, unprot.address);
  if (!p0.hf || !u0.hf) throw new Error('Run setup first: both loans need debt.');
  rec.steps.push({ step: 'base price', tx: base.hash, block: base.block.number, time: iso(base.block.time), price: priceText(P0), protected: { hf: fmt(p0.hf, 18, 4), debt: fmt(p0.debt, 6) }, unprotected: { hf: fmt(u0.hf, 18, 4), debt: fmt(u0.debt, 6) } });

  // 1. preview, then create with a permit: one signature for the approval, one transaction
  const positionId = await read(m.adapter, abi.adapter, 'positionIdOf', [prot.address]);
  const now = Number((await pub.getBlock()).timestamp);
  const params = (maxPer) => ({ adapter: m.adapter, positionId, trigger: TRIGGER, target: TARGET, maxPerExecution: maxPer, dailyLimit: 2n * maxPer, cooldown: 60, expiry: BigInt(now + 90 * 86400), tipBps: 10, tipMax: maxPer >= 1_000_000n ? 1_000_000n : maxPer, keeperOnly: false });
  // first preview without a budget limit: the repayment the trigger asks for
  const big = 10n ** 12n;
  const first = await read(PM, abi.manager, 'previewPolicy', [{ ...params(big), tipMax: 1_000_000n }, big]);
  if (first.skipAtTrigger !== 0 || first.repayAtTrigger < MIN_REPAY) throw new Error(`Loan too small: repayment at the trigger ${fmt(first.repayAtTrigger, 6)} (skip ${first.skipAtTrigger}); v4 needs >= 2.00.`);
  const roundUp = (x) => ((x + 9_999n) / 10_000n) * 10_000n; // to 0.01
  const maxPer = roundUp(first.repayAtTrigger) > MIN_MAX_PER ? roundUp(first.repayAtTrigger) : MIN_MAX_PER;
  const p = params(maxPer);
  // funds: two repayments at this size with their tips, rounded up to 0.01
  const DEPOSIT = roundUp(2n * (maxPer + (maxPer * 10n) / 10_000n + 10_000n));
  const preview = await read(PM, abi.manager, 'previewPolicy', [p, DEPOSIT]);
  const at = (ratio) => priceText((P0 * ratio) / WAD);
  rec.preview = {
    params: { trigger: '1.30', target: '1.60', maxPerExecution: fmt(maxPer, 6, 2), dailyLimit: fmt(2n * maxPer, 6, 2), cooldownSec: 60, expiresInDays: 90, tipBps: 10, tipMax: fmt(p.tipMax, 6, 2), keeperOnly: false, deposit: fmt(DEPOSIT, 6, 2) },
    hf: fmt(preview.hf, 18, 4), debt: fmt(preview.debt, 6), collateralValue: fmt(preview.collateralValue, 6),
    triggerPrice: at(preview.triggerPriceRatio), liquidationPrice: at(preview.liquidationPriceRatio), liquidationPriceAfter: at(preview.liquidationPriceRatioAfter),
    repayAtTrigger: fmt(preview.repayAtTrigger, 6), tipAtTrigger: fmt(preview.tipAtTrigger, 6), skipAtTrigger: preview.skipAtTrigger, hfAfter: fmt(preview.hfAfter, 18, 4), readAtPrice: priceText(P0),
  };
  const [name, version, nonce] = await Promise.all([read(token.address, permitAbi, 'name'), read(token.address, permitAbi, 'version'), read(token.address, permitAbi, 'nonces', [prot.address])]);
  const deadline = BigInt(now + 3600);
  const signature = await prot.client.signTypedData({
    account: prot.account,
    domain: { name, version, chainId: 5042002, verifyingContract: token.address },
    types: { Permit: [{ name: 'owner', type: 'address' }, { name: 'spender', type: 'address' }, { name: 'value', type: 'uint256' }, { name: 'nonce', type: 'uint256' }, { name: 'deadline', type: 'uint256' }] },
    primaryType: 'Permit',
    message: { owner: prot.address, spender: VAULT, value: DEPOSIT, nonce, deadline },
  });
  const { v, r, s } = parseSignature(signature);
  const created = await send(prot, PM, abi.manager, 'createPolicyWithDepositPermit', [p, DEPOSIT, deadline, Number(v), r, s], `create policy with permit ${sym}`);
  const id = events(created.receipt, abi.manager, 'PolicyCreated')[0].args.id;
  rec.policyId = id.toString();
  rec.steps.push({ step: 'create policy (permit, 1 tx)', tx: created.hash, block: created.block.number, time: iso(created.block.time), policyId: id.toString(), allocation: fmt(await read(VAULT, vaultAbi, 'allocation', [id]), 6, 2) });

  // 2. price step 1: both loans to HF about 1.15; the keeper should repay the protected one
  const P1 = (P0 * STEP1_HF) / p0.hf;
  const s1 = await send(feedOwner, c.feed, abi.feed, 'setPrice', [P1], `price step 1 ${sym}`);
  const p1 = await loanState(c.market, prot.address, s1.block.number), u1 = await loanState(c.market, unprot.address, s1.block.number);
  rec.steps.push({ step: 'price step 1 (to HF ~1.15)', tx: s1.hash, block: s1.block.number, time: iso(s1.block.time), price: priceText(P1), protected: { hf: fmt(p1.hf, 18, 4), debt: fmt(p1.debt, 6) }, unprotected: { hf: fmt(u1.hf, 18, 4), debt: fmt(u1.debt, 6) }, how: 'price1 = base × 1.15 / HF(base); HF is linear in the collateral price' });
  // The owner's rule for this proof: if the hosted keeper has not executed within 60 s, stop and report; no retries.
  const ex = await waitExecuted(id, s1.block.number, 60_000);
  if (!ex) throw new Error(`No ProtectionExecuted for policy ${id} within 60 s of block ${s1.block.number} (price left at step 1, policy live); stopping as agreed.`);
  const a = ex.log.args;
  const gasCost = ex.receipt.gasUsed * ex.receipt.effectiveGasPrice;
  const tipWei = a.tip * 10n ** 12n;
  rec.execution = {
    tx: ex.log.transactionHash, block: ex.block.number, time: iso(ex.block.time), executor: a.keeper, amount: fmt(a.amount, 6), tip: fmt(a.tip, 6),
    hfBefore: fmt(a.hfBefore, 18, 4), hfAfter: fmt(a.hfAfter, 18, 4), debtBefore: fmt(a.debtBefore, 6), debtAfter: fmt(a.debtAfter, 6),
    gasUsed: ex.receipt.gasUsed.toString(), effectiveGasPriceGwei: fmt(ex.receipt.effectiveGasPrice, 9, 3), gasCostUsdc: fmt(gasCost, 18, 7),
    tipOverGas: (Number((tipWei * 10_000n) / gasCost) / 10_000).toFixed(4), tipOverRepayPct: pct(a.tip, a.amount), blocksAfterPriceStep: (ex.block.number - s1.block.number).toString(), secondsAfterPriceStep: ex.block.time - s1.block.time,
  };

  // 3. price step 2: the unprotected loan below HF 1.00
  const P2 = (P0 * STEP2_HF) / u0.hf;
  const s2 = await send(feedOwner, c.feed, abi.feed, 'setPrice', [P2], `price step 2 ${sym}`);
  const p2 = await loanState(c.market, prot.address, s2.block.number), u2 = await loanState(c.market, unprot.address, s2.block.number);
  rec.steps.push({ step: 'price step 2 (unprotected to HF ~0.95)', tx: s2.hash, block: s2.block.number, time: iso(s2.block.time), price: priceText(P2), protected: { hf: fmt(p2.hf, 18, 4), debt: fmt(p2.debt, 6) }, unprotected: { hf: fmt(u2.hf, 18, 4), debt: fmt(u2.debt, 6) }, how: 'price2 = base × 0.95 / HF_unprotected(base)' });
  if (p2.hf <= TRIGGER) {
    // the policy's 60 s cooldown runs from the first execution: wait for it to end, then up to 60 s more
    const cooldownEnds = ex.block.time + 60;
    const waitMs = Math.max(0, cooldownEnds - s2.block.time) * 1000 + 60_000;
    const again = await waitExecuted(id, s2.block.number, waitMs);
    if (again) rec.secondExecution = secondRec(again, cooldownEnds);
  }

  // 4. liquidations by a third party: simulate on the protected loan (expected NotLiquidatable), send on the unprotected one
  rec.liquidateProtected = await simulateLiquidation(c.market, prot.address, bench, await pub.getBlockNumber({ cacheTime: 0 }));
  const debtU = await read(m.market, abi.market, 'debtOf', [unprot.address]);
  const [, hfU, maxRepayU] = await read(m.market, abi.market, 'previewLiquidation', [unprot.address, debtU]);
  if (maxRepayU === 0n) throw new Error(`Unprotected loan is not liquidatable (HF ${fmt(hfU, 18, 4)}).`);
  // the third party repays as much as the close factor allows, or what it holds if that is less
  const benchBal = await read(token.address, abi.erc20, 'balanceOf', [bench.address]);
  const maxRepay = maxRepayU < benchBal ? maxRepayU : benchBal;
  if (maxRepay === 0n) throw new Error(`The bench wallet holds no ${sym} to liquidate with.`);
  await send(bench, token.address, abi.erc20, 'approve', [m.market, maxRepay], `approve liquidation ${sym}`);
  const liq = await send(bench, m.market, abi.market, 'liquidate', [unprot.address, maxRepay], `liquidate unprotected ${sym}`);
  const le = events(liq.receipt, abi.market, 'Liquidated')[0].args;
  rec.liquidateUnprotected = { tx: liq.hash, block: liq.block.number, time: iso(liq.block.time), liquidator: bench.address, closeFactorMax: fmt(maxRepayU, 6), repaid: fmt(le.repaid, 6), seizedCirBTC: fmt(le.collateralSeized, 8, 8), hfBefore: fmt(le.hfBefore, 18, 4) };

  // 5. back to the base price
  const back = await send(feedOwner, c.feed, abi.feed, 'setPrice', [P0], `restore base price ${sym}`);
  rec.steps.push({ step: 'restore base price', tx: back.hash, block: back.block.number, time: iso(back.block.time), price: priceText(P0) });
  rec.blocksPriceDropToExecution = rec.execution.blocksAfterPriceStep;
  rec.finishedAt = new Date().toISOString();

  const data = await load();
  data.runs[sym] = rec;
  data.generatedBy = 'bench/proof-v4.mjs';
  await save(data);
  console.log(json({ token: sym, policyId: rec.policyId, execution: rec.execution.tx, liquidation: rec.liquidateUnprotected.tx }));
}

/** Revokes a recorded run's policy, so the shared feed can move for the next phase without it acting. */
async function revoke(sym) {
  await assertArcTestnet();
  const data = await load();
  const rec = data.runs[sym];
  if (!rec?.policyId) throw new Error(`no recorded run for ${sym}`);
  const id = BigInt(rec.policyId);
  const pol = await read(PM, abi.manager, 'policy', [id]);
  if (STATUS[Number(pol.status)] === 'revoked') { console.log(`policy #${id} is already revoked`); return; }
  const left = await read(VAULT, vaultAbi, 'allocation', [id]);
  const r = await send(w('PROOF_PROTECTED_PRIVATE_KEY'), PM, abi.manager, 'revokePolicy', [id], `revoke #${id}`);
  rec.revoke = { tx: r.hash, block: r.block.number, time: iso(r.block.time), fundsReturnedToReserve: fmt(left, 6) };
  await save(data);
  console.log(json(rec.revoke));
}

const vaultAbi = [{ type: 'function', name: 'allocation', stateMutability: 'view', inputs: [{ type: 'uint256' }], outputs: [{ type: 'uint256' }] }];
// tip as a percentage of the repayment, 3 decimals; the contract's minimum tip (0.01) makes it larger on small repayments
const pct = (tip, amount) => (amount ? (Number((tip * 1_000_000n) / amount) / 10_000).toFixed(3) : '0.000');
const STATUS = ['none', 'active', 'paused', 'revoked'];
const tipNote = (amount, tipPct) => `tip / repay ${tipPct} %${Number(amount) < 2 ? ` (repayment below 2.00, so the tip is ${Number(tipPct) > 0.5 ? 'above' : 'not above'} 0.5 %: the 0.01 minimum tip dominates)` : ''}`;

/**
 * RepayTooSmall on chain: the protected wallet's USDC loan (after the B1 run, its policy revoked) gets a policy funded
 * with 1.50 only (max per repayment 5.00, valid on v4). A price step makes the loan want more than 2.00; the funds allow
 * 1.49 + 0.01 tip, so quote() says RepayTooSmall. The hosted keeper keeps running: for 60 s no ProtectionExecuted
 * may appear. Then the price is restored and the policy revoked.
 */
async function tooSmall() {
  await assertArcTestnet();
  assertRefresherPaused();
  const sym = 'USDC', c = CASE[sym], m = MARKETS[c.market], token = TOKENS[sym];
  const prot = w('PROOF_PROTECTED_PRIVATE_KEY'), bench = w('BENCH_EXECUTOR_PRIVATE_KEY'), feedOwner = w('FEED_OWNER_PRIVATE_KEY');
  const data = await load();
  const P0 = BigInt(data.setup?.[sym]?.basePrice ?? 0n);
  if (!P0) throw new Error('Run setup USDC first.');
  const dec = await feedDecimals(c.feed);
  const positionId = await read(m.adapter, abi.adapter, 'positionIdOf', [prot.address]);
  if ((await read(PM, abi.manager, 'livePolicyOf', [m.adapter, positionId])) !== 0n) throw new Error('The loan already has a live v4 policy: revoke it first.');
  const base = await send(feedOwner, c.feed, abi.feed, 'setPrice', [P0], 'base price (RepayTooSmall)');
  const st0 = await loanState(c.market, prot.address);
  const ALLOC = 1_500_000n, MAXPER = 5_000_000n;
  const now = Number((await pub.getBlock()).timestamp);
  const p = { adapter: m.adapter, positionId, trigger: TRIGGER, target: TARGET, maxPerExecution: MAXPER, dailyLimit: 2n * MAXPER, cooldown: 60, expiry: BigInt(now + 7 * 86400), tipBps: 10, tipMax: 1_000_000n, keeperOnly: false };
  await send(prot, token.address, abi.erc20, 'approve', [VAULT, ALLOC], 'approve USDC 1.50');
  const created = await send(prot, PM, abi.manager, 'createPolicyWithDeposit', [p, ALLOC], 'create policy funded with 1.50');
  const id = events(created.receipt, abi.manager, 'PolicyCreated')[0].args.id;
  const P1 = (P0 * STEP1_HF) / st0.hf;
  const step = await send(feedOwner, c.feed, abi.feed, 'setPrice', [P1], 'price step (RepayTooSmall)');
  const q = await read(PM, abi.manager, 'quote', [id], step.block.number);
  const SK = ['None', 'NotActive', 'Expired', 'Cooldown', 'AdapterDisabled', 'OwnerChanged', 'WrongToken', 'NoDebt', 'StalePrice', 'AboveTrigger', 'NothingToRepay', 'RepayTooSmall'];
  let sim;
  try { await pub.simulateContract({ account: bench.account, address: PM, abi: abi.manager, functionName: 'executeProtection', args: [id, 1], blockNumber: step.block.number }); sim = { reverted: false, error: 'none', args: [] }; }
  catch (e) { sim = { reverted: true, ...decodeRevert(e) }; }
  const t0 = Date.now();
  const seen = await waitExecuted(id, step.block.number, 60_000);
  const watchedUntil = await pub.getBlockNumber({ cacheTime: 0 });
  const restore = await send(feedOwner, c.feed, abi.feed, 'setPrice', [P0], 'restore base price (RepayTooSmall)');
  const revoke = await send(prot, PM, abi.manager, 'revokePolicy', [id], `revoke #${id}`);
  data.tooSmall = {
    policyId: id.toString(), market: c.market, feed: c.feed, owner: prot.address, allocation: fmt(ALLOC, 6, 2), maxPerExecution: fmt(MAXPER, 6, 2),
    base: { tx: base.hash, block: base.block.number, price: fmt(P0, dec, 2) },
    create: { tx: created.hash, block: created.block.number },
    priceStep: { tx: step.hash, block: step.block.number, time: iso(step.block.time), price: fmt(P1, dec, 2) },
    quote: { block: step.block.number.toString(), skip: SK[q.skip] ?? String(q.skip), hf: fmt(q.hf, 18, 4), debt: fmt(q.debt, 6), desired: fmt(q.desired, 6), amount: fmt(q.amount, 6), tip: fmt(q.tip, 6) },
    simulatedExecute: { by: bench.address, atBlock: step.block.number.toString(), ...sim },
    executionsSeen: seen ? 1 : 0, executionTx: seen?.log.transactionHash ?? null, watchedUntilBlock: watchedUntil.toString(), watchedSeconds: Math.round((Date.now() - t0) / 1000),
    restore: { tx: restore.hash, block: restore.block.number }, revoke: { tx: revoke.hash, block: revoke.block.number },
  };
  await save(data);
  console.log(json(data.tooSmall));
  if (q.skip !== 11 || seen) throw new Error('RepayTooSmall case did not behave as expected; see proof-v4.json.');
}

async function verify() {
  const data = await load();
  const checks = [];
  const check = async (label, hash, to, contractAbi, eventName) => {
    const r = await pub.getTransactionReceipt({ hash });
    const okTo = r.to?.toLowerCase() === to.toLowerCase();
    const okEvent = !eventName || events(r, contractAbi, eventName).length > 0;
    checks.push({ label, hash, status: r.status, to: r.to, expectedTo: to, event: eventName ?? null, ok: r.status === 'success' && okTo && okEvent });
  };
  for (const rec of Object.values(data.runs)) {
    if (!rec.steps) continue;
    for (const s of rec.steps) await check(`${rec.token} ${s.step}`, s.tx, s.step.startsWith('create') ? PM : rec.feed, s.step.startsWith('create') ? abi.manager : abi.feed, s.step.startsWith('create') ? 'PolicyCreated' : null);
    await check(`${rec.token} execute`, rec.execution.tx, PM, abi.manager, 'ProtectionExecuted');
    await check(`${rec.token} liquidate unprotected`, rec.liquidateUnprotected.tx, rec.marketAddress, abi.market, 'Liquidated');
    if (rec.secondExecution) await check(`${rec.token} second execute`, rec.secondExecution.tx, PM, abi.manager, 'ProtectionExecuted');
    if (rec.revoke) await check(`${rec.token} revoke policy #${rec.policyId}`, rec.revoke.tx, PM, abi.manager, 'PolicyStatusChanged');
  }
  if (data.tooSmall) {
    const t = data.tooSmall;
    await check('RepayTooSmall create', t.create.tx, PM, abi.manager, 'PolicyCreated');
    await check('RepayTooSmall price step', t.priceStep.tx, t.feed, abi.feed, null);
    await check('RepayTooSmall restore price', t.restore.tx, t.feed, abi.feed, null);
    await check('RepayTooSmall revoke', t.revoke.tx, PM, abi.manager, 'PolicyStatusChanged');
  }
  const unprot = Object.values(data.runs)[0]?.unprotectedWallet;
  if (unprot) {
    const ids = await read(PM, abi.manager, 'policiesOf', [unprot]);
    const history = [];
    for (const id of ids) history.push({ id: id.toString(), status: STATUS[Number((await read(PM, abi.manager, 'policy', [id])).status)], allocation: fmt(await read(VAULT, vaultAbi, 'allocation', [id]), 6, 2) });
    const live = [];
    for (const m of Object.values(MARKETS)) live.push((await read(PM, abi.manager, 'livePolicyOf', [m.adapter, await read(m.adapter, abi.adapter, 'positionIdOf', [unprot])])).toString());
    data.unprotectedHistory = { wallet: unprot, policies: history, livePolicies: live.filter((x) => x !== '0').length, readAt: (await pub.getBlockNumber()).toString() };
  }
  data.verified = { at: new Date().toISOString(), allOk: checks.every((c) => c.ok), checks };
  await save(data);
  console.log(json(data.verified));
  if (!data.verified.allOk) process.exit(1);
}

function render(data) {
  const link = (h) => `[\`${h.slice(0, 10)}…\`](${EXPLORER}/tx/${h})`;
  const lines = ['# v4 proof: protected loan survives, unprotected loan is liquidated', '', `Generated by \`bench/proof-v4.mjs\` from \`proof-v4.json\`. Arc Testnet, ProtectionManager v4 \`${PM}\`. Every value is read from chain. Base price = the feed's live BTC price at setup (feed refresher, Coinbase), then moved on purpose.`, ''];
  for (const rec of Object.values(data.runs)) {
    const e = rec.execution, l = rec.liquidateUnprotected, lp = rec.liquidateProtected;
    lines.push(`## ${rec.token} (${rec.market}, policy #${rec.policyId})`, '');
    lines.push(`Preview before creating (at ${rec.preview.readAtPrice}): HF ${rec.preview.hf}, acts below ${rec.preview.triggerPrice}, liquidation price ${rec.preview.liquidationPrice} → ${rec.preview.liquidationPriceAfter} after a repayment of ${rec.preview.repayAtTrigger} (+ tip ${rec.preview.tipAtTrigger}), HF after ${rec.preview.hfAfter}. Terms: ${json(rec.preview.params).replace(/\n\s*/g, ' ')}.`, '');
    lines.push('| Step | Tx | Block | Time (UTC) | Price | Protected HF / debt | Unprotected HF / debt |', '|---|---|---:|---|---:|---|---|');
    for (const s of rec.steps) lines.push(`| ${s.step} | ${link(s.tx)} | ${s.block} | ${s.time} | ${s.price ?? ''} | ${s.protected ? `${s.protected.hf} / ${s.protected.debt}` : s.policyId ? `policy #${s.policyId}, funds ${s.allocation}` : ''} | ${s.unprotected ? `${s.unprotected.hf} / ${s.unprotected.debt}` : ''} |`);
    const who = e.executor.toLowerCase() === manifest.keeper.address.toLowerCase() ? `the Hedgora keeper (${e.executor})` : `${e.executor}`;
    lines.push('', `- Execution by ${who} ${link(e.tx)} at block ${e.block}, ${e.blocksAfterPriceStep} blocks (${e.secondsAfterPriceStep} s) after price step 1: repaid ${e.amount} ${rec.token}, tip ${e.tip}, HF ${e.hfBefore} → ${e.hfAfter}, debt ${e.debtBefore} → ${e.debtAfter}. Gas ${e.gasUsed} × ${e.effectiveGasPriceGwei} gwei = ${e.gasCostUsdc} USDC; tip / gas ${e.tipOverGas}${rec.token === 'USDC' ? '' : ` (tip in ${rec.token}, gas in USDC: a ratio of token units, not converted at an exchange rate)`}; ${tipNote(e.amount, e.tipOverRepayPct)}.`);
    if (rec.secondExecution) { const x = rec.secondExecution; lines.push(`- Second execution after price step 2: ${link(x.tx)} at block ${x.block}${x.cooldownEndedAt ? `, ${x.secondsAfterCooldown} s after the policy's 60 s cooldown ended (${x.cooldownEndedAt})` : ''}: repaid ${x.amount}, tip ${x.tip}, ${tipNote(x.amount, x.tipOverRepayPct)}, HF ${x.hfBefore ?? ''} → ${x.hfAfter}.`); }
    lines.push(`- Liquidating the protected loan (simulated at block ${lp.atBlock}, HF ${lp.hf}): ${lp.reverted ? `reverts \`${lp.error}(${lp.args.join(', ')})\`` : 'did NOT revert'}. Not sent.`);
    lines.push(`- Liquidating the unprotected loan: ${link(l.tx)} at block ${l.block}, HF before ${l.hfBefore}, repaid ${l.repaid} ${rec.token}${l.closeFactorMax && l.closeFactorMax !== l.repaid ? ` (the close factor allowed ${l.closeFactorMax}; the liquidator repaid what it held)` : ''}, seized ${l.seizedCirBTC} mcirBTC.`);
    if (rec.revoke) lines.push(`- Policy #${rec.policyId} revoked after the run ${link(rec.revoke.tx)} at block ${rec.revoke.block}; ${rec.revoke.fundsReturnedToReserve} ${rec.token} back to the owner's reserve.`);
    lines.push('');
  }
  const h = data.unprotectedHistory;
  if (h) lines.push(`Unprotected wallet \`${h.wallet}\` (read at block ${h.readAt}): ${h.livePolicies} live policies on v4${h.policies.length ? `; policies ${h.policies.map((x) => `#${x.id} (${x.status})`).join(', ')}` : ', and none ever created'}.`, '');
  const t = data.tooSmall;
  if (t) {
    lines.push('## RepayTooSmall: funds under 2.00, debt above 2.00', '');
    lines.push(`Policy #${t.policyId} on ${t.market} (${t.owner}): allocation ${t.allocation}, max per repayment ${t.maxPerExecution}, debt ${t.quote.debt}. Price step ${link(t.priceStep.tx)} at block ${t.priceStep.block} moved the HF to ${t.quote.hf}. \`quote(${t.policyId})\` at block ${t.quote.block}: skip **${t.quote.skip}**, desired ${t.quote.desired}, amount ${t.quote.amount}, tip ${t.quote.tip}. A third-party \`executeProtection\` simulated at that block reverts \`${t.simulatedExecute.error}(${t.simulatedExecute.args.join(', ')})\`. ProtectionExecuted events for this policy from block ${t.priceStep.block} to ${t.watchedUntilBlock} (${t.watchedSeconds} s, hosted keeper running): **${t.executionsSeen}**. Then: price restored ${link(t.restore.tx)}, policy revoked ${link(t.revoke.tx)} (funds back to the owner's reserve).`, '');
    if (t.keeperLog) lines.push(`Hosted keeper log (Railway, \`${t.keeperLog.file}\`, blocks ${t.keeperLog.firstBlock}–${t.keeperLog.lastBlock}): ${t.keeperLog.rounds} rounds listed policy #${t.policyId}, ${t.keeperLog.repayTooSmall} of them with skip RepayTooSmall (from the price step to the restore) and ${t.keeperLog.aboveTrigger} with AboveTrigger (before the step, after the restore); none sent a transaction.`, '');
  }
  if (data.verified) lines.push(`Receipts re-read with eth_getTransactionReceipt at ${data.verified.at}: ${data.verified.allOk ? 'all status 1, right contract, expected event' : 'SOME CHECKS FAILED'} (${data.verified.checks.length} transactions).`, '');
  return lines.join('\n');
}

const cmd = process.argv[2];
if (cmd === 'setup') await setup(process.argv[3] ?? 'both');
else if (cmd === 'run') await run(process.argv[3]);
else if (cmd === 'verify') await verify();
else if (cmd === 'recheck') await recheck(process.argv[3]);
else if (cmd === 'toosmall') await tooSmall();
else if (cmd === 'revoke') await revoke(process.argv[3]);
else if (cmd === 'second') await second(process.argv[3]);
else { console.error('usage: proof-v4.mjs setup | run USDC|EURC | revoke USDC|EURC | toosmall | verify'); process.exit(2); }
