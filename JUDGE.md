# Hedgora: judge sheet

**What it does.** Loan protection on Arc. A USDC or EURC reserve repays part of a loan when its health factor reaches a trigger you set. Limits are enforced on chain: per-run cap, daily cap, allocation, cooldown, expiry and oracle age. Anyone may execute a policy and earn an optional capped tip, so protection does not depend on one keeper.

**Why Arc.** USDC is the gas token, so fees are in dollars. USDC and EURC are native. Blocks take about 0.5 s (measured: 400 blocks in 202 s). Circle CCTP V2 brings USDC in from other chains. Circle's testnet cirBTC is the collateral on the main test markets.

**Status.** Arc Testnet = live, unaudited. Arc Mainnet = contracts deployed for integration testing, paused, unaudited, single-key owner, do not use with real funds.

## Contracts (v2, Arc Testnet, source-verified, 14 contracts)

| Contract | Address |
|---|---|
| ProtectionManager | `0x856577feD956Add245664498053CAE2E607CAB7D` |
| ReserveVault | `0x4b3260A73561f4c3DeC8aCF415E87fC3c49b999C` |
| RepayExecutor | `0x18E337AeA088dc39984596b8fAE5F0AD1c1242B8` |

Owner: `0x6908c98155284A07b44a53e796592e602F7b446B`. Testnet: the deployer 0x6908…446B remains owner by decision; a mainnet deployment would use a new multisig.

## Proof on chain

1. **Automatic repayment by the keeper on v2: Not run.** It needs the mock feed owner key to drop the price, which is the trigger. The Railway keeper runs the v2 block-subscription build and is allowlisted, so it will execute the policy once the price moves. Record the transaction here after the run.
2. **Permissionless execution with a tip (v2).** https://explorer.testnet.arc.io/tx/0x56d817e41d4f21f20bb8d87e111608ee3d2705fda3d50a337e5a4c6acb12a364. Executed by a wallet with no role: 0.77117 USDC repaid, 0.003855 USDC tip, HF 2.10 → 2.60.
3. **CCTP top-up into the reserve.** Burn on Base Sepolia: https://sepolia.basescan.org/tx/0x636c674ca54575db281b7ed9641d62888405a73d6828eb583bfb2882858f4547. Mint on Arc: https://explorer.testnet.arc.io/tx/0xd4c9cee867d0cc763a3100fb4ef5aef5caad8b002bf5ff87d31c6e53c44dbde9. Deposit into the reserve: `0x48d5bc303027fc13ff80e2963e0e1536568ed456042263ac542366a7790c9ac7`.

**History (superseded, v1 contracts, deprecated).** Automatic repayment by the keeper: https://explorer.testnet.arc.io/tx/0xa35c6abed7994f1c768df8c046fc9ce0ba8a046a4dee1ce1b955ef5a4d8181a1 (block 75751175). Debt 21 → 20 USDC, HF 1.52 → 1.60. v1 was replaced because its admin key was exposed.

## Gas and tip economics (measured from receipts)

- `executeProtection` on v2, tx `0x56d817e41d4f21f20bb8d87e111608ee3d2705fda3d50a337e5a4c6acb12a364`: gasUsed 290,752 × 25 gwei = 0.0072688 USDC.
- v1 keeper execution, tx `0xa35c6abed7994f1c768df8c046fc9ce0ba8a046a4dee1ce1b955ef5a4d8181a1`: gasUsed 269,785 × 25 gwei = 0.006744625 USDC.
- The v2 permissionless run above paid a 0.003855 USDC tip, which is below its gas cost. The policy form now defaults the tip cap to 0.01 USDC (at least the measured cost) and warns when a cap is set below the measured cost.
- From contract v3 (source in this repo, not yet deployed), a policy that offers a tip pays at least `MIN_TIP` = 0.01 (1.38 × the measured gas): `tip = min(max(amount × tipBps / 10,000, 0.01), tipMax, amount)`, and `tipMax ≥ 0.01` is required when `tipBps > 0`. From 2 units of repayment up, the tip stays within 0.5 % of the repayment. `amount + tip ≤ budget` still holds, and no tip leaves the vault unless the repayment is verified (fuzzed in `contracts/test/TipEconomics.t.sol`). The form defaults are 0.1 %, floor 0.01, cap 1.00 (`apps/web/lib/tip.ts`). There is no per-policy floor: a second field would change the policy struct for little gain, since the contract floor already covers the measured gas and the percentage scales with larger repayments. A v3 receipt comparing tip with gas will be added after the v3 deployment.

## Latency

- Block time: 0.505 s average (measured on Arc Testnet).
- Execution latency p50 / p95: **Not run.** The price-drop benchmark (`bench/`) has not been run on Arc Testnet, so there is no number.
- The keeper runs at most one round every 2 s (`ROUND_MIN_INTERVAL_MS`), because Arc's public RPC refused bursts of reads at about one round per block. Execution latency is bounded by that interval.

## Tests (run 2026-12-06)

| Suite | Result |
|---|---|
| Foundry, unit, fuzz at 1000 runs, invariants | 109 passed, 0 failed, 3 skipped (fork tests, gated) |
| Foundry fork tests (`FORK_TESTS=true`, network needed) | 6 passed (Stork on Arc Testnet; Morpho Blue and Aave V4 on Ethereum) |
| Keeper e2e on anvil | 23 checks passed |
| Bench summary generator (fixture) | 5 checks passed |
| Web unit tests (`npm test`) | 15 passed |
| Web typecheck and production build | passed |

## Known limits

- Unaudited. Arc Mainnet is for integration testing, has a single-key owner, and must not be used with real funds.
- Lending market and price feeds on testnet are Hedgora mocks; Arc Testnet has no fresh BTC feed. The feeds are owned by the keeper wallet.
- The Morpho Blue adapter is deployed on Arc Mainnet only (v1, integration testing). The Aave V4 adapter is not deployed on any Arc network. The Stork adapter is built, not deployed (no API key).
- Refund bug: `executeProtectionWithPrice` did not refund unused `msg.value`, and the Stork adapter kept the ETH of skipped updates. The fix is in source with tests, but the deployed testnet v2 and mainnet v1 code still has the old behaviour.
- The testnet keeper has no alert webhook configured yet.
- A tip can be smaller than the gas (observed above: 0.003855 USDC against 0.0072688 USDC).

Details: [README.md](README.md) (what is proven where), [docs/TESTNET_EVIDENCE.md](docs/TESTNET_EVIDENCE.md), [docs/SOURCES.md](docs/SOURCES.md).
