/** What the app says about the daily limit and the two-source note, in both modes: v4 (UTC day, no note) and v5 (rolling 24 hours, note). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ACTIVE_TESTNET_VERSION, DEFAULT_ACTIVE_VERSION, activeVersionFrom } from '../lib/deployment.ts';
import { limitCopy, limitRuleOf, showsTwoSourceNote } from '../lib/limit-rule.ts';
import { ROLLING_LIMIT_NOTE } from '../lib/repay-floor.ts';

test('v4 counts the UTC day and shows no two-source note', () => {
  assert.equal(limitRuleOf(4), 'utc-day');
  assert.equal(showsTwoSourceNote(4), false);
});

test('v5 counts the last 24 hours and shows the two-source note', () => {
  assert.equal(limitRuleOf(5), 'rolling');
  assert.equal(showsTwoSourceNote(5), true);
});

test('v3 is legacy and follows the UTC-day rule like v4', () => {
  assert.equal(limitRuleOf(3), 'utc-day');
  assert.equal(showsTwoSourceNote(3), false);
});

test('v4 copy names the UTC day and never the 24 hours', () => {
  const c = limitCopy(4);
  assert.equal(c.label, 'Most per day (UTC)');
  assert.equal(c.short, 'per UTC day');
  assert.match(c.note, /00:00 UTC/);
  assert.doesNotMatch(c.note, /24 hours/);
  assert.equal(c.window, 'the current UTC day');
  assert.match(c.wait, /00:00 UTC/);
  assert.match(c.sentence, /UTC/);
  for (const text of Object.values(c)) assert.doesNotMatch(text, /rolling|24 hours/);
});

test('v5 copy names the last 24 hours and never the UTC day', () => {
  const c = limitCopy(5);
  assert.equal(c.label, 'Most per 24 hours');
  assert.equal(c.short, 'per 24 hours');
  assert.equal(c.note, ROLLING_LIMIT_NOTE);
  assert.equal(c.window, 'the last 24 hours');
  assert.match(c.wait, /24 hours/);
  assert.match(c.sentence, /24 hours/);
  for (const text of Object.values(c)) assert.doesNotMatch(text, /UTC/);
});

test('the active version defaults to v5 when the env value is unset or blank, and a typo keeps v4', () => {
  assert.equal(DEFAULT_ACTIVE_VERSION, 5);
  assert.equal(activeVersionFrom(undefined), 5);
  assert.equal(activeVersionFrom('   '), 5);
  assert.equal(activeVersionFrom('5'), 5);
  assert.equal(activeVersionFrom('4'), 4);
  assert.equal(activeVersionFrom('five'), 4);
});

test('the default copy is the copy of the active version', () => {
  assert.deepEqual(limitCopy(), limitCopy(ACTIVE_TESTNET_VERSION));
  assert.equal(showsTwoSourceNote(ACTIVE_TESTNET_VERSION), limitRuleOf(ACTIVE_TESTNET_VERSION) === 'rolling');
});
