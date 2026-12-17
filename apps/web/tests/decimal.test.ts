/** Amounts typed with a comma, and the 2.00 repayment floor on small loans. Run with: npm test */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { amountProblem, commaHint, isAmbiguousComma, normalizeDecimal } from '../lib/decimal.ts';
import { PRESETS, WAD, openTerms, previewLocal, type LoanState } from '../lib/presets.ts';
import { firstRepayHf, minDebtForPresets, minTargetFor, policyReach } from '../lib/repay-floor.ts';
import { toWad } from '../lib/risk.ts';

test('a decimal comma is a decimal point, never dropped', () => {
  for (const [typed, want] of [['1,5', '1.5'], ['0,001', '0.001'], ['2,50', '2.50'], [',5', '.5'], ['12,3456', '12.3456'], ['1,', '1.'], ['1000,500', '1000.500'], ['1.5', '1.5'], [' 7 ', '7']]) {
    assert.equal(normalizeDecimal(typed), want, typed);
  }
  assert.equal(toWad('1,5'), (3n * WAD) / 2n);
});

test('grouped amounts keep their value', () => {
  assert.equal(normalizeDecimal('1,234.50'), '1234.50');
  assert.equal(normalizeDecimal('45,670.30'), '45670.30');
  assert.equal(normalizeDecimal('1,234,567'), '1234567');
});

test('an amount that reads two ways is refused, with what to write', () => {
  for (const s of ['1,500', '999,000']) { assert.ok(isAmbiguousComma(s)); assert.equal(normalizeDecimal(s), null); assert.equal(toWad(s), null); }
  assert.equal(commaHint('1,500'), 'Write 1500 or 1.500, without a comma');
  for (const s of ['1.234,5', '1,2,3', '1,23.4']) assert.equal(normalizeDecimal(s), null, s);
});

const U = 1_000_000n;
const LT = (8n * WAD) / 10n;
/** A loan of `debt` at health factor `hf` (WAD). */
const loan = (debt: bigint, hf: bigint): LoanState => ({ debt, lt: LT, collateralValue: (debt * hf) / LT + 1n });

test('from minDebtForPresets up, every preset repays at least 2.00 at its trigger', () => {
  const min = minDebtForPresets(6);
  assert.equal(min, 12_010_000n);
  for (const p of Object.values(PRESETS)) {
    const at = previewLocal(loan(min, (16n * WAD) / 10n), openTerms(p, 6), 10n ** 18n);
    assert.equal(at.skipAtTrigger, 'None', p.name);
    assert.ok(at.repayAtTrigger >= 2n * U, p.name);
  }
  assert.equal(previewLocal(loan(11_900_000n, (16n * WAD) / 10n), openTerms(PRESETS.safe, 6), 10n ** 18n).skipAtTrigger, 'RepayTooSmall');
});

test('minTargetFor is the lowest 0.01 step that reaches 2.00', () => {
  for (const debt of [4_560_000n, 9_990_000n, 11_500_007n]) {
    for (const p of Object.values(PRESETS)) {
      const t = minTargetFor(debt, p.trigger, 6)!;
      const skip = (target: bigint) => previewLocal(loan(debt, (19n * WAD) / 10n), { ...openTerms(p, 6), target }, 10n ** 18n).skipAtTrigger;
      assert.equal(skip(t), 'None', `${debt} ${p.name}`);
      assert.equal(skip(t - WAD / 50n), 'RepayTooSmall', `${debt} ${p.name}`);
    }
  }
  assert.equal(minTargetFor(2n * U, PRESETS.safe.trigger, 6), null);
});

test('policyReach: trigger 1.35, target 1.60 on 11.50 of debt starts near 1.32, not at 1.35', () => {
  const s = { ...loan(11_500_007n, (1486n * WAD) / 1000n), price: 42_722n * 10n ** 8n };
  const terms = { trigger: (135n * WAD) / 100n, target: (16n * WAD) / 10n, maxPerExecution: 2_160_000n, dailyLimit: 4_320_000n, tipBps: 10, tipMax: U };
  const r = policyReach(s, terms, 4_340_000n, 6);
  assert.equal(r.tooSmall, 'levels');
  assert.equal(r.startHf, firstRepayHf(s.debt, terms.target, 6));
  assert.ok(r.startHf! > (131n * WAD) / 100n && r.startHf! < (133n * WAD) / 100n);
  // At a trigger set to that level the contract's own sizing sends a repayment.
  assert.equal(previewLocal(s, { ...terms, trigger: r.startHf! - WAD / 1000n }, 4_340_000n).skipAtTrigger, 'None');
  assert.equal(policyReach(s, { ...terms, trigger: (13n * WAD) / 10n }, 4_340_000n, 6).tooSmall, null);
  assert.equal(policyReach(s, { ...terms, trigger: (13n * WAD) / 10n }, 1_500_000n, 6).tooSmall, 'funds');
});

test('an amount with too many decimals says how many the token has', () => {
  assert.equal(amountProblem('1.2345678', 6), 'At most 6 decimals');
  assert.equal(amountProblem('0,0000001', 6), 'At most 6 decimals');
  assert.equal(amountProblem('abc', 6), 'Enter a valid amount');
  assert.equal(amountProblem('-1', 6), 'Enter a valid amount');
  assert.equal(amountProblem('1.2.3456789', 6), 'Enter a valid amount');
});
