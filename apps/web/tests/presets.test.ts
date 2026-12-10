/**
 * Form floor for "Max per repayment" and the low-funds warning (lib/presets.ts). Run with: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_PER_EXECUTION_TOO_LOW, MIN_MAX_PER_EXECUTION, fundsAlmostEmpty, maxPerExecutionError, minMaxPerExecution, minTipShareBps,
} from '../lib/presets.ts';
import { DEFAULT_TIP_BPS, DEFAULT_TIP_MAX_6DP, MIN_TIP_6DP, tipFor } from '../lib/tip.ts';

test('the floor is 2.00 in the token decimals', () => {
  assert.equal(MIN_MAX_PER_EXECUTION, 2_000_000n);
  assert.equal(minMaxPerExecution(6), 2_000_000n);
  assert.equal(minMaxPerExecution(18), 2n * 10n ** 18n);
});

test('the form refuses less than 2.00 with the documented message, and accepts 2.00', () => {
  assert.equal(maxPerExecutionError(1_999_999n, 6), MAX_PER_EXECUTION_TOO_LOW);
  assert.equal(maxPerExecutionError(20_000n, 6), MAX_PER_EXECUTION_TOO_LOW); // 0.02: the example from the review
  assert.equal(maxPerExecutionError(2_000_000n, 6), null);
  assert.equal(maxPerExecutionError(0n, 6), 'Enter an amount above zero');
  assert.equal(maxPerExecutionError(null, 6), 'Enter an amount above zero');
  assert.match(MAX_PER_EXECUTION_TOO_LOW, /^At least 2\.00 so the executor tip stays under 0\.5 % of each repayment\.$/);
});

test('at the floor the default tip is at most 0.5 % of the repayment; below it the share grows to 100 %', () => {
  const atFloor = tipFor(MIN_MAX_PER_EXECUTION, DEFAULT_TIP_BPS, DEFAULT_TIP_MAX_6DP);
  assert.equal(atFloor, MIN_TIP_6DP); // 0.01 on 2.00
  assert.ok(atFloor * 10_000n <= MIN_MAX_PER_EXECUTION * 50n);
  assert.equal(minTipShareBps(2_000_000n), 50n);
  assert.equal(minTipShareBps(1_000_000n), 100n);
  // The case from the review: repaying 0.005 pays a 0.005 tip, the whole repayment.
  assert.equal(tipFor(5_000n, DEFAULT_TIP_BPS, DEFAULT_TIP_MAX_6DP), 5_000n);
  for (let a = 2_000_000n; a <= 50_000_000n; a += 250_000n) {
    const t = tipFor(a, DEFAULT_TIP_BPS, DEFAULT_TIP_MAX_6DP);
    assert.ok(t * 10_000n <= a * 50n, `tip ${t} on ${a} is above 0.5 %`);
  }
});

test('funds are almost empty below 2.00, including zero', () => {
  assert.equal(fundsAlmostEmpty(0n, 6), true);
  assert.equal(fundsAlmostEmpty(1_990_000n, 6), true);
  assert.equal(fundsAlmostEmpty(2_000_000n, 6), true);  // 2.00 with the default tip repays 1.99: refused
  assert.equal(fundsAlmostEmpty(2_010_000n, 6), false);
  assert.equal(fundsAlmostEmpty(2_000_000n, 6, { tipBps: 0, tipMax: 0n }), false); // no tip: 2.00 repays 2.00
});

/* ---------- presets, defaults and price figures ---------- */
import {
  PRESETS, WAD, coversFallTo, defaultTerms, distanceToLiquidationPct, fmtMoney, liquidationPrice, maxFunds, openTerms, previewLocal, priceAt,
  repaymentsCovered, sizeRepayment, sizeSkip, suggestedFunds,
} from '../lib/presets.ts';

// previewPolicy as returned on chain (Arc Testnet fork, contract v3, EURC loan of the proof setup at a 74,000 price):
// debt 5.550001, collateral value 11.100000, LT 0.80, terms Balanced 1.30 / 1.60, max 2.00, daily 4.00, funds 4.00.
const S = { debt: 5_550_001n, collateralValue: 11_100_000n, lt: 8n * WAD / 10n };
const T = { trigger: PRESETS.balanced.trigger, target: PRESETS.balanced.target, maxPerExecution: 2_000_000n, dailyLimit: 4_000_000n, tipBps: 10, tipMax: 1_000_000n };
const PRICE = 74_000n * 10n ** 8n; // feed units, 8 dp

