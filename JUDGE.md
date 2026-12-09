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

## Proof on chain

1. **Automatic repayment by the keeper on v3: Not run yet.** The feed owner drops the mock price, then the keeper executes; this run, with a protected and an unprotected position in USDC and EURC, is the next step.
2. **Permissionless execution with a tip (v2, history).** https://explorer.testnet.arc.io/tx/0x56d817e41d4f21f20bb8d87e111608ee3d2705fda3d50a337e5a4c6acb12a364. Executed by a wallet with no role: 0.77117 USDC repaid, 0.003855 USDC tip, HF 2.10 → 2.60.
3. **CCTP top-up into the reserve.** Burn on Base Sepolia: https://sepolia.basescan.org/tx/0x636c674ca54575db281b7ed9641d62888405a73d6828eb583bfb2882858f4547. Mint on Arc: https://explorer.testnet.arc.io/tx/0xd4c9cee867d0cc763a3100fb4ef5aef5caad8b002bf5ff87d31c6e53c44dbde9. Deposit into the reserve: `0x48d5bc303027fc13ff80e2963e0e1536568ed456042263ac542366a7790c9ac7`.

**History (superseded, v1 contracts, deprecated).** Automatic repayment by the keeper: https://explorer.testnet.arc.io/tx/0xa35c6abed7994f1c768df8c046fc9ce0ba8a046a4dee1ce1b955ef5a4d8181a1 (block 75751175). Debt 21 → 20 USDC, HF 1.52 → 1.60. v1 was replaced because its admin key was exposed.

## Gas and tip economics (measured from receipts)

- `executeProtection` on v2, tx `0x56d817e41d4f21f20bb8d87e111608ee3d2705fda3d50a337e5a4c6acb12a364`: gasUsed 290,752 × 25 gwei = 0.0072688 USDC.
- v1 keeper execution, tx `0xa35c6abed7994f1c768df8c046fc9ce0ba8a046a4dee1ce1b955ef5a4d8181a1`: gasUsed 269,785 × 25 gwei = 0.006744625 USDC.
- The v2 permissionless run above paid a 0.003855 USDC tip, which is below its gas cost. The policy form now defaults the tip cap to 0.01 USDC (at least the measured cost) and warns when a cap is set below the measured cost.
- From contract v3 (deployed on testnet 2026-12-09), a policy that offers a tip pays at least `MIN_TIP` = 0.01 (1.38 × the measured gas): `tip = min(max(amount × tipBps / 10,000, 0.01), tipMax, amount)`, and `tipMax ≥ 0.01` is required when `tipBps > 0`. From 2 units of repayment up, the tip stays within 0.5 % of the repayment. `amount + tip ≤ budget` still holds, and no tip leaves the vault unless the repayment is verified (fuzzed in `contracts/test/TipEconomics.t.sol`). The form defaults are 0.1 %, floor 0.01, cap 1.00 (`apps/web/lib/tip.ts`). There is no per-policy floor: a second field would change the policy struct for little gain, since the contract floor already covers the measured gas and the percentage scales with larger repayments. A v3 receipt comparing tip with gas is not recorded yet; it comes with the v3 proof run.

## Latency

- Block time: 0.505 s average (measured on Arc Testnet).
- Execution latency p50 / p95: **Not run.** The price-drop benchmark (`bench/`) has not been run on Arc Testnet, so there is no number.
- The keeper runs at most one round every 2 s (`ROUND_MIN_INTERVAL_MS`), because Arc's public RPC refused bursts of reads at about one round per block. Execution latency is bounded by that interval.

## Tests (run 2026-12-09, contract v3; counts printed by `contracts/script/test-summary.sh all`)

| Suite | Result |
|---|---|
| Foundry, unit, fuzz, invariants (1000 fuzz runs) | 216 passed, 0 failed, 4 skipped (fork tests, gated); 220 in total (`contracts/script/test-summary.sh all`, 2026-12-09) |
| Foundry fork tests (`FORK_TESTS=true`, network needed; last run at the expected-version change) | 12 passed (Stork on Arc Testnet; Morpho Blue on Arc Mainnet and Ethereum; Aave V4 on Ethereum) |
| Coverage (lines / branches) | ProtectionManager 100 % / 98.63 %, RepayExecutor and ReserveVault 100 % / 100 % ([docs/STATIC_ANALYSIS.md](docs/STATIC_ANALYSIS.md)) |
| Slither 0.11.6 | no Medium or High finding left; every one triaged in [docs/STATIC_ANALYSIS.md](docs/STATIC_ANALYSIS.md) |
| Keeper tests | 10 unit tests and 25 e2e checks on anvil passed |
| Bench summary generator (fixture) | passed |
| Web unit tests (`npm test`) | 57 passed |
| Web typecheck and production build | passed |

## Known limits

- Unaudited. Arc Mainnet is for integration testing, has a single-key owner, and must not be used with real funds.
- Lending market and price feeds on testnet are Hedgora mocks; Arc Testnet has no fresh BTC feed. On v3 the feeds are owned by a separate feed-owner wallet, not the keeper.
- The Morpho Blue adapter is deployed on Arc Mainnet only (v1, integration testing). The Aave V4 adapter is not deployed on any Arc network. The Stork adapter is built, not deployed (no API key).
- Refund bug: `executeProtectionWithPrice` did not refund unused `msg.value`, and the Stork adapter kept the ETH of skipped updates. Fixed in v3 (deployed on testnet, `contracts/test/PriceRefund.t.sol`). The testnet v2 and mainnet v1 code still has the old behaviour; the Stork path that triggers it is not deployed.
- Tip on tiny repayments: under 2.00 the 0.01 minimum tip is more than 0.5 % of a repayment, and at 0.01 or less it equals the repayment. On v3 this is blocked in the UI only (the form refuses "Max per repayment" under 2.00, and the app warns when a policy's funds fall under 2.00); the next contract version adds the check to `_validate`. See [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md) T17 and [docs/NEXT_CONTRACT_VERSION.md](docs/NEXT_CONTRACT_VERSION.md).
- Admin pause: each pause lasts at most 7 days; the admin can pause again. A pause only blocks new exposure; protection, revokes and withdrawals keep working. A gap between pauses is left to the next version.
- `expectedVersion` does not cover `decreaseAllocation`: an owner can empty the allocation after an executor's quote, and the executor loses its gas (no funds at risk). Pinned by `test_DecreaseAllocation_DoesNotBumpVersion_KnownLimit`; THREAT_MODEL T18.
- The testnet keeper has no alert webhook configured yet.
- On v2 a tip could be smaller than the gas (observed above: 0.003855 USDC against 0.0072688 USDC). v3 has a 0.01 floor; its receipt is not recorded yet.

Details: [README.md](README.md) (what is proven where), [docs/TESTNET_EVIDENCE.md](docs/TESTNET_EVIDENCE.md), [docs/SOURCES.md](docs/SOURCES.md).
