# Hedgora: judge sheet

**What it does.** Loan protection on Arc. A USDC or EURC reserve repays part of a loan when its health factor reaches a trigger you set. Limits are enforced on chain: per-run cap, daily cap, allocation, cooldown, expiry and oracle age. Anyone may execute a policy and earn an optional capped tip, so protection does not depend on one keeper.

**Why Arc.** USDC is the gas token, so fees are in dollars. USDC and EURC are native. Blocks take about 0.5 s (measured: 400 blocks in 202 s). Circle CCTP V2 brings USDC in from other chains. Circle's testnet cirBTC is the collateral on the main test markets.

**Status.** Arc Testnet only. Unaudited. Not deployed on Arc Mainnet.

## Contracts (v2, Arc Testnet, source-verified, 14 contracts)

| Contract | Address |
|---|---|
| ProtectionManager | `0x856577feD956Add245664498053CAE2E607CAB7D` |
| ReserveVault | `0x4b3260A73561f4c3DeC8aCF415E87fC3c49b999C` |
| RepayExecutor | `0x18E337AeA088dc39984596b8fAE5F0AD1c1242B8` |

## Proof on chain

1. **Automatic repayment by the keeper (v1 contracts).** https://explorer.testnet.arc.io/tx/0xa35c6abed7994f1c768df8c046fc9ce0ba8a046a4dee1ce1b955ef5a4d8181a1. Debt 21 → 20 USDC, HF 1.52 → 1.60. v1 is deprecated. A keeper-run repayment on v2 is not recorded yet.
2. **Permissionless execution with a tip (v2).** https://explorer.testnet.arc.io/tx/0x56d817e41d4f21f20bb8d87e111608ee3d2705fda3d50a337e5a4c6acb12a364. Executed by a wallet with no role: 0.77117 USDC repaid, 0.003855 USDC tip, HF 2.10 → 2.60.
3. **CCTP top-up into the reserve.** Burn on Base Sepolia: https://sepolia.basescan.org/tx/0x636c674ca54575db281b7ed9641d62888405a73d6828eb583bfb2882858f4547. Mint on Arc: https://explorer.testnet.arc.io/tx/0xd4c9cee867d0cc763a3100fb4ef5aef5caad8b002bf5ff87d31c6e53c44dbde9. Deposit into the reserve: `0x48d5bc303027fc13ff80e2963e0e1536568ed456042263ac542366a7790c9ac7`.

## Latency

- Block time: 0.505 s average (measured on Arc Testnet).
- Execution latency p50 / p95: **not measured yet.** The price-drop benchmark (`bench/`) has not been run on Arc Testnet.

## Tests (run 2026-12-06)

| Suite | Result |
|---|---|
| Foundry, unit, fuzz at 1000 runs, invariants | 109 passed, 3 skipped (fork tests, gated) |
| Foundry fork tests (`FORK_TESTS=true`, network needed) | 6 passed (Stork on Arc Testnet; Morpho Blue and Aave V4 on Ethereum) |
| Keeper e2e on anvil | 21 checks passed |
| Bench summary generator (fixture) | 5 checks passed |
| Web unit tests | 10 passed |
| Web typecheck and production build | passed |

## Known limits

- Unaudited. Testnet only.
- Lending market and price feeds on testnet are Hedgora mocks; Arc Testnet has no fresh BTC feed. The feeds are owned by the keeper wallet.
- Morpho Blue and Aave V4 adapters are built and tested but not deployed. Morpho Blue is on Arc Mainnet only; Aave V4 is not on Arc. The Stork adapter is built but not deployed (needs an API key).
- The testnet keeper still runs the previous 15 s polling build, with no alert webhook. The block-subscription build is in the repo.
- A tip can be smaller than the gas for a small repayment.
- The admin is an interim deployer wallet until the admin handover is run.

Details: [README.md](README.md) (what is proven where), [docs/TESTNET_EVIDENCE.md](docs/TESTNET_EVIDENCE.md), [docs/SOURCES.md](docs/SOURCES.md).
