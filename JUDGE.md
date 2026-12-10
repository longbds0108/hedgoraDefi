# Hedgora: judge sheet

**What it does.** Loan protection on Arc. A USDC or EURC reserve repays part of a loan when its health factor reaches a trigger you set. Limits are enforced on chain: per-run cap, daily cap, allocation, cooldown, expiry and oracle age. Anyone may execute a policy and earn an optional capped tip, so protection does not depend on one keeper.

**Why Arc.** USDC is the gas token, so fees are in dollars. USDC and EURC are native. Blocks take about 0.5 s (measured: 400 blocks in 202 s). Circle CCTP V2 brings USDC in from other chains. Circle's testnet cirBTC is the collateral on the main test markets.

**Status.** Arc Testnet = live, unaudited. Arc Mainnet = contracts deployed for integration testing, paused, unaudited, single-key owner, do not use with real funds.

## Contracts (v3, Arc Testnet, deployed 2026-12-09, source-verified, 14 contracts)

| Contract | Address |
|---|---|
| ProtectionManager | `0xd21bc27Fce74BEc374F9454e4e79af1D522b2642` |
| ReserveVault | `0xfFE873cDaAF1755268FC130E8d61fc7d79c9B903` |
| RepayExecutor | `0xebF155711b2668e533fbb45130961550b3e44183` |

v3 adds a 24-hour timelock on adapter and oracle-window changes, an admin pause that blocks only new exposure (each pause lasts at most 7 days; the admin can pause again), a 0.01 minimum tip, execution with the expected policy version, one-transaction funding (`createPolicyWithDeposit`, `topUpPolicy`, with EIP-2612 permit) and `previewPolicy`. Details: [docs/ADMIN_AND_TRUST.md](docs/ADMIN_AND_TRUST.md), [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md).

Owner: `0xB154F7928c3C38b2e44AaED02b63ee47952228Be`, the v3 deployer, by decision on testnet; a mainnet deployment would use a multisig ([contracts/script/safe-handover.mjs](contracts/script/safe-handover.mjs)). The mock price feeds belong to a separate feed-owner wallet `0x0B9559b67F06F9e04F88423c6d67F3cA715DB4c4`, not to the keeper (`owner()` read on both feeds on 2026-12-09). The v2 contracts are listed in `contracts/deployments/arc-testnet-v2.json`; the v2 transactions below stay valid as history.

## 60-second proof

Two identical loans per market (0.00015 cirBTC collateral, HF 1.60). One wallet protects its loan, the other does not. The mock price falls in two steps; the Hedgora keeper repays the protected loan, and a third party liquidates the unprotected one. Run on Arc Testnet on 2026-12-10 by `bench/proof-v3.mjs`; every figure below is read from chain, and every transaction was re-read with `eth_getTransactionReceipt` (14 of 14 status 1, right contract, expected event). Full record: [bench/results/2026-12-10/proof-v3.md](bench/results/2026-12-10/proof-v3.md).

