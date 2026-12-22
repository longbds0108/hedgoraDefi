/**
 * Single source for the Arc Testnet Hedgora deployments.
 *
 * - One table of cores (v3, v4, v5). `NEXT_PUBLIC_ACTIVE_TESTNET_VERSION` picks the active one: "5" or "4".
 *   Unset means 5 (DEFAULT_ACTIVE_VERSION). A set value other than "5" means 4, so a typo never switches to an empty core.
 * - The active core takes new policies. Every other core that has addresses is LEGACY: the app only lets the owner
 *   stop live policies there (revokePolicy) and withdraw the reserve (withdraw). It never creates a policy there.
 * - Mocks (test markets, feeds, adapters) are shared by v4 and v5: they are not bound to a manager, so they are reused.
 *
 * v5 addresses come from contracts/deployments/arc-testnet-v5.json once the owner has deployed it. Until then they are
 * empty, and the app reports the network as not deployed instead of guessing. Env vars override them.
 *
 * Imports carry the .ts extension so `node --test` can load this file (tests/deployment.test.ts).
 */
import type { Address } from 'viem';

export type TestnetVersion = 3 | 4 | 5;

export interface TestnetCore {
  version: TestnetVersion;
  protectionManager: Address | '';
  reserveVault: Address | '';
  repayExecutor: Address | '';
  /** First block of this deployment, the lower bound for event queries. */
  deployBlock: bigint | null;
  /** True when the Hedgora test markets and feeds are bound to this core's era (they are shared by v4 and v5). */
  mocks: boolean;
}

const V3: TestnetCore = {
  version: 3,
  protectionManager: '0xd21bc27Fce74BEc374F9454e4e79af1D522b2642',
  reserveVault: '0xfFE873cDaAF1755268FC130E8d61fc7d79c9B903',
  repayExecutor: '',
  deployBlock: 76443788n,
  mocks: false,
};

const V4: TestnetCore = {
  version: 4,
  protectionManager: '0x477f454357B245A74FBae66b62D9d4CC671F65b2',
  reserveVault: '0xfBf76f90a15229e6c1De55286067c7E5BA85C1db',
  repayExecutor: '0x8c82333fa9ACbC88131a1fa09E89ac7A50e2508d',
  deployBlock: 76541139n,
  mocks: true,
};

/** From contracts/deployments/arc-testnet-v5.json (redeployed from the current source 2026-12-22, Arc Testnet). tests/deployment.test.ts checks they match. The superseded v5 (0x7Bd6…) is in arc-testnet-v5-deprecated.json and is not listed here. */
const V5: TestnetCore = {
  version: 5,
  protectionManager: '0xD9414Dabe1fFB447cB60449d8D7CeF820e1732a5',
  reserveVault: '0xE10DF4859f00E308BfE9eE27A799791A6EC740bC',
  repayExecutor: '0xbe87EfC1FD3F778Cf2D9f2E4671FbB272656eCfc',
  deployBlock: 78693478n,
  mocks: true,
};

export const TESTNET_CORES: Record<TestnetVersion, TestnetCore> = { 3: V3, 4: V4, 5: V5 };

/** The version used when NEXT_PUBLIC_ACTIVE_TESTNET_VERSION is not set. v5 since its deployment (2026-12-22). */
export const DEFAULT_ACTIVE_VERSION: TestnetVersion = 5;

/** Parses the active version. Anything other than "5" keeps v4, so a typo never switches the app to an empty core. */
export function parseActiveVersion(raw: string | undefined): TestnetVersion {
  return raw?.trim() === '5' ? 5 : 4;
}

/** The active version from the env value: unset or blank means DEFAULT_ACTIVE_VERSION, otherwise parseActiveVersion. */
export function activeVersionFrom(raw: string | undefined): TestnetVersion {
  return raw === undefined || raw.trim() === '' ? DEFAULT_ACTIVE_VERSION : parseActiveVersion(raw);
}

export const ACTIVE_TESTNET_VERSION: TestnetVersion = activeVersionFrom(process.env.NEXT_PUBLIC_ACTIVE_TESTNET_VERSION);

/** Env overrides for the active core. A different manager from env gets no bundled mocks or deploy block. */
export function activeCore(version: TestnetVersion, env: {
  protectionManager?: string; reserveVault?: string; deployBlock?: string;
} = {}): TestnetCore & { overridden: boolean } {
  const base = TESTNET_CORES[version];
  const pm = (env.protectionManager || base.protectionManager) as Address | '';
  const rv = (env.reserveVault || base.reserveVault) as Address | '';
  const overridden = pm.toLowerCase() !== base.protectionManager.toLowerCase() || rv.toLowerCase() !== base.reserveVault.toLowerCase();
  const block = env.deployBlock && /^\d+$/.test(env.deployBlock) ? BigInt(env.deployBlock) : base.deployBlock;
  return { ...base, protectionManager: pm, reserveVault: rv, deployBlock: overridden ? null : block, mocks: base.mocks && !overridden, overridden };
}

export interface LegacyCore {
  version: TestnetVersion;
  protectionManager: Address;
  reserveVault: Address;
  deployBlock: bigint | null;
}

/** Cores below the active one that still have addresses, newest first. Read-only in the app (revoke and withdraw). */
export function legacyCores(active: TestnetVersion, cores: Record<TestnetVersion, TestnetCore> = TESTNET_CORES): LegacyCore[] {
  return (Object.keys(cores).map(Number) as TestnetVersion[])
    .filter((v) => v < active && cores[v].protectionManager && cores[v].reserveVault)
    .sort((a, b) => b - a)
    .map((v) => ({
      version: v,
      protectionManager: cores[v].protectionManager as Address,
      reserveVault: cores[v].reserveVault as Address,
      deployBlock: cores[v].deployBlock,
    }));
}

/** The protection manager address of a core, lower-cased for comparisons. */
export const sameAddress = (a: string | undefined | null, b: string | undefined | null) =>
  !!a && !!b && a.toLowerCase() === b.toLowerCase();
