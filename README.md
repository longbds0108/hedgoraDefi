# Hedgora

> Your collateral falls. Your debt adjusts. Automatically.

**Read first: [JUDGE.md](JUDGE.md)**, a one-page summary with the contract addresses, explorer links, test counts and known limits.

Loan protection on [Arc](https://docs.arc.io). You keep a USDC or EURC reserve and sign a policy with a trigger, a target and hard limits. When your loan's health factor (HF) falls to the trigger, anyone may execute the policy, and the contract repays part of the debt from your reserve. The contract enforces every limit: the caller cannot choose the amount, the recipient or the limits. An optional, capped tip (at most 0.5 % of the repayment) pays whoever executes.

**Live (testnet): https://hedgora.vercel.app**

**Status: Arc Testnet = live, unaudited. Arc Mainnet = contracts deployed for integration testing, paused, unaudited, single-key owner, do not use with real funds.** The v3 contracts are deployed and source-verified on Arc Testnet (2026-12-09). The app reads and writes testnet; mainnet is read-only in the app. Collateral on the main test markets is Circle's testnet cirBTC; the lending market and the price feeds are Hedgora's own mocks, because Arc Testnet has no lending protocol and no fresh BTC feed ([docs/SOURCES.md](docs/SOURCES.md)).

## Architecture

```
 borrower wallet ── signs ──▶ ReserveVault        free + allocated balance per owner (USDC, EURC)
        │                         ▲                 spends an allocation only for its own policy
        │ policy: trigger, target, caps, tip,      │
        │         keeperOnly (opt-in)              │
        ▼                         │                │
 ProtectionManager ── quote() ──▶ RepayExecutor ───┘
   policy state, limits,          re-checks every condition, calls the adapter,
   executeProtection(id)          verifies the debt fell, pays the tip
                                        │
                                        ▼
                         lending adapter ──▶ lending market
                         (Hedgora test market on testnet; Morpho Blue and Aave V4
                          adapters are built but not deployed)

 keeper (Hedgora's Railway script, or anyone):  reads quote() for every policy,
 simulates, signs once, sends at most one transaction per policy per round
```

## Roles

| Actor | Can | Cannot |
|---|---|---|
| Owner (borrower) | deposit and withdraw the free reserve; create, edit, pause, resume, revoke policies | spend another owner's reserve |
| Executor (anyone) | call `executeProtection(id)` when the policy is executable; earn the tip | choose amount, recipient or limits |
| Keeper (Hedgora's script, allowlisted on testnet) | calls `executeProtection` like any executor; for `keeperOnly` policies it is one of the few addresses allowed to | choose amount, recipient or limits |
| Admin | allowlist keepers and adapters, set the maximum oracle age, pause and unpause | reach any reserve; change a policy's limits |

Execution is permissionless by default: the contract accepts any caller unless the policy opted into `keeperOnly`. On the testnet deployment the Hedgora keeper wallet is allowlisted, so keeper-only policies work. Testnet: the v3 deployer 0xB154…28Be remains owner by decision (the v2 deployer key is not available, so v3 was deployed with a new one). Mainnet owner is a single key, not a multisig.

From contract v3 (on testnet since 2026-12-09), adapter changes and the oracle window wait 24 hours behind a timelock, and an admin pause blocks only new exposure (new policies, resumes, top-ups). Each pause lasts at most 7 days; the admin can pause again. A pause only blocks new exposure; protection, revokes and withdrawals keep working. Details, residual risk and the multisig handover: [docs/ADMIN_AND_TRUST.md](docs/ADMIN_AND_TRUST.md).

## What is proven where

| Claim | Where it is proven | Evidence |
|---|---|---|
| v3 contracts deployed and source-verified | Arc Testnet | [contracts/deployments/arc-testnet.json](contracts/deployments/arc-testnet.json), explorer verification (14 contracts, full match, 2026-12-09); v2 in `arc-testnet-v2.json` |
| Protected loan survives, unprotected loan is liquidated (v3, USDC and EURC) | Arc Testnet, on chain, 2026-12-10 | keeper repaid 3 s / 2 s after the price step; protected HF 1.3217 reverts `NotLiquidatable`, unprotected HF 0.95 liquidated ([JUDGE.md](JUDGE.md#60-second-proof), [bench/results/2026-12-10/proof-v3.md](bench/results/2026-12-10/proof-v3.md)) |
| Automatic repayment by the keeper on v3 | Arc Testnet, on chain, 12 runs | 12 of 12 executed; p50 5 s, p95 9 s; p50 10 blocks, p95 19 blocks ([bench/results/2026-12-10/summary.md](bench/results/2026-12-10/summary.md)) |
| Permissionless execution with a tip (v3) | Arc Testnet, on chain, 5 runs | executed by a wallet with no role while the keeper wallet held 0 USDC (blocks 76532367–76532677); 5 of 5, tip 0.01, p50 1 s, p95 2 s ([JUDGE.md](JUDGE.md)); v2 history: tx `0x56d817e41d4f21f20bb8d87e111608ee3d2705fda3d50a337e5a4c6acb12a364` |
| Executor gas cost and tip | Arc Testnet, real receipts | v3: 285,372–319,624 gas × 25 gwei = 0.0071–0.0080 USDC; the 0.01 minimum tip is 1.25–1.40 × the gas ([JUDGE.md](JUDGE.md)); v2: 290,752 gas (tx `0x56d817e4…2a364`) |
| Circle CCTP V2 top-up to a reserve | Base Sepolia and Arc Testnet, on chain | burn `0x636c674ca54575db281b7ed9641d62888405a73d6828eb583bfb2882858f4547`, mint `0xd4c9cee867d0cc763a3100fb4ef5aef5caad8b002bf5ff87d31c6e53c44dbde9`. The transfer ran through the script; the browser flow on `/topup` was not run with a wallet |
| Limits: caps, daily limit, cooldown, expiry, stale price, tip maths | local Foundry | 220 tests passed, 0 failed, 4 skipped (fork tests), 224 in total on the v3 source, counted by `contracts/script/test-summary.sh` (each of the 5 invariants counts as one test; Foundry 1.8.4's own line reads 216/0/4); with `FORK_TESTS=true` the fork tests run. Run on 2026-12-10 |
| Stork signature check and adapter | local harness, and read-only fork of Arc Testnet | `test/StorkPrice.t.sol` (16) and `test/fork/ArcStorkFork.t.sol` (3) |
| Morpho Blue adapter | fork of Arc Mainnet (live Morpho market; USDC is simulated because Arc's USDC precompile cannot run in forge) | `test/fork/MorphoArcMainnetFork.t.sol` (5, opt-in with `FORK_TESTS=true`) |
| Aave V4 adapter | fork of Ethereum mainnet | `test/fork/AaveV4MainnetFork.t.sol` (3, opt-in) |
| Keeper: block subscription, round throttle, polling fallback, multicall, same-bytes resend, alerts, v1 refusal, expected policy version, several instances on one key | local anvil | `keeper/test/e2e.mjs`, 28 checks (plus 10 unit tests) |
| App maths match the contract; tip default, gas warning and the 2.00 floor | local Node tests, and against `previewPolicy` on chain | `apps/web/tests/*.test.ts`, 64 tests; `npm run test:onchain`: 36 of 36 previews equal on 6 real loans (2026-12-10) |
| Audit | **not done** | none |

## Run it

Node 24 (npm 11) is required: `.nvmrc` pins it (`nvm use`) and every `package.json` declares `"engines": {"node": ">=24"}`. CI runs on Node 24. Before 2026-12-10, `npm ci` in `apps/web` failed on Node 22 / npm 10 with `Missing: zod@3.25.76 from lock file`, because npm 11 does not write optional peer dependencies that npm 10 expects. The lockfile now lists them (no dependency version changed), so `npm ci` also succeeds with npm 10, but only Node 24 is tested.

```bash
cd apps/web
npm ci
npm run dev                                   # http://localhost:3000
npx tsc --noEmit --incremental false -p .     # typecheck
npm test                                      # simulator maths
npm run build                                 # production build
```

With no configuration the app uses the Arc Testnet deployment bundled in `apps/web/lib/chain.ts`. The AI assistant needs `DEEPSEEK_API_KEY` in `apps/web/.env.local` (server-side only; see `.env.example`).

### Try it on Arc Testnet

1. Get testnet USDC and EURC from the [Circle faucet](https://faucet.circle.com). USDC also pays gas on Arc. Get cirBTC from the same faucet for collateral.
2. Connect a wallet on Arc Testnet (chain 5042002). The **Get started** card walks through the steps and ticks each one from on-chain state: get cirBTC (or mint the mcirBTC fallback) → lock it → borrow → fund a reserve in the same stablecoin → create a policy.
3. USDC on Ethereum, Base, Arbitrum or OP Sepolia or Avalanche Fuji can be moved to Arc on **Top up** (Circle CCTP V2).
4. When the HF reaches the trigger, the keeper or anyone (including you, with **Execute now**) executes the policy. The repayment appears in Activity.

## Contracts

```bash
cd contracts
npm ci               # OpenZeppelin and forge-std via npm
forge build
forge test           # 216 passed, 4 skipped on Foundry 1.8.4, which counts the 5 invariants as 1; script/test-summary.sh prints 220/0/4 (224 in total)
FORK_TESTS=true forge test --match-path 'test/fork/*'   # 12 fork tests (network needed)
forge coverage --report summary --no-match-coverage '(test|script|mocks)'
```

| Contract (v3) | Arc Testnet |
|---|---|
| ProtectionManager | `0xd21bc27Fce74BEc374F9454e4e79af1D522b2642` |
| ReserveVault | `0xfFE873cDaAF1755268FC130E8d61fc7d79c9B903` |
| RepayExecutor | `0xebF155711b2668e533fbb45130961550b3e44183` |

Coverage of the v3 source (`forge coverage`, 2026-12-09, fork tests excluded):

| Contract | Lines | Branches |
|---|---|---|
| ProtectionManager | 100.00 % | 98.63 % |
| RepayExecutor | 100.00 % | 100.00 % |
| ReserveVault | 100.00 % | 100.00 % |
| MorphoBlueAdapter | 100.00 % | 90.48 % |

Static analysis (Slither, every Medium-or-higher finding explained) and the full coverage table are in [docs/STATIC_ANALYSIS.md](docs/STATIC_ANALYSIS.md). Assets, actors, threats and the test behind each mitigation are in [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md).

The v1 contracts (`contracts/deployments/arc-testnet-v1.json`) are deprecated: their owner key was exposed, so the system was redeployed with a fresh deployer. Adapters, markets, feeds and every transaction are in `contracts/deployments/arc-testnet.json` and [docs/TESTNET_EVIDENCE.md](docs/TESTNET_EVIDENCE.md).

## Keeper

```bash
cd keeper
npm ci
npm run dry          # read-only report
npm test             # 25 checks on a local anvil chain (needs Foundry)
npm run bench:test   # summary generator checks on a fixture
```

The keeper subscribes to new Arc blocks over WebSocket and falls back to polling (`INTERVAL_MS`, 1 s) if the subscription fails. Rounds run at most once every `ROUND_MIN_INTERVAL_MS` (2 s): a block that arrives during the wait is skipped, and the next round reads the newest block. Each round it reads every policy and its `quote()` in one Multicall3 snapshot, and sends at most one transaction per policy. Before sending it simulates, then signs once and re-sends the same bytes on transient RPC errors. Two keepers can run at once: the contract refuses the second execution during the cooldown. An optional webhook (`ALERT_WEBHOOK_URL`) receives round failures, low gas and stale prices.

**The testnet keeper on Railway runs this block-subscription build** (pointed at ProtectionManager v2 until its `PROTECTION_MANAGER` variable is switched to v3). Arc's public RPC refused bursts of reads at about one round per block, so rounds are throttled to one every 2 s. No alert webhook is configured on Railway yet. Configuration and the cloud steps are in [keeper/README.md](keeper/README.md).

## Benchmark

`bench/` contains the price-drop benchmark driver, an independent permissionless executor, and a summary generator that writes `summary.md` from `runs.csv` (no hand-entered numbers). It has **not been run on Arc Testnet yet**. It needs the feed-owner key and prepared policies; see [bench/README.md](bench/README.md).

## Continuous integration

`.github/workflows/ci.yml` runs on every push to `main` and on pull requests: Foundry build and tests (1000 fuzz runs), the keeper anvil e2e, the bench summary test, the web typecheck, unit tests and production build, and Slither on `contracts/src` (fails on any Medium or higher). `.github/workflows/fork-tests.yml` runs the fork tests on demand (`workflow_dispatch`); it needs the repository secrets `ARC_MAINNET_RPC_URL` and `ETH_RPC_URL` and stops with an explicit error if either is missing. The CI badge is added only after the first green run on GitHub.

## Known limits

- Unaudited. Arc Mainnet contracts are for integration testing, have a single-key owner, and must not be used with real funds. Their pause is set by `contracts/script/mainnet-pause.mjs`; check `paused()` on the explorer before relying on it.
- Testnet markets and price feeds are Hedgora mocks. Arc Testnet has no fresh BTC oracle feed, so the feeds are owned by the keeper wallet and refreshed by it. This is labelled in the app.
- The Morpho Blue adapter is deployed on Arc Mainnet only (v1, integration testing). The Aave V4 adapter is not deployed on any Arc network. The Stork adapter is built, not deployed (no API key; the on-chain BTCUSD value is 166.7 days old).
- The testnet keeper has no alert webhook configured yet.
- Execution latency has not been measured on Arc Testnet.
- A tip can be smaller than the gas on v2: the v2 permissionless run paid a 0.003855 USDC tip against a measured gas cost of 0.0072688 USDC. Contract v3 (deployed on testnet 2026-12-09) adds a 0.01 minimum tip whenever a tip is offered; see [JUDGE.md](JUDGE.md#gas-and-tip-economics-measured-from-receipts).
- Refund bug: `executeProtectionWithPrice` did not refund unused `msg.value`, and `StorkPriceAdapter` kept the ETH of skipped updates. The fix is in source with tests (`contracts/test/PriceRefund.t.sol`), and testnet v3 has it; the testnet v2 and mainnet v1 code still has the old behaviour. The Stork path that triggers it is not deployed.
- Testnet: the v3 deployer 0xB154…28Be remains owner by decision (the v2 deployer key is not available, so v3 was deployed with a new one). Mainnet v1 owner is a single key, `0x4682F12D04C44cD8FBb83C21142e1255626E58D1`, not a multisig.
- Activity uses the explorer API and RPC, not a dedicated indexer.
- Protection reduces debt when conditions are met. Prices can move faster than any keeper, so it does not guarantee against liquidation.

## Safety

- Unaudited. Arc Testnet is live; Arc Mainnet is for integration testing and read-only in the app.
- No sample data in the app: every balance, position and event is read from chain, and a failed read is shown as a failure.
- No keys in the repository. Keys come from environment variables or a Foundry keystore.