| | cirBTC / USDC (policy #3) | cirBTC / EURC (policy #4) |
|---|---|---|
| Preview before signing (`previewPolicy`) | acts below 65,000.02; liquidation price 50,000.02 → 40,625.01 after a repayment | acts below 60,125.02; liquidation price 46,250.02 → 37,578.13 after a repayment |
| Policy: Balanced 1.30 → 1.60, max 2.00 per repayment, funds 4.00, created with a permit in 1 tx | [`0x0861447e…`](https://explorer.testnet.arc.io/tx/0x0861447ec494c581c16ccd31cccf1dc680290f68ef53c57e61766ed8ab4c680d) | [`0xc0475ffe…`](https://explorer.testnet.arc.io/tx/0xc0475ffe6f22ebc4ba03cc8b44667e532c48f6fd27a0bd8d8558720b6aadbbf2) |
| Price step 1: both loans to HF 1.15 | 80,000 → 57,500.02, block 76523477, [`0x95fd8265…`](https://explorer.testnet.arc.io/tx/0x95fd8265e7d342a889b93cd9517632c51dc3d193508cc49f41c7f9f7d0b7ebc2) | 74,000 → 53,187.52, block 76523579, [`0x7689a3f0…`](https://explorer.testnet.arc.io/tx/0x7689a3f04fe1d6ab330e2ec29b6b4f1765474b35de93037af60fe186f4a60ad3) |
| Keeper repays the protected loan | block 76523483, **6 blocks / 3 s** later, [`0x6205018f…`](https://explorer.testnet.arc.io/tx/0x6205018f7a396c2e7667d17df9f8fbaf9a3134cbf627fa85bb1871181a3fd21a): repaid 1.687501 USDC, HF 1.15 → 1.60, debt 6.00 → 4.31 | block 76523583, **4 blocks / 2 s** later, [`0x51bb5698…`](https://explorer.testnet.arc.io/tx/0x51bb56986b95eec52314e836ba90cdf71e5b9bae624bdb637a34ff88a4cc7573): repaid 1.560939 EURC, HF 1.15 → 1.60, debt 5.55 → 3.99 |
| Tip | 0.01 USDC = 0.593 % of the repayment (repayment under 2.00, so above 0.5 %: the 0.01 minimum tip) | 0.01 EURC = 0.641 % of the repayment (under 2.00, so above 0.5 %) |
| Price step 2: unprotected loan below HF 1.00 | 47,500.01, [`0xe220e8ae…`](https://explorer.testnet.arc.io/tx/0xe220e8aeee51787072f03b6291fc627bfea8a0a81f5735b68df575649ac39fe4): protected HF **1.3217**, unprotected HF **0.95** | 43,937.52, [`0x17fc44bd…`](https://explorer.testnet.arc.io/tx/0x17fc44bd3c07f6720b06aa9b3664bbf5ec2efef40c6c8b0653383a9d3f739199): protected HF **1.3217**, unprotected HF **0.95** |
| Liquidating the protected loan | simulated at block 76523496: reverts `NotLiquidatable` (not sent) | simulated at block 76523592: reverts `NotLiquidatable` (not sent) |
| Liquidating the unprotected loan | [`0x2fa8d18c…`](https://explorer.testnet.arc.io/tx/0x2fa8d18cd66fac7c77a3cebf131e6565480cfe8a334a9f79e7a7ad68c78850f3): 3.000001 USDC repaid, 0.00006631 cirBTC seized | [`0xc7a694c7…`](https://explorer.testnet.arc.io/tx/0xc7a694c7a7b70e3291999d9b746ff0baaaed49f41412795a138d165f0cf1787a): 2.775001 EURC repaid, 0.00006631 cirBTC seized |

Protected wallet `0x42614A8782C36D94125d995f14BD12260e6E31D4`, unprotected wallet `0x098Ca371DB842c725DE34a184BFF9aac743Ca9b1`, keeper `0xeB547BF08F04bcF8911dCCD0989175513a9E0089`, liquidator `0xe56215b0b64bca8Bb0ee456314C0a8b32beC63d9`. The unprotected wallet's policies #1 and #2 were revoked during the usability test, before this proof; their allocation is 0 and they do not cover the loans used here (read on chain at block 76523651: 0 live policies).

## Proof on chain

1. **Automatic repayment by the keeper on v3.** See [60-second proof](#60-second-proof) above (USDC and EURC, 2026-12-10), and 12 further keeper executions in [Latency](#latency).
2. **Permissionless execution with the keeper unable to send (v3, 2026-12-10).** From block 76532367 to block 76532677 the keeper wallet `0xeB547BF08F04bcF8911dCCD0989175513a9E0089` held 0 USDC, Arc's gas token, so no keeper instance could send a transaction. Every execution in that range was done by the bench wallet `0xe56215b0b64bca8Bb0ee456314C0a8b32beC63d9`, which has no role (`isKeeper` false): 5 of 5 runs, tip 0.01 each, 1–2 s and 2–3 blocks after the price update. The keeper's balance and nonce (455) were read before and after every run (`bench/results/2026-12-10/keeper-guard.json`). Its gas was taken with [`0x5d98486a…`](https://explorer.testnet.arc.io/tx/0x5d98486a20e3d9663567ecb93849db4a38ba973715821b5d1e86c8d4c94972a4) (76.455534162344309338 USDC, block 76532367) and given back with [`0x38cb3ca3…`](https://explorer.testnet.arc.io/tx/0x38cb3ca37882a4e25bede0f2d0c3f0fcd9965e5f8da462208a5eb890445e1d49) (same amount, block 76532678).

    | Run | Token | Policy | Price update block | Execution block | Repaid | Tip | Latency | Execution |
    |---|---|---|---:|---:|---:|---:|---|---|
    | 1 | USDC | #5 | 76532462 | 76532465 | 4.375001 | 0.01 | 1 s / 3 blocks | [`0x1f52cae3…`](https://explorer.testnet.arc.io/tx/0x1f52cae3b0835b9f24e2857de310e97f6fe8bc0eaafb13bd65fcd565122cfba4) |
    | 2 | EURC | #6 | 76532494 | 76532497 | 4.375078 | 0.01 | 1 s / 3 blocks | [`0x701b0af4…`](https://explorer.testnet.arc.io/tx/0x701b0af4d7dbd24c9e46a15f52e50a2195aa9fec31c65d95f3aa1260acf71292) |
    | 3 | USDC | #5 | 76532533 | 76532536 | 3.41797 | 0.01 | 2 s / 3 blocks | [`0xb2226d3d…`](https://explorer.testnet.arc.io/tx/0xb2226d3d2bd4abc987f19e2f5712a88e9da8c29d3ba8edd73a42639c75eea3f3) |
    | 4 | EURC | #6 | 76532598 | 76532600 | 3.418031 | 0.01 | 1 s / 2 blocks | [`0x6a09995a…`](https://explorer.testnet.arc.io/tx/0x6a09995ab668967520dcbe8d62156d06e77ddf98beb32af7db9d0dd84ebb9ac1) |
    | 5 | USDC | #5 | 76532649 | 76532652 | 2.67029 | 0.01 | 2 s / 3 blocks | [`0xf1e5cc8f…`](https://explorer.testnet.arc.io/tx/0xf1e5cc8f593c8e5478ce7d93d3e5e2d45cfb1d74d894b8ed842e544851fb95f7) |

    Two earlier attempts the same day are not counted: a keeper instance was still running (`bench/results/2026-12-10/attempt-1/`, `attempt-2/`).
3. **Permissionless execution with a tip (v2, history).** https://explorer.testnet.arc.io/tx/0x56d817e41d4f21f20bb8d87e111608ee3d2705fda3d50a337e5a4c6acb12a364. Executed by a wallet with no role: 0.77117 USDC repaid, 0.003855 USDC tip, HF 2.10 → 2.60.
4. **CCTP top-up into the reserve.** Burn on Base Sepolia: https://sepolia.basescan.org/tx/0x636c674ca54575db281b7ed9641d62888405a73d6828eb583bfb2882858f4547. Mint on Arc: https://explorer.testnet.arc.io/tx/0xd4c9cee867d0cc763a3100fb4ef5aef5caad8b002bf5ff87d31c6e53c44dbde9. Deposit into the reserve: `0x48d5bc303027fc13ff80e2963e0e1536568ed456042263ac542366a7790c9ac7`.

**History (superseded, v1 contracts, deprecated).** Automatic repayment by the keeper: https://explorer.testnet.arc.io/tx/0xa35c6abed7994f1c768df8c046fc9ce0ba8a046a4dee1ce1b955ef5a4d8181a1 (block 75751175). Debt 21 → 20 USDC, HF 1.52 → 1.60. v1 was replaced because its admin key was exposed.

## Gas and tip economics (measured from receipts)

- `executeProtection` on v2, tx `0x56d817e41d4f21f20bb8d87e111608ee3d2705fda3d50a337e5a4c6acb12a364`: gasUsed 290,752 × 25 gwei = 0.0072688 USDC.
- v1 keeper execution, tx `0xa35c6abed7994f1c768df8c046fc9ce0ba8a046a4dee1ce1b955ef5a4d8181a1`: gasUsed 269,785 × 25 gwei = 0.006744625 USDC.
- The v2 permissionless run above paid a 0.003855 USDC tip, which is below its gas cost. The policy form now defaults the tip cap to 0.01 USDC (at least the measured cost) and warns when a cap is set below the measured cost.
- **v3 receipt (2026-12-10).** Keeper execution `0x6205018f7a396c2e7667d17df9f8fbaf9a3134cbf627fa85bb1871181a3fd21a`: gasUsed 319,624 × 25 gwei = 0.0079906 USDC, tip 0.01 USDC = 1.25 × the gas. Across the 12 benchmark executions gas was 285,372–286,502 (0.0071–0.0072 USDC) and tip / gas 1.396–1.402 ([bench/results/2026-12-10/summary.md](bench/results/2026-12-10/summary.md)).
- From contract v3 (deployed on testnet 2026-12-09), a policy that offers a tip pays at least `MIN_TIP` = 0.01 (1.25–1.40 × the gas measured on v3): `tip = min(max(amount × tipBps / 10,000, 0.01), tipMax, amount)`, and `tipMax ≥ 0.01` is required when `tipBps > 0`. From 2 units of repayment up, the tip stays within 0.5 % of the repayment. `amount + tip ≤ budget` still holds, and no tip leaves the vault unless the repayment is verified (fuzzed in `contracts/test/TipEconomics.t.sol`). The form defaults are 0.1 %, floor 0.01, cap 1.00 (`apps/web/lib/tip.ts`). There is no per-policy floor: a second field would change the policy struct for little gain, since the contract floor already covers the measured gas and the percentage scales with larger repayments. Measured on v3 (2026-12-10): see the receipt below.

## Latency

- Block time: 0.505 s average (measured on Arc Testnet).
- Execution latency, hosted keeper on v3, 12 runs (6 USDC, 6 EURC, 2 of them limited by the per-repayment cap), 2026-12-10: **12 of 12 executed; p50 5 s, p95 9 s; p50 10 blocks, p95 19 blocks** from the price update to the `ProtectionExecuted` block ([bench/results/2026-12-10/summary.md](bench/results/2026-12-10/summary.md), generated by `bench/summary.mjs` from `runs.csv`; all 24 transactions re-read by `bench/verify-runs.mjs`). Latency uses block timestamps, which have 1-second granularity.
- Permissionless phase (keeper without gas, no-role executor), 5 runs: **5 of 5; p50 1 s, p95 2 s; 3 blocks** (same summary, mode `permissionless`).
- A first attempt the same day recorded 7 of 12: the 5 failures were the benchmark driver's own price updates (4 refused by the public RPC with "eth_sendRawTransaction does not exist", 1 out of gas at the estimate), not the keeper; no run timed out waiting for the keeper. The driver now sends with estimate + 20 % and retries that RPC answer. Kept as [bench/results/2026-12-10/attempt-1/summary.md](bench/results/2026-12-10/attempt-1/summary.md).
- Small repayments: in 4 of the 12 runs the repayment was under 2.00 (1.22–1.57), where the 0.01 tip is 0.639–0.818 % of the repayment.
- The mock markets share price feeds with the cirBTC markets, so the deeper benchmark drops also triggered the proof policies #3 and #4: 6 more keeper executions, two of them from HF 1.0197 back to 1.60, until both policies' funds were used up. The smallest repaid 0.107186 USDC with a 0.01 tip (9.33 %). Listed in [docs/TESTNET_EVIDENCE.md](docs/TESTNET_EVIDENCE.md).
- The keeper runs at most one round every 2 s (`ROUND_MIN_INTERVAL_MS`), because Arc's public RPC refused bursts of reads at about one round per block. Execution latency is bounded by that interval.

## Tests (run 2026-12-10, contract v3; counts printed by `contracts/script/test-summary.sh all`)

| Suite | Result |
|---|---|
| Foundry, unit, fuzz, invariants (1000 fuzz runs) | 220 passed, 0 failed, 4 skipped (fork tests, gated); 224 in total. Each of the 5 invariants counts as one test; Foundry 1.8.4's own line reads 216/0/4 because it runs them as one campaign |
| Foundry fork tests (`FORK_TESTS=true`, network needed; last run at the expected-version change) | 12 passed (Stork on Arc Testnet; Morpho Blue on Arc Mainnet and Ethereum; Aave V4 on Ethereum) |
| Coverage (lines / branches) | ProtectionManager 100 % / 98.63 %, RepayExecutor and ReserveVault 100 % / 100 % ([docs/STATIC_ANALYSIS.md](docs/STATIC_ANALYSIS.md)) |
| Slither 0.11.6 | no Medium or High finding left; every one triaged in [docs/STATIC_ANALYSIS.md](docs/STATIC_ANALYSIS.md) |
| Keeper tests | 10 unit tests and 28 e2e checks on anvil passed (including several instances on one key) |
| Bench summary generator (fixture) | 8 checks passed |
| Web unit tests (`npm test`) | 64 passed |
| Web typecheck and production build | passed |

## Known limits

- Unaudited. Arc Mainnet is for integration testing, has a single-key owner, and must not be used with real funds.
- Lending market and price feeds on testnet are Hedgora mocks; Arc Testnet has no fresh BTC feed. On v3 the feeds are owned by a separate feed-owner wallet, not the keeper.
- The Morpho Blue adapter is deployed on Arc Mainnet only (v1, integration testing). The Aave V4 adapter is not deployed on any Arc network. The Stork adapter is built, not deployed (no API key).
- Refund bug: `executeProtectionWithPrice` did not refund unused `msg.value`, and the Stork adapter kept the ETH of skipped updates. Fixed in v3 (deployed on testnet, `contracts/test/PriceRefund.t.sol`). The testnet v2 and mainnet v1 code still has the old behaviour; the Stork path that triggers it is not deployed.
- Tip on tiny repayments: under 2.00 the 0.01 minimum tip is more than 0.5 % of a repayment, and at 0.01 or less it equals the repayment. **Observed on v3:** policy #3 repaid 0.107186 USDC and paid a 0.01 tip, 9.33 % of the repayment, https://explorer.testnet.arc.io/tx/0x2fd6ce6188e4f3a93255db447ddbb0a3bc12c8b23c3ede650f32748ecfcd9dce (block 76525140). The UI check is not enough: the form refuses "Max per repayment" under 2.00 and the app warns when funds fall under 2.00, but once the funds are nearly used up the allocation, not the per-repayment cap, sets the amount, and the contract still pays the floor tip on what is left. **TODO, priority 1 for the next contract version:** skip the execution when the amount is under 2 units of the debt token and also under the remaining debt (a repayment that clears the whole debt stays allowed). See [docs/NEXT_CONTRACT_VERSION.md](docs/NEXT_CONTRACT_VERSION.md) #1 and [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md) T17.
- Admin pause: each pause lasts at most 7 days; the admin can pause again. A pause only blocks new exposure; protection, revokes and withdrawals keep working. A gap between pauses is left to the next version.
- `expectedVersion` does not cover `decreaseAllocation`: an owner can empty the allocation after an executor's quote, and the executor loses its gas (no funds at risk). Pinned by `test_DecreaseAllocation_DoesNotBumpVersion_KnownLimit`; THREAT_MODEL T18.
- The testnet keeper has no alert webhook configured yet.
- A second keeper instance, outside Railway, also uses the testnet keeper key (seen on 2026-12-10, location not yet found). Because every keeper simulates before sending and the contract alone decides whether and how much to repay, overlapping instances mostly cause skipped sends, reverted duplicates that pay gas, or nonce errors; they do not affect funds or the correctness of a repayment. The keeper handles nonce conflicts without retry loops ([keeper/README.md](keeper/README.md#running-more-than-one-keeper)). The permissionless proof above rests on the keeper wallet holding 0 USDC for its duration, not on the keeper being switched off.
- The mock markets share their price feeds with the cirBTC markets (USD: `mock-usdc` and `cirbtc-usdc`; EUR: `mock-eurc` and `cirbtc-eurc`), so moving one market's price moves the other's. Benchmarks revoke or pause the proof policies first ([bench/README.md](bench/README.md)).
- On v2 a tip could be smaller than the gas (observed above: 0.003855 USDC against 0.0072688 USDC). v3 has a 0.01 floor, measured at 1.25–1.40 × the gas.

Details: [README.md](README.md) (what is proven where), [docs/TESTNET_EVIDENCE.md](docs/TESTNET_EVIDENCE.md), [docs/SOURCES.md](docs/SOURCES.md).
