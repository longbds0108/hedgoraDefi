# Arc Testnet price-drop benchmark

This is an on-chain benchmark, not a simulation. It requires prepared Arc Testnet policies funded with test USDC/EURC reserve and owner-controlled Hedgora mock price feeds. It sends a real feed update for each run; the executor can spend that policy's allocated test reserve. Contracts are unaudited.

## Prepare cases

Create `bench/cases.json` locally. Each entry refers to one active policy and its market feed, using integer feed units:

```json
[
  {
    "policyId": "7",
    "feed": "0x<deployed mock feed address>",
    "basePrice": "8000000000000",
    "dropPrice": "7000000000000",
    "expectedSymbol": "USDC",
    "capBinding": true
  }
]
```

These values show the field format only; they are not a runnable policy or feed. Prepare 30 distinct active policies for the automatic phase and 10 for the fallback phase. Include both USDC and EURC in each phase. Automatic cases must include cap-binding cases for both debt tokens. Set the base price above the policy trigger and the drop price low enough to make it executable; give each policy sufficient reserve, a future expiry and limits that allow repayment. The policy's feed owner must match `BENCH_FEED_OWNER_PRIVATE_KEY`.

The current Testnet manifest has owner-controlled cirBTC/USD and cirBTC/EUR mock feeds. Use the exact feed used by the policy's market; do not assume EURC always uses the EUR feed because cirBTC/EURC and cirBTC/USDC markets can use different quote units.

## Automatic keeper phase

Set variables in the shell or an untracked local `.env`:

```sh
KEEPER_PRIVATE_KEY=0x...                 # funded testnet keeper key
BENCH_FEED_OWNER_PRIVATE_KEY=0x...       # verified owner of the mock feeds (v3: the feed-owner wallet)
ARC_RPC_URL=https://rpc.testnet.arc.io
ARC_WS_URL=wss://rpc.testnet.arc.io
PROTECTION_MANAGER=0xd21bc27Fce74BEc374F9454e4e79af1D522b2642
BENCH_CASES_FILE=../bench/cases.json
BENCH_MODE=auto
```

From `keeper/`, run `npm run bench`. The driver starts a keeper unless `BENCH_START_KEEPER=no`; it clears `REFRESH_MOCK_FEEDS` so the test drop is not immediately overwritten. Cases are scheduled at `BENCH_SCHEDULE_MS` intervals (default 3 seconds). Each run records the feed update and matching `ProtectionExecuted` receipt, with a 45 second default timeout.

## Permissionless fallback phase

Stop every hosted and local keeper instance first. Use a funded testnet address with no manager role for `BENCH_EXECUTOR_PRIVATE_KEY`, then run:

```sh
BENCH_MODE=permissionless \
BENCH_KEEPER_STOPPED_CONFIRMED=yes \
BENCH_EXECUTOR_PRIVATE_KEY=0x... \
npm run bench
```

The driver starts `bench/independent-executor.mjs` for each policy. Each receipt must show that executor as caller and include the policy tip. If any keeper is still active, these cases cannot establish fallback behavior.

## Results

Runs append to `bench/results/<Asia/Ho_Chi_Minh date>/runs.csv`. The CSV records trigger block/time, execution block/time, feed and execution transaction hashes, executor, amount, HF before/after, tip, latency, block distance, observed cap binding, and failure reason. Arc block timestamps have one-second granularity; block distance is reported separately.

After each phase, the driver invokes `bench/summary.mjs` to regenerate `summary.md` from `runs.csv`. Do not hand-edit summary figures. A missing receipt is a failed case, never a latency success. Never include private keys in the case file or result CSV.

## Run prerequisites

`npm run bench` and `npm run bench:test` (from `keeper/`) install `bench/` dependencies first (`npm ci` in `bench/`, `viem` pinned to the keeper's version).

No 40-run benchmark report is claimed until a configured live run completes. If feed-owner, keeper, independent-executor keys, or prepared policies are unavailable, the driver stops with a configuration error and does not produce success data. The fallback executor is independent of keeper code; it calls `quote()`, simulates, and invokes the permissionless contract method.
