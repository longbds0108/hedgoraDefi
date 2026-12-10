# Price drop benchmark summary

Generated from `bench/results/2026-12-10-v4/attempt-2/runs.csv` by `bench/summary.mjs`. No metrics are hand-entered.

- Recorded runs: 1
- Successes: 0
- Overall success rate: 0.0%
- Latency: block timestamp difference (1-second timestamp granularity); block distance is execution block minus trigger block.

| Mode | Runs | Success | Success rate | p50 latency | p95 latency | Max latency | p50 blocks | p95 blocks | Max blocks |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| permissionless | 1 | 0 | 0.0% | n/a | n/a | n/a | n/a | n/a | n/a |

## Gas and tip (successful runs)

- No receipt gas recorded in these rows.

## Failures

- keeper-was-running (keeper nonce 483 -> 484): 1; tx 0xfd343b46378987aafbf5d04fcaf7022543de9a0f13bcc42e0067ffc8011eb3c6

## Integrity notes

- Trigger/execution evidence is read from finalized Arc blocks and `ProtectionExecuted` receipts.
- A missing receipt is recorded as a failure with no execution block; it is never counted as a success.
- Do not compare runs across networks or different contract versions without labeling them.
