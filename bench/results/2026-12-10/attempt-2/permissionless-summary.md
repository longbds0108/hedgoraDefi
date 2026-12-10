# Price drop benchmark summary

Generated from `/Users/lelong/Downloads/Hedgoladefi/bench/results/2026-12-10/attempt-2/permissionless-runs.csv` by `bench/summary.mjs`. No metrics are hand-entered.

- Recorded runs: 2
- Successes: 2
- Overall success rate: 100.0%
- Latency: block timestamp difference (1-second timestamp granularity); block distance is execution block minus trigger block.

| Mode | Runs | Success | Success rate | p50 latency | p95 latency | Max latency | p50 blocks | p95 blocks | Max blocks |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| permissionless | 2 | 2 | 100.0% | 2000 ms | 2000 ms | 2000 ms | 3 | 3 | 3 |

## Gas and tip (successful runs)

| Run | Mode | Token | Repaid | Tip | gasUsed | Gas cost (USDC) | Tip / gas | Tip / repay | Execution tx |
|---|---|---|---:|---:|---:|---:|---:|---:|---|
| 2026-12-10-permissionless-01 | permissionless | USDC | 4.375001 | 0.01 | 285372 | 0.0071343 | 1.4016 | 0.229 % | 0x166838665cb816a518aa2a29f56cea282506c4bfb1dca15e1d57cba07a2af9e7 |
| 2026-12-10-permissionless-02 | permissionless | EURC | 4.375078 | 0.01 | 285734 | 0.00714335 | 1.3999 | 0.229 % | 0xe89503cc674ac241540653cf70883bb5484a7c9ded044ec2a871f2bd91b60241 |

- Tip / gas: min 1.3999, p50 1.3999 (gas in native USDC; for EURC policies the tip is EURC, so the ratio is approximate).
- Every repayment was 2.00 or more, so every tip stayed within 0.5 % of its repayment.

## Failures

- None recorded.

## Integrity notes

- Trigger/execution evidence is read from finalized Arc blocks and `ProtectionExecuted` receipts.
- A missing receipt is recorded as a failure with no execution block; it is never counted as a success.
- Do not compare runs across networks or different contract versions without labeling them.
