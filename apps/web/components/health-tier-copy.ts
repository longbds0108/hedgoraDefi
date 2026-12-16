/**
 * Plain-language copy for the health tiers in HealthBadge. riskTier (lib/risk.ts) does not export its thresholds,
 * so they are mirrored here; tests/health-tiers.test.ts fails if riskTier stops agreeing with them.
 */
export const CRITICAL_BELOW = 1.05;
export const WATCH_ABOVE_TRIGGER = 0.2;

/** `trigger` is the formatted trigger health factor, when the caller knows it. */
export const HEALTH_TIER_TEXT = {
  safe: (trigger?: string) => `Health factor more than ${WATCH_ABOVE_TRIGGER.toFixed(2)} above the trigger${trigger ? ` (${trigger})` : ''}. Nothing to repay yet.`,
  watch: (trigger?: string) => `Between the trigger and ${WATCH_ABOVE_TRIGGER.toFixed(2)} above it${trigger ? ` (trigger ${trigger})` : ''}. A repayment may come soon.`,
  risk: (trigger?: string) => `At or below the trigger${trigger ? ` (${trigger})` : ''}. A policy with funds can repay now.`,
  critical: () => `Below ${CRITICAL_BELOW.toFixed(2)}, close to the 1.00 liquidation line.`,
  none: () => 'No debt, so there is no health factor.',
} as const;