test('previewLocal reproduces the on-chain previewPolicy figures (v3 sizing; v4 refuses the same repayment)', () => {
  // v3 previewPolicy returned a repayment of 1.040626 with a 0.01 tip here (0.96 %)
  const sized = sizeRepayment(S.debt, (S.debt * T.trigger) / S.lt, S.lt, T.target, 2_000_000n, T.tipBps, T.tipMax);
  assert.equal(sized.amount, 1_040_626n);
  assert.equal(sized.tip, 10_000n);
  // v4: under 2.00 and not a payoff of the 5.55 debt, so nothing would be repaid at the trigger
  const p = previewLocal(S, T, 4_000_000n);
  assert.equal(p.skipAtTrigger, 'RepayTooSmall');
  assert.equal(p.repayAtTrigger, 0n);
  assert.equal(p.tipAtTrigger, 0n);
  const two = (x: bigint) => (Number(x) / 1e8).toFixed(2); // 8-dp price to 2 dp, rounded like the proof script
  assert.equal(two(priceAt(PRICE, p.triggerPriceRatio)), '60125.01');
  assert.equal(two(priceAt(PRICE, p.liquidationPriceRatio)), '46250.01');
  assert.equal(two(priceAt(PRICE, p.liquidationPriceRatioAfter)), '46250.01', 'nothing repaid: the liquidation price does not move');
});

test('v4 sizeSkip: refuses under 2.00 unless the repayment clears the debt', () => {
  assert.equal(sizeSkip(0n, 5_000_000n, 6), 'NothingToRepay');
  assert.equal(sizeSkip(1_999_999n, 5_000_000n, 6), 'RepayTooSmall');
  assert.equal(sizeSkip(2_000_000n, 5_000_000n, 6), 'None');
  assert.equal(sizeSkip(1_500_000n, 1_500_000n, 6), 'None', 'a final payoff under 2.00 is allowed');
  // a larger loan: the same terms repay >= 2.00 at the trigger and are executable
  const big = { debt: 55_500_010n, collateralValue: 111_000_000n, lt: S.lt };
  const p = previewLocal(big, { ...T, maxPerExecution: 20_000_000n, dailyLimit: 40_000_000n }, 40_000_000n);
  assert.equal(p.skipAtTrigger, 'None');
  assert.ok(p.repayAtTrigger >= 2_000_000n);
  assert.ok(p.tipAtTrigger * 10_000n <= p.repayAtTrigger * 50n, 'tip <= 0.5 %');
});

test('presets: Safe 1.50/1.80, Balanced 1.30/1.60, Minimal 1.15/1.40', () => {
  assert.deepEqual([PRESETS.safe.trigger, PRESETS.safe.target], [15n * WAD / 10n, 18n * WAD / 10n]);
  assert.deepEqual([PRESETS.balanced.trigger, PRESETS.balanced.target], [13n * WAD / 10n, 16n * WAD / 10n]);
  assert.deepEqual([PRESETS.minimal.trigger, PRESETS.minimal.target], [115n * WAD / 100n, 14n * WAD / 10n]);
  // a higher trigger acts at a higher price
  const at = (k: keyof typeof PRESETS) => previewLocal(S, openTerms(PRESETS[k], 6), 10n ** 18n).triggerPriceRatio;
  assert.ok(at('safe') > at('balanced') && at('balanced') > at('minimal'));
});

test('suggested funds: 2 × the repayment at the trigger, rounded up to the cent, never under 2.01 (2.00 plus the fee)', () => {
  assert.equal(suggestedFunds(1_040_626n, 6), 2_090_000n); // 2.081252 → 2.09
  assert.equal(suggestedFunds(400_000n, 6), 2_010_000n);   // 0.80 → floor 2.01 (2.00 plus the 0.01 tip)
  assert.equal(suggestedFunds(5_000_000n, 6), 10_000_000n);
});

test('max funds keeps 0.10 USDC for gas, nothing for EURC', () => {
  assert.equal(maxFunds(5_000_000n, 'USDC'), 4_900_000n);
  assert.equal(maxFunds(50_000n, 'USDC'), 0n);
  assert.equal(maxFunds(5_000_000n, 'EURC'), 5_000_000n);
});

test('default terms: max per repayment rounded up, at least 2.01, at most the funds; daily 2× within the funds', () => {
  const d = defaultTerms(PRESETS.balanced, 1_040_626n, 4_000_000n, 6)!;
  assert.equal(d.maxPerExecution, 2_010_000n); // 1.05 → floor 2.01 (a 2.00 repayment plus the 0.01 tip)
  assert.equal(d.dailyLimit, 4_000_000n);      // 2× = 4.02 capped at the funds
  assert.equal(d.cooldown, 60); assert.equal(d.expiryDays, 90); assert.equal(d.keeperOnly, false); assert.equal(d.tipBps, 10);
  const big = defaultTerms(PRESETS.balanced, 3_456_789n, 5_000_000n, 6)!;
  assert.equal(big.maxPerExecution, 3_460_000n); // rounded up to the cent
  assert.equal(big.dailyLimit, 5_000_000n);      // 2× = 6.92 capped at the funds
  const capped = defaultTerms(PRESETS.balanced, 9_000_000n, 3_000_000n, 6)!;
  assert.equal(capped.maxPerExecution, 3_000_000n); // at most the funds
  assert.equal(capped.dailyLimit, 3_000_000n);
  assert.equal(defaultTerms(PRESETS.balanced, 1_000_000n, 1_990_000n, 6), null); // funds under 2.01
  assert.ok(big.tipMax <= big.maxPerExecution);
});

