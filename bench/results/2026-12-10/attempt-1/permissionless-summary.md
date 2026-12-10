# Price drop benchmark summary

Generated from `/Users/lelong/Downloads/Hedgoladefi/bench/results/2026-12-10/attempt-1/permissionless-runs.csv` by `bench/summary.mjs`. No metrics are hand-entered.

- Recorded runs: 5
- Successes: 5
- Overall success rate: 100.0%
- Latency: block timestamp difference (1-second timestamp granularity); block distance is execution block minus trigger block.

| Mode | Runs | Success | Success rate | p50 latency | p95 latency | Max latency | p50 blocks | p95 blocks | Max blocks |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| permissionless | 5 | 5 | 100.0% | 2000 ms | 2000 ms | 2000 ms | 3 | 3 | 3 |

## Gas and tip (successful runs)

| Run | Mode | Token | Repaid | Tip | gasUsed | Gas cost (USDC) | Tip / gas | Tip / repay | Execution tx |
|---|---|---|---:|---:|---:|---:|---:|---:|---|
| 2026-12-10-permissionless-01 | permissionless | USDC | 4.375001 | 0.01 | 285372 | 0.0071343 | 1.4016 | 0.229 % | 0x18b4e3b95c8b47d744e185428b7fb8e3f557d55be75a3f165c36b0a661113848 |
| 2026-12-10-permissionless-02 | permissionless | EURC | 4.375078 | 0.01 | 285734 | 0.00714335 | 1.3999 | 0.229 % | 0xeb7ae7d1571339efbd40a2402367793730add179a03559300aef0f8113b3a474 |
| 2026-12-10-permissionless-03 | permissionless | USDC | 3.41797 | 0.01 | 285372 | 0.0071343 | 1.4016 | 0.293 % | 0x03bc61635e373853315bb18e826ddd3e5a7268e4a39478b51343decc9896295b |
| 2026-12-10-permissionless-04 | permissionless | EURC | 3.41803 | 0.01 | 285734 | 0.00714335 | 1.3999 | 0.293 % | 0x4e429ffdd90f28c5a3074affecf08fd58f68864ac6aeeca89bdd9bdff9fc8104 |
| 2026-12-10-permissionless-05 | permissionless | USDC | 2.67029 | 0.01 | 285372 | 0.0071343 | 1.4016 | 0.374 % | 0x5d634bf602b83b4f8ee467493540c60dc6c3e30f5d46500086637d47b74d96c8 |

- Tip / gas: min 1.3999, p50 1.4016 (gas in native USDC; for EURC policies the tip is EURC, so the ratio is approximate).
- Every repayment was 2.00 or more, so every tip stayed within 0.5 % of its repayment.

## Failures

- None recorded.

## Integrity notes

- Trigger/execution evidence is read from finalized Arc blocks and `ProtectionExecuted` receipts.
- A missing receipt is recorded as a failure with no execution block; it is never counted as a success.
- Do not compare runs across networks or different contract versions without labeling them.
