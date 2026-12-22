# Hedgora

Internal history: [HANDOFF.md](HANDOFF.md) (work log and plan) and [ArcShield_Master_Blueprint.md](ArcShield_Master_Blueprint.md) (original specification, earlier name ArcShield).

> Your collateral falls. Your debt adjusts. Automatically.

**Read first: [JUDGE.md](JUDGE.md)**, a one-page summary with the contract addresses, explorer links, test counts and known limits.

Loan protection on [Arc](https://docs.arc.io). You keep a USDC or EURC reserve and sign a policy with a trigger, a target and hard limits. When your loan's health factor (HF) falls to the trigger, anyone may execute the policy, and the contract repays part of the debt from your reserve. The contract enforces every limit: the caller cannot choose the amount, the recipient or the limits. An optional, capped tip (at most 0.5 % of the repayment) pays whoever executes.

**Live (testnet): https://www.hedgora.xyz** (also https://hedgora.vercel.app)

**Status: Arc Testnet = live, unaudited. Arc Mainnet = v1 contracts deployed for integration testing, unaudited, single-key owner, read-only in the app.** The v4 contracts are deployed and source-verified on Arc Testnet (2026-12-10). The app reads and writes testnet; mainnet is read-only in the app. Collateral on the main test markets is Circle's testnet cirBTC; the lending market and the price feeds are Hedgora's own mocks, because Arc Testnet has no lending protocol and no live keyless BTC feed ([docs/SOURCES.md](docs/SOURCES.md#price-feed-on-arc-testnet)). The testnet feed takes only BTC prices signed by Pyth Pro and checked on chain; proof runs move it on purpose.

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

Execution is permissionless by default: the contract accepts any caller unless the policy opted into `keeperOnly`. On the testnet deployment the Hedgora keeper wallet is allowlisted, so keeper-only policies work. Testnet: the deployer 0xB154…28Be owns v3 and v4 by decision. Mainnet owner is a single key, not a multisig.

Adapter changes and the oracle window wait 24 hours behind a timelock, and an admin pause blocks only new exposure (new policies, resumes, top-ups); protection, revokes and withdrawals keep working. Each pause lasts at most 7 days, and from v4 (on testnet since 2026-12-10) the admin must wait 7 days after a pause before the next one. Details, residual risk and the multisig handover: [docs/ADMIN_AND_TRUST.md](docs/ADMIN_AND_TRUST.md).

## What is proven where

| Claim | Where it is proven | Evidence |
|---|---|---|
| v4 contracts deployed and source-verified | Arc Testnet | [contracts/deployments/arc-testnet.json](contracts/deployments/arc-testnet.json): ProtectionManager, ReserveVault and RepayExecutor verified on the explorer (2026-12-10); adapters, markets and feeds are the v3 ones; v3 in `arc-testnet-v3.json`, v2 in `arc-testnet-v2.json` |
| Protected loan survives, unprotected loan is liquidated (v4, USDC and EURC) | Arc Testnet, on chain, 2026-12-10 | keeper repaid 3 s / 2 s after the price step; protected HF 1.52 reverts `NotLiquidatable`, unprotected HF 0.95 liquidated ([JUDGE.md](JUDGE.md#60-second-proof), [bench/results/2026-12-10/proof-v4.md](bench/results/2026-12-10/proof-v4.md)); v3 history in `proof-v3.md` |
| A repayment under 2.00 that does not clear the loan is refused (v4) | Arc Testnet, on chain, 2026-12-10 | funds 1.50 on a 7.50 loan at HF 1.15: `quote()` = `RepayTooSmall`, execute reverts `NotExecutable(11)`, the hosted keeper skipped it for 64 s ([proof-v4.md](bench/results/2026-12-10/proof-v4.md)) |
| Automatic repayment by the keeper on v4 | Arc Testnet, on chain, 12 runs | 12 of 12 executed; p50 2 s, p95 3 s; p50 3 blocks, p95 5 blocks ([bench/results/2026-12-10-v4/summary.md](bench/results/2026-12-10-v4/summary.md)); v3: 12 of 12, p50 5 s, p95 9 s |
| Permissionless execution with a tip (v4) | Arc Testnet, on chain, 5 runs | executed by a wallet with no role while the keeper wallet held 0 USDC (blocks 76549305–76549560); 5 of 5, tip 0.01, p50 1 s, p95 2 s ([JUDGE.md](JUDGE.md#proof-on-chain)); v2 history: tx `0x56d817e41d4f21f20bb8d87e111608ee3d2705fda3d50a337e5a4c6acb12a364` |
| Executor gas cost and tip | Arc Testnet, real receipts | v4: 289,089–324,836 gas × 25 gwei = 0.0072–0.0081 USDC; tip 0.01 = 1.23–1.38 × the gas and 0.20–0.44 % of the repayment ([JUDGE.md](JUDGE.md#gas-and-tip-economics-measured-from-receipts)); v2: 290,752 gas (tx `0x56d817e4…2a364`) |
| Circle CCTP V2 top-up to a reserve | Base Sepolia and Arc Testnet, on chain | burn `0x636c674ca54575db281b7ed9641d62888405a73d6828eb583bfb2882858f4547`, mint `0xd4c9cee867d0cc763a3100fb4ef5aef5caad8b002bf5ff87d31c6e53c44dbde9`. That transfer ran through the script; the browser flow on `/topup` ran on 2026-12-17: burn `0xed803bc19590b2d1061aa92a04a3327d636027ae713b347170c1548c0e3eb771`, mint `0x67cf8beb15ac70988c71289918026c5717dd4cc510f077a6c430c0dad28f9176` |
| Limits: caps, daily limit, cooldown, expiry, stale price, minimum repayment, tip maths | local Foundry | 253 tests passed, 0 failed, 6 skipped (fork tests), 259 in total (v4 source plus the Pyth Pro relay), counted by `contracts/script/test-summary.sh` (each of the 6 invariants counts as one test; Foundry's own line reads 248/0/6); with `FORK_TESTS=true` all 20 fork tests in 6 suites passed on 2026-12-10; with `FORK_TESTS=true` the fork tests run. Run on 2026-12-10 |
| Stork signature check and adapter | local harness, and read-only fork of Arc Testnet | `test/StorkPrice.t.sol` (16) and `test/fork/ArcStorkFork.t.sol` (3) |
| Morpho Blue adapter | fork of Arc Mainnet (live Morpho market; USDC is simulated because Arc's USDC precompile cannot run in forge) | `test/fork/MorphoArcMainnetFork.t.sol` (5, opt-in with `FORK_TESTS=true`) |
| Aave V4 adapter | fork of Arc Mainnet (live Main Spoke; USDC simulated as for Morpho) and of Ethereum mainnet | `test/fork/AaveV4ArcMainnetFork.t.sol` (4) and `test/fork/AaveV4MainnetFork.t.sol` (3), opt-in |
| Keeper: block subscription, round throttle, polling fallback, multicall, same-bytes resend, alerts, v1 refusal, expected policy version, several instances on one key, RPC URL fallback | local anvil | `keeper/test/e2e.mjs`, 29 checks (plus 26 unit tests) |
| Feed refresher: one pass, pause switch, gas check, RPC refusal and retry, abnormal price reading, wrong key, Pyth Pro asked only for a due feed, rate limit, role switch in the image | local anvil | `keeper/test/feed-refresher-e2e.mjs`, 45 checks |
| App maths match the contract; tip default, gas warning and the 2.00 minimum repayment | local Node tests, and against `previewPolicy` on chain | `apps/web/tests/*.test.ts`, 92 tests; `npm run test:onchain` against v4: 48 of 48 previews equal (minimum-repayment skip included) on 8 real loans, block 76552548 (2026-12-10) |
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
forge test           # 230 passed, 4 skipped on Foundry, which counts the 6 invariants as 1; script/test-summary.sh prints 235/0/4 (239 in total)
FORK_TESTS=true forge test --match-path 'test/fork/*'   # 12 fork tests (network needed)
forge coverage --report summary --no-match-coverage '(test|script|mocks)'
```

| Contract (v4) | Arc Testnet |
|---|---|
| ProtectionManager | `0x477f454357B245A74FBae66b62D9d4CC671F65b2` |
| ReserveVault | `0xfBf76f90a15229e6c1De55286067c7E5BA85C1db` |
| RepayExecutor | `0x8c82333fa9ACbC88131a1fa09E89ac7A50e2508d` |

The v3 core (ProtectionManager `0xd21bc27Fce74BEc374F9454e4e79af1D522b2642`) stays on chain; the app lists any v3 policy on Home under "Previous version", with one button to stop it and return its funds.

Coverage of the v4 source (`forge coverage`, 2026-12-10, fork tests excluded):

| Contract | Lines | Branches |
|---|---|---|
| ProtectionManager | 100.00 % | 98.75 % |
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
npm test             # 38 unit tests, then 29 keeper checks and 45 feed refresher checks on a local anvil chain (needs Foundry)
npm run bench:test   # summary generator checks on a fixture
```

The keeper subscribes to new Arc blocks over WebSocket and falls back to polling (`INTERVAL_MS`, 1 s) if the subscription fails. Rounds run at most once every `ROUND_MIN_INTERVAL_MS` (2 s): a block that arrives during the wait is skipped, and the next round reads the newest block. Each round it reads every policy and its `quote()` in one Multicall3 snapshot, and sends at most one transaction per policy. Before sending it simulates, then signs once and re-sends the same bytes on transient RPC errors. Two keepers can run at once: the contract refuses the second execution during the cooldown. An optional webhook (`ALERT_WEBHOOK_URL`) receives round failures, low gas and stale prices.

**The testnet keeper is built for ProtectionManager v5** (redeployed 2026-12-22: `0xD9414Dabe1fFB447cB60449d8D7CeF820e1732a5`). It reads that address from `deployments/arc-testnet-v5.json` in its image. Railway still runs the v4 build until the owner redeploys the keeper service with the new image and unsets `PROTECTION_MANAGER` (the agent did not change Railway). On v4, the log on 2026-12-10 showed "keeper started", `allowlisted=true`, then a "round" line every 2 s. Arc's public RPC refused bursts of reads at about one round per block, so rounds are throttled to one every 2 s. `KEEPER_RPC_URLS` lists several RPC endpoints for reads and for re-sending the same signed transaction; Railway uses the single default. No alert webhook is configured on Railway yet. Configuration, the cloud steps and the feed refresher are in [keeper/README.md](keeper/README.md).

## Benchmark

`bench/` contains the protected-vs-unprotected proof (`proof-v4.mjs`), the price-drop benchmark driver, an independent permissionless executor, a receipt verifier and a summary generator that writes `summary.md` from `runs.csv` (no hand-entered numbers). Run on Arc Testnet v4 on 2026-12-10: [bench/results/2026-12-10/proof-v4.md](bench/results/2026-12-10/proof-v4.md) and [bench/results/2026-12-10-v4/summary.md](bench/results/2026-12-10-v4/summary.md). See [bench/README.md](bench/README.md).

## Continuous integration

`.github/workflows/ci.yml` runs on every push to `main` and on pull requests: Foundry build and tests (1000 fuzz runs), the keeper anvil e2e, the bench summary test, the web typecheck, unit tests and production build, and Slither on `contracts/src` (fails on any Medium or higher). `.github/workflows/fork-tests.yml` runs the fork tests on demand (`workflow_dispatch`); it needs the repository secrets `ARC_MAINNET_RPC_URL` and `ETH_RPC_URL` and stops with an explicit error if either is missing. The CI badge is added only after the first green run on GitHub.

## Why a reserve instead of repaying now?

Repaying from the collateral would mean selling it, or swapping it, while its price is falling: at the worst price and with slippage. A reserve is stablecoins you hold in advance, so a repayment is a same-asset transfer of the debt token (USDC for USDC debt, EURC for EURC debt). It needs no swap and no new approval at the moment prices move.

The reserve costs little while the loan is healthy. Free reserve funds can be withdrawn at any time, and only the amount a policy allocates can repay, within that policy's limits. The trade-off is capital: the allocated part sits idle until the trigger fires. Hedgora accepts that because the repayment has to succeed when prices fall fastest.

## Business model (planned, not live)

Nothing here is in the contracts today: there is no protocol fee and no treasury in the code. Options under consideration are a fee on the reserve allocated to each policy, and a share of the optional execution tip on repayments that Hedgora's own keeper makes. The tip goes to whoever executes the policy; anyone may execute it.

Any fee would be set in the contract before mainnet use, shown in the app before a policy is signed, and listed here. No fee is charged on Arc Testnet.

## Price sources

A policy's price comes from its market's feed. A market names up to three sources with `queuePriceSources(adapter, address[])` (24 h timelock), in priority order. On v5 each market names two: the primary (the Pyth Pro relay), then Chronicle (a cross-check). The Chainlink slot is not filled: Arc Testnet has no verified Chainlink feed, and the contract refuses address 0 in the list.

- Both are read. If they differ by more than `maxDeviationBps` (default 200 bps, 24 h timelock), the quote returns `OracleDeviation` and nothing executes or repays.
- The first fresh source in that order is used, and the event `OracleSourceUsed` names it with its age. Every pair of fresh sources is compared: more than 200 bps apart, nothing executes (`OracleDeviation`). If all are stale, nothing executes (`StalePrice`). A stale Chronicle does not block anything.
- The maximum oracle age is at most 1 hour (default 15 minutes on v5). A longer setting is refused.
- `ChroniclePriceAdapter` (`contracts/src/oracles/ChroniclePriceAdapter.sol`) wraps one Chronicle feed. It has no owner, setter or release path. Hedgora calls `selfKiss(feed, adapter)` on the SelfKisser itself. The two v5 adapters (CIRBTC/USD and CIRBTC/EUR) are the same build as the first v5 deploy, so the redeploy reused them (bytecode checked, nothing redeployed). They are whitelisted: `tolled(adapter)` is `true` on both feeds. The contracts do not do this.
- The keeper reads both feeds for the `ORACLE_PAIRS` it is given and alerts when a feed is older than 30 minutes or the two disagree beyond the limit. It does not change execution.

Tests: `contracts/test/ChroniclePrice.t.sol`; the real feeds are read in `contracts/test/fork/ArcChronicleFork.t.sol` (run with `FORK_TESTS=true`).

## Known limits

- Unaudited. Arc Mainnet contracts are for integration testing, have a single-key owner, and the app is read-only on mainnet. The pause is set by `contracts/script/mainnet-pause.mjs`. On 2026-12-16, `paused()` on the mainnet ProtectionManager returned `false`; check it on the explorer before relying on it.
- Testnet markets and price feeds are Hedgora mocks. Arc Testnet has four Chronicle feeds. The EUR market will use CIRBTC/EUR (EURC/USD is not used). On 2026-12-22 all four were about 10.9 days old at 10:14 UTC, and the two feeds the v5 reads were about 11.1 days old at 15:53 UTC. The v5 redeploy (2026-12-22, about 15:51 UTC) queued the keeper and the four source changes; they can run from 2026-12-23 22:51 ICT (15:51 UTC) and are not active until executed. Until then each market reads its Pyth relay alone, with the age check, as on v4; that relay is stale too: its feed was about 4.8 days old at 10:25 UTC on 2026-12-22, and Pyth Pro still answered HTTP 429 ([docs/SOURCES.md](docs/SOURCES.md#chronicle-feeds-on-arc-testnet-2026-12-22); earlier notes at [price feed on Arc Testnet](docs/SOURCES.md#price-feed-on-arc-testnet)). Each feed belongs to a `PythProFeedRelay` that writes only Pyth Pro–signed BTC prices, checked on chain. `keeper/feed-refresher.mjs` relays the signed updates 24/7 as its own Railway service (`feed-refresher`), paying gas from the feed-owner wallet, separate from the keeper wallet; that wallet owns the relays. This depends on Pyth Pro, that service and one key. Proof runs release the feeds and move the price on purpose. This is labelled in the app.
- The v4 proof runs on the mcirBTC markets: the proof wallets hold about 0.0006 of Circle's cirBTC, short of two loans whose repayment at the trigger reaches the 2.00 minimum.
- The Morpho Blue adapter is deployed on Arc Mainnet only (v1, integration testing). The Aave V4 adapter is not deployed on any Arc network; Aave V4 is live on Arc Mainnet (Main Spoke `0xB843bdC3a87A05E77E07Df9FE48928b3A34b134d`, Forex Spoke `0x4164EBCAF74670aa74C8D4F59de6157c0780F1bB`) and not on Arc Testnet. The adapter is fork-tested against the Arc Main Spoke, including a repayment through Hedgora. The Stork adapter is built, not deployed (no API key; the on-chain BTCUSD value is 171 days old). Pyth Pro replaced it as the testnet price source on 2026-12-10: `PythProFeedRelay` owns both mock feeds and writes only Pyth-signed prices (`docs/SOURCES.md`).
- The testnet keeper has no alert webhook configured yet.
- On v2 a tip could be smaller than the gas (0.003855 USDC against 0.0072688 USDC); v3 added a 0.01 minimum tip, and v4 refuses repayments under 2.00 that do not clear the loan, so the floor tip stays within 0.5 % ([JUDGE.md](JUDGE.md#gas-and-tip-economics-measured-from-receipts)).
- Refund bug: `executeProtectionWithPrice` did not refund unused `msg.value`, and `StorkPriceAdapter` kept the ETH of skipped updates. Fixed since v3 with tests (`contracts/test/PriceRefund.t.sol`); the testnet v2 and mainnet v1 code still has the old behaviour. The Stork path that triggers it is not deployed.
- Testnet: the deployer 0xB154…28Be owns v3 and v4 by decision. Mainnet v1 owner is a single key, `0x4682F12D04C44cD8FBb83C21142e1255626E58D1`, not a multisig.
- Activity uses the explorer API and RPC, not a dedicated indexer.
- Protection reduces debt when conditions are met. Prices can move faster than any keeper, so it does not guarantee against liquidation.

## Safety

- Unaudited. Arc Testnet is live; Arc Mainnet is for integration testing and read-only in the app.
- No sample data in the app: every balance, position and event is read from chain, and a failed read is shown as a failure.
- No keys in the repository. Keys come from environment variables or a Foundry keystore.

## Limits, alerts and operations (v5)

- **Daily limit:** a rolling 24-hour window. Each repayment and tip counts for 24 hours from when it was made.
- **Cooldown:** at least 60 seconds. A **payoff** is a repayment of the whole remaining debt in one transaction (owner decision, 2026-12-22); it is exempt from the cooldown. Every other repayment waits for the cooldown.
- **Tip:** at least 0.01 USDC and at least the gas cost (basefee × 300,000 gas × 1.4, adjustable within 1.0 to 3.0 through a 24 h timelock), but never above 0.5 % of the repayment. For a repayment under 2.00 the cap is lower than the floor, so the cap applies.
- **Admin changes:** keeper changes, feed releases and the tip factor take 24 hours. See [docs/ADMIN_AND_TRUST.md](docs/ADMIN_AND_TRUST.md).
- **Keeper:** indexes policies from `PolicyCreated` events. Several instances can run with `KEEPER_SHARD_INDEX` and `KEEPER_SHARD_COUNT`. The watchdog (`keeper/watchdog.mjs`) alerts when a keeper has not finished a round for an hour. The keeper alerts when a feed is older than 30 minutes or the two price sources are more than 200 bps apart.
- **Incidents:** [docs/INCIDENT_RUNBOOK.md](docs/INCIDENT_RUNBOOK.md). **Security reports:** [SECURITY.md](SECURITY.md).
- **Threat model:** [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md). Arc Mainnet contracts are deployed for integration testing only; the app is read-only there.

