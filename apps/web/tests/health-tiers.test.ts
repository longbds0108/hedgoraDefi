/**
 * The HealthBadge copy (components/health-tier-copy.ts) must describe riskTier exactly.
 * Run: node --test tests/health-tiers.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { riskTier, w } from '../lib/risk.ts';
import { CRITICAL_BELOW, WATCH_ABOVE_TRIGGER } from '../components/health-tier-copy.ts';

const trigger = w('1.30');
const at = (x: number) => w(String(x));

test('the critical boundary is the one in the copy', () => {
  assert.equal(riskTier(at(CRITICAL_BELOW - 0.01), trigger), 'critical');
  assert.notEqual(riskTier(at(CRITICAL_BELOW), trigger), 'critical');
});

test('the trigger and the watch band are the ones in the copy', () => {
  assert.equal(riskTier(at(1.3), trigger), 'risk', 'at the trigger');
  assert.equal(riskTier(at(1.31), trigger), 'watch', 'just above the trigger');
  const edge = 1.3 + WATCH_ABOVE_TRIGGER;
  assert.equal(riskTier(at(edge), trigger), 'watch', 'top of the watch band');
  assert.equal(riskTier(at(edge + 0.01), trigger), 'safe', 'just above the watch band');
});

test('no debt means no health factor', () => {
  assert.equal(riskTier(null, trigger), 'none');
});
