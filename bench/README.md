# Arc Testnet price-drop benchmark

This is an on-chain benchmark, not a simulation. It requires prepared Arc Testnet policies funded with test USDC/EURC reserve and owner-controlled Hedgora mock price feeds. It sends a real feed update for each run; the executor can spend that policy's allocated test reserve. Contracts are unaudited.

## Contract v3 flow (2026-12)

All scripts read keys from `keeper/.env` and `contracts/.env` (git-ignored) and never print them. They run on Arc Testnet only and refuse any other chain.

| Step | Command (from the repo root unless noted) | What it does |
|---|---|---|
| Preflight (read-only) | `node bench/preflight.mjs` | eth_call checks: keeper allowlisted, adapters on, feed owner, market rates and liquidity, wallet balances |
| Proof setup | `node bench/proof-v3.mjs setup` | fresh base prices; liquidity from the deployer; two identical cirBTC loans at HF 1.60 per debt token (protected and unprotected wallets) |
| Proof | `node bench/proof-v3.mjs run USDC`, then `run EURC`, then `verify` | preview, create with a permit (one transaction), price step to HF ~1.15, wait for the keeper, price step so the unprotected loan is below 1.00, simulate liquidating the protected loan (expected `NotLiquidatable`), liquidate the unprotected loan, restore the price; `verify` re-reads every receipt. Writes `results/<date>/proof-v3.json` and `proof-v3.md` |
| Bench cases | `node bench/prepare-bench.mjs auto` (or `permissionless`) | brings the two mcirBTC loans back to HF 1.60 at the base price, creates or tops up their policies (max per repayment 5.00, no cooldown), writes `bench/cases.json` (12 or 5 cases) |
| Keeper phase | from `keeper/`: `BENCH_MODE=auto BENCH_START_KEEPER=no npm run bench` | measures the hosted keeper on v3 (needs only the feed-owner key) |
| Permissionless phase | from `keeper/`: `BENCH_MODE=permissionless BENCH_KEEPER_STOPPED_CONFIRMED=yes npm run bench` | every keeper stopped first; the wallet in `BENCH_EXECUTOR_PRIVATE_KEY` (no role) executes; each receipt must show that wallet and a tip of at least `MIN_TIP` |

A case may give `"dropToHf": "1.25"` instead of a fixed `dropPrice`: after posting the base price, the driver reads the position from the policy's adapter and posts the price that brings it to that HF (HF is linear in the collateral price). `BENCH_RUNS` sets the number of cases (default 12 in the keeper phase, 5 in the permissionless phase). For rehearsals on a local fork, `BENCH_OUT_DIR` and `PROOF_OUT_DIR` keep the output out of `bench/results`. A fork cannot emulate Arc's native USDC, so only the EURC side can be rehearsed there.

## Before a benchmark: revoke or pause the proof policies

The mock markets share their price feeds with the cirBTC markets (USD feed: `mock-usdc` and `cirbtc-usdc`; EUR feed:
`mock-eurc` and `cirbtc-eurc`). Every benchmark drop also moves the price of the proof loans, and each run drops further
than the last. Revoke or pause every proof policy (`bench/proof-v3.mjs`) before `prepare-bench.mjs` and `price-drop.mjs`,
or the keeper protects those loans too. On 2026-12-10 this happened: policies #3 and #4 were executed 6 more times until their funds ran
out (`docs/TESTNET_EVIDENCE.md`), and they were revoked before the permissionless phase.

## Case file format

```json
[
  {
    "policyId": "7",
    "feed": "0x<deployed mock feed address>",
    "basePrice": "8000000000000",
    "dropToHf": "1.25",
    "expectedSymbol": "USDC",
    "capBinding": true
  }
]
```

These values show the field format only. `prepare-bench.mjs` writes the real file. The policy's feed must be owned by the wallet in `BENCH_FEED_OWNER_PRIVATE_KEY` or `FEED_OWNER_PRIVATE_KEY`. Keeper-phase cases must include cap-binding cases for both debt tokens.

## Keeper phase details

The driver starts a local keeper unless `BENCH_START_KEEPER=no` (a local keeper needs `KEEPER_PRIVATE_KEY`). It clears `REFRESH_MOCK_FEEDS` for that keeper, so the test drop is not overwritten. Each run records the feed update and the matching `ProtectionExecuted` receipt, with a 60 second default timeout (`BENCH_EXECUTION_TIMEOUT_MS`), plus the execution's gasUsed, gas cost and tip / gas ratio. The first run that times out stops the whole benchmark (`BENCH_STOP_ON_TIMEOUT=no` to continue instead).

## Permissionless phase details

Stop every hosted and local keeper instance first. The driver reads the keeper wallet's nonce (`BENCH_KEEPER_ADDRESS`, default `0xeB547BF08F04bcF8911dCCD0989175513a9E0089`) before and 3 s after each run; if the keeper sent anything, the run is a failure (`keeper-was-running`) and the benchmark stops. The driver starts `bench/independent-executor.mjs` for each policy. A run whose receipt shows another executor, or a tip below `MIN_TIP`, is a failure. If any keeper is still active, these cases cannot establish fallback behavior.

## Results

Runs append to `bench/results/<Asia/Ho_Chi_Minh date>/runs.csv`. The CSV records trigger block/time, execution block/time, feed and execution transaction hashes, executor, amount, HF before/after, tip, latency, block distance, observed cap binding, and failure reason. Arc block timestamps have one-second granularity; block distance is reported separately.

After each phase, the driver invokes `bench/summary.mjs` to regenerate `summary.md` from `runs.csv`. Do not hand-edit summary figures. A missing receipt is a failed case, never a latency success. Never include private keys in the case file or result CSV.

## Run prerequisites

`npm run bench` and `npm run bench:test` (from `keeper/`) install `bench/` dependencies first (`npm ci` in `bench/`, `viem` pinned to the keeper's version).

No benchmark figure is claimed until a configured live run completes. If feed-owner, keeper, independent-executor keys, or prepared policies are unavailable, the driver stops with a configuration error and does not produce success data. The fallback executor is independent of keeper code; it calls `quote()`, simulates, and invokes the permissionless contract method.
