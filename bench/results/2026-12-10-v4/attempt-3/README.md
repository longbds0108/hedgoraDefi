# Attempt 3 (v4, both phases): 17 of 17, superseded because the base price was not the live price

All 17 runs executed (12 keeper runs on policies #6 USDC and #7 EURC, 5 permissionless runs with the keeper wallet
holding no gas); every receipt was re-read (`verify-runs.json`, 34 transactions, all OK). Figures in `summary.md`:
keeper p50 2 s / p95 3 s, permissionless p50 1 s / p95 2 s.

It is kept as history and not used as the v4 result because of the price it ran at. `prepare-bench.mjs` took the
feed's current price as the base, and the earlier attempt had left the feed at its last drop price (the driver did not
post the base price back at the end). The base was therefore far from the live BTC price: drop prices from 7,327.45
down to 2,504.49 (cirBTC/USD) in the keeper phase and 1,651.52 down to 1,051.88 in the permissionless phase, against
about 48,600 live. Latency, tips and gas do not depend on the price level, but the benchmark is meant to move the live
price, as the B1 proof does.

Fixed before the run that replaced it (`../summary.md`): `prepare-bench.mjs` reads the live Coinbase price
(the feed refresher's source) and withdraws surplus collateral; `price-drop.mjs` posts each feed's base price back when
it ends.

Transfers in this attempt, both agreed for the permissionless phase (`keeper-gas.json`):
- drain, keeper → bench wallet, 76.385474937344309338 USDC:
  `0xbf928f14a1d2471ee127ca3721c890885770933ad03baa7d3954a9764bc695ca` (block 76547760); keeper balance 0 at block 76547761;
- restore, bench wallet → keeper, the same amount: `0x52a7ec2e5466cc02d1391219654597b41f107c78c0fbf18d5c81d0404526a95e`
  (block 76548002). The first "after" read came from block 76548001 and still showed 0; re-read at block 76548037:
  76.385474937344309338 USDC.

Policies #6 and #7 were revoked after this attempt (`0x5633d03498c6bd34f6067a8fa7af558d46e419ca8b47a31d1a9c3565111e6ffa`,
block 76548367, 6.399931 USDC back to the owner's reserve; `0x71b4dadbdd609e76c8bdd381e44a4e5f9e3ab5f7bf7b62db1a41f18af93d0655`,
block 76548370, 15.000000 EURC), so the replacement started on new policies (#8, #9) with a fresh daily limit.
