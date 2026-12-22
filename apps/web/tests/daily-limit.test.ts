/**
 * What is left of today's limit, the fee in words, and the currency of policy events. Run with: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ROLLING_LIMIT_NOTE, limitBlocksToday } from '../lib/repay-floor.ts';
import { tipText } from '../lib/tip.ts';
import { compute, w } from '../lib/risk.ts';
import { withPolicyTokens } from '../lib/policy-token.ts';
import { chainName } from '../lib/chain-names.ts';

const T = { maxPerExecution: 2_350_000n, dailyLimit: 6_000_000n, tipBps: 10, tipMax: 1_000_000n };

test('a limit with under 2.00 plus the fee left blocks the rest of the day', () => {
  const debt = 11_410_000n, funds = 2_800_000n;
  assert.equal(limitBlocksToday(debt, T, funds, 1_300_000n, 6), true);   // Arc Testnet policy #16 on 2026-12-17
  assert.equal(limitBlocksToday(debt, T, funds, 2_000_000n, 6), true);   // 2.00 repays 1.99 once the fee is out
  assert.equal(limitBlocksToday(debt, T, funds, 2_010_000n, 6), false);
  assert.equal(limitBlocksToday(debt, T, funds, 0n, 6), true);
});
test('a small rest still clears a smaller debt', () => {
  assert.equal(limitBlocksToday(1_000_000n, T, 2_800_000n, 1_300_000n, 6), false);
  assert.equal(limitBlocksToday(0n, T, 2_800_000n, 0n, 6), false);
});
test('the limit is not blamed when the funds are the problem', () => {
  assert.equal(limitBlocksToday(11_410_000n, T, 1_000_000n, 1_300_000n, 6), false);
});
test('the limit is a rolling 24 hours: the note says so and names no clock time or calendar day', () => {
  assert.match(ROLLING_LIMIT_NOTE, /last 24 hours/);
  assert.match(ROLLING_LIMIT_NOTE, /frees up as they age out/);
  assert.doesNotMatch(ROLLING_LIMIT_NOTE, /UTC|midnight|today|00:00/);
});
test('the fee text names the minimum', () => {
  assert.equal(tipText(10, 1_000_000n, '1.00 USDC'), '0.1 % of each repayment, at least 0.01 and at most 1.00 USDC');
  assert.equal(tipText(0, 1_000_000n, '1.00 USDC'), 'None');
});
test('the simulator pays the same minimum fee as the contract', () => {
  // Automatic repayment 0x4ded2887…: 2.35 per repayment, 2.34 repaid, 0.01 to the sender.
  const r = compute({ quantity: w('0.00053569'), price: w('46091.38'), lt: w('0.8'), debt: w('13.750478'), trigger: w('1.5'), target: w('1.8'), allocation: w('5.15'), maxPerExecution: w('2.35'), remainingDaily: w('3.65'), tipBps: 10, tipMax: w('1') });
  assert.equal(r.actualRepay, w('2.34'));
  assert.equal(r.tip, w('0.01'));
});
test('policy events take the token of their policy', () => {
  const items = [{ kind: 'AllocationChanged', args: { id: 18n } }, { kind: 'AllocationChanged', args: { id: 16n } }, { kind: 'PolicyCreated', args: { id: 18n, token: '0xE' } }, { kind: 'AllocationChanged', args: { id: 9n } }, { kind: 'Borrowed', args: {} }];
  assert.deepEqual(withPolicyTokens(items, [{ id: 16n, token: '0xU' }]).map((i) => i.args.token), ['0xE', '0xU', '0xE', undefined, undefined]);
});
test('networks a wallet may be on have names', () => {
  assert.equal(chainName(84532), 'Base Sepolia');
  assert.equal(chainName(4242), 'Chain 4242');
  assert.equal(chainName(null), 'Unknown network');
});
