# Price drop benchmark summary

Generated from `/Users/lelong/Downloads/Hedgoladefi/bench/results/2026-12-10/attempt-1/runs.csv` by `bench/summary.mjs`. No metrics are hand-entered.

- Recorded runs: 12
- Successes: 7
- Overall success rate: 58.3%
- Latency: block timestamp difference (1-second timestamp granularity); block distance is execution block minus trigger block.

| Mode | Runs | Success | Success rate | p50 latency | p95 latency | Max latency | p50 blocks | p95 blocks | Max blocks |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| automatic | 12 | 7 | 58.3% | 5000 ms | 11000 ms | 11000 ms | 9 | 21 | 21 |

## Gas and tip (successful runs)

| Run | Mode | Token | Repaid | Tip | gasUsed | Gas cost (USDC) | Tip / gas | Tip / repay | Execution tx |
|---|---|---|---:|---:|---:|---:|---:|---:|---|
| 2026-12-10-automatic-01 | automatic | USDC | 4.99 | 0.01 | 320584 | 0.0080146 | 1.2477 | 0.200 % | 0x24a02586eeacda88450b7d60e5e55e22ab61fe98a94d66251c3f37e563d830a9 |
| 2026-12-10-automatic-02 | automatic | EURC | 4.99 | 0.01 | 313904 | 0.0078476 | 1.2742 | 0.200 % | 0x59263412e7af2d79253bdb40baf740b26a4d232d64c9679320d059836095cdc4 |
| 2026-12-10-automatic-04 | automatic | EURC | 3.283516 | 0.01 | 285734 | 0.00714335 | 1.3999 | 0.305 % | 0x2af7402ec9683b37b6ac8189dfcc3e23a2696e21a4757555cdc2bf37cb4306dc |
| 2026-12-10-automatic-06 | automatic | EURC | 2.565247 | 0.01 | 285734 | 0.00714335 | 1.3999 | 0.390 % | 0xd28dc2eef8d2fd4dd11a7b68189497c0c9e8980d42e7363cca2637da4157cae7 |
| 2026-12-10-automatic-07 | automatic | USDC | 3.283441 | 0.01 | 285372 | 0.0071343 | 1.4016 | 0.305 % | 0xc2e3e1ba955b8e1bd7f854c78d3e93a57bc4b477b8ecb5b96688603b1d64a5e3 |
| 2026-12-10-automatic-10 | automatic | EURC | 2.0041 | 0.01 | 285734 | 0.00714335 | 1.3999 | 0.499 % | 0x103299468902377e1de3e9ffb78b85898c422cad266ec9056c77e627ba7f8893 |
| 2026-12-10-automatic-12 | automatic | EURC | 1.565704 | 0.01 | 285734 | 0.00714335 | 1.3999 | 0.639 % | 0xd10dbf4ce0ab86c3ed9f6a02ead7fc44237accdf0a256417c09367533711769e |

- Tip / gas: min 1.2477, p50 1.3999 (gas in native USDC; for EURC policies the tip is EURC, so the ratio is approximate).
- Repayments below 2.00: 1 of 7. There the tip is 0.639–0.639 % of the repayment, above 0.5 %: the contract's 0.01 minimum tip dominates small repayments.

## Failures

- The method "eth_sendRawTransaction" does not exist / is not available.: 4
- Price update reverted: 0x96c1bbb94f3d493bc5f168d592d897d471a29087f767b4c7282cf1b32d3e0ac2: 1

## Integrity notes

- Trigger/execution evidence is read from finalized Arc blocks and `ProtectionExecuted` receipts.
- A missing receipt is recorded as a failure with no execution block; it is never counted as a success.
- Do not compare runs across networks or different contract versions without labeling them.
