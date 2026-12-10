# Price drop benchmark summary

Generated from `bench/results/2026-12-10-v4/attempt-1/runs.csv` by `bench/summary.mjs`. No metrics are hand-entered.

- Recorded runs: 12
- Successes: 10
- Overall success rate: 83.3%
- Latency: block timestamp difference (1-second timestamp granularity); block distance is execution block minus trigger block.

| Mode | Runs | Success | Success rate | p50 latency | p95 latency | Max latency | p50 blocks | p95 blocks | Max blocks |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| automatic | 12 | 10 | 83.3% | 2000 ms | 3000 ms | 3000 ms | 4 | 5 | 5 |

## Gas and tip (successful runs)

| Run | Mode | Token | Repaid | Tip | gasUsed | Gas cost (USDC) | Tip / gas | Tip / repay | Execution tx |
|---|---|---|---:|---:|---:|---:|---:|---:|---|
| 2026-12-10-automatic-01 | automatic | USDC | 4.99 | 0.01 | 324836 | 0.0081209 | 1.2313 | 0.200 % | 0xae62231346770f5bdf9de9ae26fbf4e816b389e724230a087795b9fd320894c2 |
| 2026-12-10-automatic-02 | automatic | EURC | 4.99 | 0.01 | 317269 | 0.007931725 | 1.2607 | 0.200 % | 0xdc586476c10fc76c0e54b834348455eba336a2eb2210bbd734a78e20a7033c3c |
| 2026-12-10-automatic-03 | automatic | USDC | 4.816926 | 0.01 | 289624 | 0.0072406 | 1.3811 | 0.208 % | 0xc1eb0acdd4e3cbed5a66064f99df7336a9afa53e9f42fac12866f1f6d46594a5 |
| 2026-12-10-automatic-04 | automatic | EURC | 4.816915 | 0.01 | 289100 | 0.0072275 | 1.3836 | 0.208 % | 0xf3a4dd7b028de90a3caab5895f348d2b7f35bc086d351fcef62001bb5558073c |
| 2026-12-10-automatic-05 | automatic | USDC | 3.763224 | 0.01 | 289624 | 0.0072406 | 1.3811 | 0.266 % | 0x3a117f77392bd1dc8f27aeadd99cd0ab9baf8407bae09551862979ba03423df1 |
| 2026-12-10-automatic-06 | automatic | EURC | 3.763215 | 0.01 | 289100 | 0.0072275 | 1.3836 | 0.266 % | 0x80648ba87ffa78f6489086f3b1ccf8087a68b5baa6d03e8436ed0968adb3d4e4 |
| 2026-12-10-automatic-07 | automatic | USDC | 2.940018 | 0.01 | 289624 | 0.0072406 | 1.3811 | 0.340 % | 0xc260e357974629afd3e5351de0b46c0b33395c8616cffd6054a2de9f999f6557 |
| 2026-12-10-automatic-08 | automatic | EURC | 2.940012 | 0.01 | 289100 | 0.0072275 | 1.3836 | 0.340 % | 0x58b22cdff05b84b3c3a9d8b276e7564deea3fcfc13e35981098b83627f33bfed |
| 2026-12-10-automatic-09 | automatic | USDC | 2.29689 | 0.01 | 289611 | 0.007240275 | 1.3811 | 0.435 % | 0xa08e43c3c5b50973f2c0c7c3eee61e5bf2c159955a6cd3b716a865f0cbde0eca |
| 2026-12-10-automatic-10 | automatic | EURC | 2.296885 | 0.01 | 289089 | 0.007227225 | 1.3836 | 0.435 % | 0x22f1ed2ab1dd7e3f178a70f6a62ed8bdd4218df6324dc21462b19faf82422008 |

- Tip / gas: min 1.2313, p50 1.3811 (gas in native USDC; for EURC policies the tip is EURC, so the ratio is approximate).
- Every repayment was 2.00 or more, so every tip stayed within 0.5 % of its repayment.

## Failures

- Price drop did not make policy 4 executable: RepayTooSmall: 1
- Price drop did not make policy 5 executable: RepayTooSmall: 1

## Integrity notes

- Trigger/execution evidence is read from finalized Arc blocks and `ProtectionExecuted` receipts.
- A missing receipt is recorded as a failure with no execution block; it is never counted as a success.
- Do not compare runs across networks or different contract versions without labeling them.
