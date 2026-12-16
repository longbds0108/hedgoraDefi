# Hedgora: judge sheet

**What it does.** Loan protection on Arc. You set aside USDC or EURC and sign a policy: when your loan's health factor (HF) falls to your trigger, that reserve repays part of the debt. The contract enforces every limit (per-repayment cap, daily cap, funds, cooldown, expiry, oracle age, and from v4 a 2.00 minimum repayment). Anyone may execute a policy for an optional capped tip, so protection does not depend on Hedgora's keeper. Live app: https://www.hedgora.xyz (also https://hedgora.vercel.app). Status: Arc Testnet live, unaudited.

**Proof on contract v4 (Arc Testnet, 2026-12-10).** Two identical loans per market (debt 12.00, HF 1.60 at the live BTC price). One is protected, one is not. The price falls in two steps.

| | USDC loan (policy #1) | EURC loan (policy #2) |
|---|---|---|
| Price step 1, both loans to HF 1.15 | 48,783.42 → 35,062.41 [`0x727ffd8c…`](https://explorer.testnet.arc.io/tx/0x727ffd8cc1b8cdd081507f88e450fa42bd788d53b4941c095a3f13eabea96d6e) | 44,854.60 → 32,238.79 [`0x06a73bc1…`](https://explorer.testnet.arc.io/tx/0x06a73bc14fda42014649420965c9c1eda3cff0278c4f4a582f430aa66cd73f54) |
| Hosted keeper repays the protected loan | **3 s / 6 blocks** later, 2.25, HF 1.15 → 1.4154 [`0x046f7351…`](https://explorer.testnet.arc.io/tx/0x046f73512d80013bf40ccf0168b77b18954807788ce57714a35d527cf88df51f) | **2 s / 4 blocks** later, 2.25, HF 1.15 → 1.4154 [`0x0e5b9710…`](https://explorer.testnet.arc.io/tx/0x0e5b9710212a9f54e997aa912654d54c288e0c22a55a1578adc5d3d4ca865ed2) |
| Price step 2 | protected HF 1.1692, unprotected HF **0.95** | protected HF 1.1692, unprotected HF **0.95** |
| Second repayment, 2 s after the 60 s cooldown | 2.25, HF → **1.52** [`0xcd9f57d0…`](https://explorer.testnet.arc.io/tx/0xcd9f57d0e4f6632d2a7d22f013eff071b7baaac234094c49de535df7e06a8252) | 2.25, HF → **1.52** [`0x57aa4265…`](https://explorer.testnet.arc.io/tx/0x57aa4265dd049d950cee46243dd7e7d9c78bc0c4b3c4cbf42d0fcdc7c85617a5) |
| Liquidating the protected loan | reverts `NotLiquidatable` (simulated at block 76545081) | reverts `NotLiquidatable` (block 76545339) |
| Liquidating the unprotected loan | liquidated, 6.00 repaid [`0x1b67ec4f…`](https://explorer.testnet.arc.io/tx/0x1b67ec4f7e305c4807cc723f908cbac78329c290fcf2800d0e4b4cd50dba069e) | liquidated, 4.17 repaid [`0x36b0f883…`](https://explorer.testnet.arc.io/tx/0x36b0f88332c480bdbce5e8d71d7f0209865df9cafb61df4dfd69e2599bcf6012) |

**Minimum repayment (v4).** A policy funded with 1.50 on a 7.50 loan: at HF 1.15 `quote()` returns `RepayTooSmall` (1.49 possible, 2.11 wanted); a third-party execute reverts `NotExecutable(11)`; the hosted keeper logged the skip in 31 rounds and sent nothing for 64 s ([proof-v4.md](bench/results/2026-12-10/proof-v4.md#repaytoosmall-funds-under-200-debt-above-200)).

**Latency (v4).** Hosted keeper, 12 runs (6 USDC, 6 EURC, 4 cap-binding): **12 of 12, p50 2 s, p95 3 s** (3 / 5 blocks). Anyone else, with the keeper wallet at 0 gas: **5 of 5, p50 1 s, p95 2 s** ([summary](bench/results/2026-12-10-v4/summary.md)).

**Tip and gas (v4 receipts).** Every repayment 2.25–4.99; tip 0.01 = 0.20–0.44 % of the repayment; gas 289,089–324,836 × 25 gwei = 0.0072–0.0081 USDC; tip / gas 1.23–1.38.

**Known limits.** Unaudited. The lending market and the BTC price feeds are Hedgora mocks: Arc Testnet has no live keyless BTC feed ([docs/SOURCES.md](docs/SOURCES.md#price-feed-on-arc-testnet)). The testnet feed takes only BTC prices signed by Pyth Pro and checked on chain; proof runs move it on purpose. The v4 proof uses the mcirBTC markets (the wallets hold 0.0006 Circle cirBTC, short of two v4-sized loans). One hosted keeper, no alert webhook. Single-key owner on testnet.

## Contracts (v4, Arc Testnet, deployed 2026-12-10, source-verified)

| Contract | Address |
|---|---|
| ProtectionManager | [`0x477f454357B245A74FBae66b62D9d4CC671F65b2`](https://explorer.testnet.arc.io/address/0x477f454357B245A74FBae66b62D9d4CC671F65b2) |
| ReserveVault | [`0xfBf76f90a15229e6c1De55286067c7E5BA85C1db`](https://explorer.testnet.arc.io/address/0xfBf76f90a15229e6c1De55286067c7E5BA85C1db) |
| RepayExecutor | [`0x8c82333fa9ACbC88131a1fa09E89ac7A50e2508d`](https://explorer.testnet.arc.io/address/0x8c82333fa9ACbC88131a1fa09E89ac7A50e2508d) |

v4 changes against v3 ([docs/NEXT_CONTRACT_VERSION.md](docs/NEXT_CONTRACT_VERSION.md)): a repayment under 2 units of the debt token is refused unless it clears the loan (`RepayTooSmall`), and "max per repayment" must be at least 2 units; `decreaseAllocation` bumps the policy version, so an executor's stale quote reverts instead of wasting gas; after a pause the admin must wait 7 days before pausing again. Kept from v3: 24-hour timelock on adapter and oracle-window changes, a pause that blocks only new exposure (at most 7 days), 0.01 minimum tip, execution against the expected policy version, one-transaction funding with EIP-2612 permit, `previewPolicy`. The adapters, markets and feeds are the v3 ones, re-registered in the v4 constructor. Owner: the deployer `0xB154F7928c3C38b2e44AaED02b63ee47952228Be` (a mainnet deployment would use a multisig, [contracts/script/safe-handover.mjs](contracts/script/safe-handover.mjs)); keeper `0xeB547BF08F04bcF8911dCCD0989175513a9E0089`, allowlisted with `setKeeper`; feed owner `0x0B9559b67F06F9e04F88423c6d67F3cA715DB4c4`. Manifest: [contracts/deployments/arc-testnet.json](contracts/deployments/arc-testnet.json); v3 in `arc-testnet-v3.json`, v2 in `arc-testnet-v2.json`.

Arc Mainnet: v1 contracts deployed for integration testing, unaudited, single-key owner; the app only reads mainnet.

**Why Arc.** USDC is the gas token, so fees are in dollars; USDC and EURC are native; blocks take about 0.5 s (400 blocks in 202 s); Circle CCTP V2 brings USDC in from other chains; Circle's testnet cirBTC is the collateral on the main test markets.

## 60-second proof

Run by `bench/proof-v4.mjs` on 2026-12-10, every figure read from chain; all 22 transactions re-read with `eth_getTransactionReceipt` (status 1, right contract, expected event). Full record with every step: [bench/results/2026-12-10/proof-v4.md](bench/results/2026-12-10/proof-v4.md).

- Base price: the feed's live BTC price at setup (feed refresher, Coinbase): 48,783.42 USD and 44,854.60 EUR per cirBTC. Each wallet's loan: 12.00 debt, HF 1.60, the same collateral (0.00049198 mcirBTC on the USDC market, 0.00053507 on the EURC market).
- Before signing, `previewPolicy` showed: acts below 39,635.77 USD (36,443.85 EUR); liquidation price 30,489.05 → 24,772.35 USD (28,033.73 → 22,777.41 EUR) after a repayment of 2.25 plus a 0.01 tip. Policy: Balanced 1.30 → 1.60, max 2.26 per repayment, daily 4.52, cooldown 60 s, funds 4.55, created with a permit in one transaction ([`0x7f1d5aae…`](https://explorer.testnet.arc.io/tx/0x7f1d5aae553bd4679d4234c13715c88e5a0d8bd349f48321a992cbc93230a813), [`0x1ccf74d0…`](https://explorer.testnet.arc.io/tx/0x1ccf74d0197e89ddc6c42a86d48a082f15399e5f066664e8b6c9f51ab88afea4)).
- The first price step fell straight past the trigger to HF 1.15, so the capped repayment (2.25) brought the HF to 1.4154, not 1.60. Price step 2 left the protected loan at 1.1692; the next repayment came 2 s after its 60 s cooldown ended.
- The EURC liquidation repaid 4.174649 of the 6.000005 the close factor allowed: that is what the liquidator wallet held.
- Protected wallet `0x42614A8782C36D94125d995f14BD12260e6E31D4`, unprotected wallet `0x098Ca371DB842c725DE34a184BFF9aac743Ca9b1` (no v4 policy, read at block 76545631), keeper `0xeB547BF08F04bcF8911dCCD0989175513a9E0089`, liquidator `0xe56215b0b64bca8Bb0ee456314C0a8b32beC63d9`. Both policies were revoked after their run.

The v3 proof (2026-12-10, Circle cirBTC markets, keeper 3 s / 2 s, protected HF 1.3217 vs unprotected 0.95) stays as history: [bench/results/2026-12-10/proof-v3.md](bench/results/2026-12-10/proof-v3.md).

## Proof on chain

1. **Automatic repayment by the hosted keeper on v4.** The 60-second proof above (4 executions) and 12 benchmark executions ([Latency](#latency)).
2. **Permissionless execution with the keeper unable to send (v4, 2026-12-10).** From block 76549305 to block 76549560 the keeper wallet held 0 USDC, Arc's gas token, so no keeper instance could send. Every execution in that range was done by the bench wallet `0xe56215b0b64bca8Bb0ee456314C0a8b32beC63d9`, which has no role: 5 of 5 runs, tip 0.01 each. The keeper's balance (0) and nonce (498) were read before and after every run (`bench/results/2026-12-10-v4/keeper-guard.json`). Its gas was taken with [`0xec7cae8f…`](https://explorer.testnet.arc.io/tx/0xec7cae8f9ae0718259ba28a98329715f68aa41bf473b2c593b4827fc28727b9b) (76.356514212344309338 USDC) and given back with [`0x3d2c368e…`](https://explorer.testnet.arc.io/tx/0x3d2c368e47a68514330fbb97c2ab6011fb904de7119f07c37072738450a95871) (same amount).

    | Run | Token | Policy | Price update block | Execution block | Repaid | Tip | Latency | Execution |
    |---|---|---|---:|---:|---:|---:|---|---|
    | 1 | USDC | #8 | 76549340 | 76549343 | 4.99 | 0.01 | 1 s / 3 blocks | [`0x1c23b945…`](https://explorer.testnet.arc.io/tx/0x1c23b945703038ff5cf800eda5b009c721925a93d348dfd6a6c92cf4a7f21a08) |
    | 2 | EURC | #9 | 76549373 | 76549376 | 4.99 | 0.01 | 2 s / 3 blocks | [`0x8561f408…`](https://explorer.testnet.arc.io/tx/0x8561f408f45af2d04d2b574084d4256696a50d99231198c1611c65108a21e2f7) |
    | 3 | USDC | #8 | 76549412 | 76549415 | 4.99 | 0.01 | 1 s / 3 blocks | [`0x07b8c86e…`](https://explorer.testnet.arc.io/tx/0x07b8c86e17b6f558136869be322daf32b01ff2884bc8d68997282087e6850fcd) |
    | 4 | EURC | #9 | 76549456 | 76549459 | 4.99 | 0.01 | 1 s / 3 blocks | [`0x9d234c68…`](https://explorer.testnet.arc.io/tx/0x9d234c683f6e8b0e90338558279ee8f2a6635965d443e760bacc1529d80d1e3f) |
    | 5 | USDC | #8 | 76549508 | 76549511 | 4.816895 | 0.01 | 1 s / 3 blocks | [`0x72322906…`](https://explorer.testnet.arc.io/tx/0x723229066528753b0df860ad94d3cccf6ea85b086805ed85f3f85e7da87beefb) |

    Earlier attempts the same day are kept with a README each ([bench/results/2026-12-10-v4/](bench/results/2026-12-10-v4/README.md)). The v3 permissionless phase (5 of 5, keeper at 0 gas from block 76532367 to 76532677) is history in [bench/results/2026-12-10/summary.md](bench/results/2026-12-10/summary.md).
3. **Permissionless execution with a tip (v2, history).** https://explorer.testnet.arc.io/tx/0x56d817e41d4f21f20bb8d87e111608ee3d2705fda3d50a337e5a4c6acb12a364: 0.77117 USDC repaid by a wallet with no role, 0.003855 USDC tip, HF 2.10 → 2.60.
4. **CCTP top-up into the reserve.** Burn on Base Sepolia: https://sepolia.basescan.org/tx/0x636c674ca54575db281b7ed9641d62888405a73d6828eb583bfb2882858f4547. Mint on Arc: https://explorer.testnet.arc.io/tx/0xd4c9cee867d0cc763a3100fb4ef5aef5caad8b002bf5ff87d31c6e53c44dbde9. Deposit into the reserve: `0x48d5bc303027fc13ff80e2963e0e1536568ed456042263ac542366a7790c9ac7`.

**History (v1, deprecated).** Automatic repayment by the keeper: https://explorer.testnet.arc.io/tx/0xa35c6abed7994f1c768df8c046fc9ce0ba8a046a4dee1ce1b955ef5a4d8181a1 (block 75751175), debt 21 → 20 USDC, HF 1.52 → 1.60. v1 was replaced because its admin key was exposed.

## Gas and tip economics (measured from receipts)

- `tip = min(max(amount × tipBps / 10,000, 0.01), tipMax, amount)`; `tipMax ≥ 0.01` when a tip is offered; `amount + tip ≤ budget`; no tip leaves the vault unless the repayment is verified (fuzzed in `contracts/test/TipEconomics.t.sol`). Form defaults: 0.1 %, floor 0.01, cap 1.00 (`apps/web/lib/tip.ts`).
- v4 refuses a repayment under 2 units unless it clears the loan, so the 0.01 floor is at most 0.5 % of any repayment that is not a final payoff (fuzzed in `contracts/test/MinRepay.t.sol`, and as an invariant). Measured on v4: 21 executions (4 in the proof, 17 in the benchmark), repayments 2.25–4.99, tip 0.01 = 0.200–0.444 %.
- Gas on v4: 289,089–324,836 × 25 gwei = 0.0072–0.0081 USDC per execution; tip / gas 1.2313–1.3836 ([bench/results/2026-12-10-v4/summary.md](bench/results/2026-12-10-v4/summary.md), [proof-v4.md](bench/results/2026-12-10/proof-v4.md)).
- History: on v3, before the minimum repayment, policy #3 repaid 0.107186 USDC with a 0.01 tip, 9.33 % of the repayment ([`0x2fd6ce61…`](https://explorer.testnet.arc.io/tx/0x2fd6ce6188e4f3a93255db447ddbb0a3bc12c8b23c3ede650f32748ecfcd9dce)); this is what v4 refuses. On v2 a tip of 0.003855 USDC was below the 0.0072688 USDC gas (tx `0x56d817e4…2a364`); v3 added the 0.01 floor.

## Latency

- Block time: 0.505 s average (measured on Arc Testnet).
- Hosted keeper on v4, 12 runs (6 USDC, 6 EURC; 4 limited by the per-repayment cap), 2026-12-10: **12 of 12; p50 2 s, p95 3 s, max 3 s; p50 3 blocks, p95 5 blocks** from the price update to the `ProtectionExecuted` block ([bench/results/2026-12-10-v4/summary.md](bench/results/2026-12-10-v4/summary.md), generated by `bench/summary.mjs` from `runs.csv`; all 34 transactions of both phases re-read by `bench/verify-runs.mjs`). Block timestamps have 1-second granularity.
- Permissionless phase (keeper wallet at 0 gas, no-role executor), 5 runs: **5 of 5; p50 1 s, p95 2 s; 3 blocks**.
- The benchmark loans: 32.00 debt at HF 1.60 at the live price (48,664.545 USD, 44,726.22 EUR), max 5.00 per repayment; each run drops the price to HF 1.20 (cap-binding) or 1.25.
- Three earlier attempts the same day are kept, each with its reason: 10 of 12, stopped by `RepayTooSmall` after a too-deep first drop; a permissionless run with the keeper still holding gas (marked failed by the guard); and a full 17 of 17 run at a leftover drop price instead of the live price ([bench/results/2026-12-10-v4/](bench/results/2026-12-10-v4/README.md)).
- v3, history: 12 of 12, p50 5 s, p95 9 s ([bench/results/2026-12-10/summary.md](bench/results/2026-12-10/summary.md)).
- The keeper runs at most one round every 2 s (`ROUND_MIN_INTERVAL_MS`), because Arc's public RPC refused bursts of reads at about one round per block. Latency is bounded by that interval.

## Tests (run 2026-12-10, contract v4; counts printed by `contracts/script/test-summary.sh all`)

| Suite | Result |
|---|---|
| Foundry, unit, fuzz, invariants (1000 fuzz runs) | 235 passed, 0 failed, 4 skipped (fork tests, gated); 239 in total. Each of the 6 invariants counts as one test; Foundry's own line reads 230/0/4 because it runs them as one campaign |
| Foundry fork tests (`FORK_TESTS=true`, network needed) | 20 passed in 6 suites on 2026-12-10 (Stork and Pyth Pro on Arc Testnet; Morpho Blue and Aave V4 on Arc Mainnet and on Ethereum) |
| Coverage (lines / branches) | ProtectionManager 100 % / 98.75 %, RepayExecutor and ReserveVault 100 % / 100 % ([docs/STATIC_ANALYSIS.md](docs/STATIC_ANALYSIS.md)) |
| Slither 0.11.6 | no Medium or High finding; every finding triaged in [docs/STATIC_ANALYSIS.md](docs/STATIC_ANALYSIS.md) |
| Keeper tests | 26 unit tests, 29 keeper e2e checks and 27 feed refresher e2e checks on anvil passed (several instances on one key, RPC fallback; refresher: pause, gas, RPC retry, abnormal reading) |
| Bench summary generator (fixture) | 8 checks passed |
| Web unit tests (`npm test`) | 81 passed (2026-12-16) |
| Web typecheck and production build | passed |

## Why a reserve instead of repaying now?

Repaying from the collateral would mean selling it, or swapping it, while its price is falling: at the worst price and with slippage. A reserve is stablecoins you hold in advance, so a repayment is a same-asset transfer of the debt token (USDC for USDC debt, EURC for EURC debt). It needs no swap and no new approval at the moment prices move.

The reserve costs little while the loan is healthy. Free reserve funds can be withdrawn at any time, and only the amount a policy allocates can repay, within that policy's limits. The trade-off is capital: the allocated part sits idle until the trigger fires. Hedgora accepts that because the repayment has to succeed when prices fall fastest.

## Business model (planned, not live)

Nothing here is in the contracts today: there is no protocol fee and no treasury in the code. Options under consideration are a fee on the reserve allocated to each policy, and a share of the optional execution tip on repayments that Hedgora's own keeper makes. The tip goes to whoever executes the policy; anyone may execute it.

Any fee would be set in the contract before mainnet use, shown in the app before a policy is signed, and listed here. No fee is charged on Arc Testnet.

## Known limits

- Unaudited. Arc Mainnet runs the v1 contracts for integration testing, with a single-key owner. On 2026-12-16, `paused()` on its ProtectionManager returned `false`.
- The lending market and price feeds on testnet are Hedgora mocks. Arc Testnet has no live keyless BTC/USD or EUR/USD feed: Chainlink and Pyth Core list Arc mainnet only, and Stork's on-chain BTCUSD is 171 days old ([docs/SOURCES.md](docs/SOURCES.md#price-feed-on-arc-testnet)). Since 2026-12-10 each feed is owned by a `PythProFeedRelay`, which writes only BTC prices signed by Pyth Pro after the Pyth Pro verifier on Arc checks the signature; proof runs move the price on purpose. A separate Railway service (`feed-refresher`, `keeper/feed-refresher.mjs`) relays the signed updates 24/7 and pays gas from the feed-owner wallet, not the keeper wallet. That wallet owns the relays and can release a feed for a proof run. So the testnet price depends on Pyth Pro, that service and one key, and the feeds go stale (the keeper then skips with `StalePrice`) if that service stops or its wallet runs out of USDC for gas.
- The v4 proof runs on the mcirBTC markets: a v4 loan whose repayment at the trigger is at least 2.00 needs about 0.0005 cirBTC, and the proof wallets hold about 0.0006 of Circle's cirBTC in total.
- The Morpho Blue adapter is deployed on Arc Mainnet only (v1, integration testing). The Aave V4 adapter is not deployed on any Arc network; Aave V4 is live on Arc Mainnet (Main Spoke `0xB843bdC3a87A05E77E07Df9FE48928b3A34b134d`, Forex Spoke `0x4164EBCAF74670aa74C8D4F59de6157c0780F1bB`) and not on Arc Testnet. The adapter is fork-tested against the Arc Main Spoke, including a repayment through Hedgora. The Stork adapter is built, not deployed (no API key); Pyth Pro replaced it as the testnet price source on 2026-12-10 (`PythProFeedRelay`, `docs/SOURCES.md`).
- Refund bug of `executeProtectionWithPrice` (unused `msg.value` not refunded): fixed since v3 (`contracts/test/PriceRefund.t.sol`); the testnet v2 and mainnet v1 code still has it, and the Stork path that triggers it is not deployed.
- One hosted keeper (Railway), no alert webhook. A second instance on the same key was seen on 2026-12-10; overlapping instances cause skipped or reverted sends, never a wrong repayment, because the contract alone decides whether and how much to repay ([keeper/README.md](keeper/README.md#running-more-than-one-keeper)). The permissionless proof rests on the keeper wallet holding 0 USDC, not on the keeper being off.
- The mock markets share their price feeds with the cirBTC markets (USD: `mock-usdc` and `cirbtc-usdc`; EUR: `mock-eurc` and `cirbtc-eurc`). Proofs and benchmarks revoke the other policies first ([bench/README.md](bench/README.md)).
- Owner: the deployer key on testnet (a mainnet deployment would hand over to a multisig).
- v4 accepts a "most per repayment" of exactly 2.00 with a tip, but the repayment and its tip must fit in that limit, so such a policy repays at most 1.99 and is always refused (`RepayTooSmall`). The app does not allow it (its floor is 2.01 with the default tip), and `/protect` blocks any level whose first repayment would be under 2.00. A policy created outside the app can still hit this; the contract check is listed in [docs/NEXT_CONTRACT_VERSION.md](docs/NEXT_CONTRACT_VERSION.md). Found in the heuristic review of `/protect` ([docs/USABILITY_TEST.md](docs/USABILITY_TEST.md#4-heuristic-review-of-protect-nielsens-10-contracts-v4)).

Details: [README.md](README.md) (what is proven where), [docs/TESTNET_EVIDENCE.md](docs/TESTNET_EVIDENCE.md), [docs/SOURCES.md](docs/SOURCES.md).