test('covers a fall to: the liquidation price after the funds are repaid, below the current one', () => {
  const z = coversFallTo(PRICE, S, 4_000_000n, T)!;
  const liq = liquidationPrice(PRICE, S)!;
  assert.ok(z < liq, 'funds lower the liquidation price');
  // 4.00 in two repayments of 2.00, each with the 0.01 floor tip: 3.98 repaid, debt 1.570001
  assert.equal(z, liquidationPrice(PRICE, { ...S, debt: 1_570_001n }));
});

test('repayments covered, distance to liquidation, money format', () => {
  assert.equal(repaymentsCovered(4_000_000n, 1_040_626n, 10_000n), 3);
  assert.equal(repaymentsCovered(0n, 1n, 0n), 0);
  assert.equal(distanceToLiquidationPct(100n, 60n), 40);
  assert.equal(distanceToLiquidationPct(100n, 120n), 0);
  assert.equal(fmtMoney(8_000_000_000_000n, 'USDC', 8), '$80,000');
  assert.equal(fmtMoney(7_400_000_000_000n, 'EURC', 8), '€74,000');
  assert.equal(fmtMoney(1_040_626n, 'EURC', 6, 2), '€1.04');
});

test('minRepayBudget: the least budget whose repayment is still 2.00 after the tip (v4 RepayTooSmall)', async () => {
  const { minRepayBudget, maxPerExecutionError, maxPerBelowBudget, defaultTerms, PRESETS } = await import('../lib/presets.ts');
  const { splitBudget } = await import('../lib/tip.ts');
  assert.equal(minRepayBudget(6), 2_010_000n);                 // default tip 10 bps, floor 0.01
  assert.equal(minRepayBudget(6, 0, 0n), 2_000_000n);          // no tip
  assert.equal(minRepayBudget(6, 50, 1_000_000n), 2_020_000n); // 50 bps: 2.01 would leave 1.99995
  for (const [bps, cap] of [[10, 1_000_000n], [50, 1_000_000n], [0, 0n], [10, 10_000n]] as const) {
    const b = minRepayBudget(6, bps, cap);
    assert.ok(splitBudget(10n ** 12n, b, bps, cap).amount >= 2_000_000n, `budget ${b} repays at least 2.00`);
    assert.ok(b === 2_000_000n || splitBudget(10n ** 12n, b - 10_000n, bps, cap).amount < 2_000_000n, 'one cent less does not');
  }
  assert.equal(maxPerExecutionError(2_000_000n, 6, { tipBps: 10, tipMax: 1_000_000n }), maxPerBelowBudget(2_010_000n, 6));
  assert.equal(maxPerExecutionError(2_010_000n, 6, { tipBps: 10, tipMax: 1_000_000n }), null);
  assert.equal(maxPerExecutionError(2_000_000n, 6, { tipBps: 0, tipMax: 0n }), null);
  assert.match(maxPerBelowBudget(2_010_000n, 6), /^At least 2\.01: /);
  // Defaults on a small loan: never a cap that can only repay 1.99.
  assert.equal(defaultTerms(PRESETS.balanced, 1_125_000n, 2_000_000n, 6), null);
  assert.equal(defaultTerms(PRESETS.balanced, 1_125_000n, 2_010_000n, 6)!.maxPerExecution, 2_010_000n);
});

// Preset switch with Advanced edits (/protect): ask before resetting them.
import { ADVANCED_FIELDS, editedFields, presetSwitchAction } from '../lib/presets.ts';

test('editedFields lists only the Advanced fields the user changed', () => {
  assert.deepEqual(editedFields({}), []);
  assert.deepEqual(editedFields({ cooldown: '120', trigger: '1.4' }), ['trigger', 'cooldown']);
  assert.deepEqual(editedFields({ other: 'x' }), []);
  assert.equal(ADVANCED_FIELDS.length, 8);
});

test('presetSwitchAction: switch at once without edits, confirm with edits, nothing on the same preset', () => {
  assert.equal(presetSwitchAction('balanced', 'safe', []), 'switch');
  assert.equal(presetSwitchAction('balanced', 'safe', ['cooldown']), 'confirm');
  assert.equal(presetSwitchAction('balanced', 'balanced', ['cooldown']), 'none');
});
