# Second permissionless attempt, 2026-12-10 (stopped, not the reported result)

After the owner removed the Railway keeper deployment, runs 1 and 2 were executed by the no-role bench wallet
(`permissionless-runs.csv`, receipts in `verify-permissionless-runs.json`). In run 3 the price update
`0x334b4c5fa4413e71026d4e67f5d709259b980c661c5acdc6cd0020d80172abb6` (block 76528030, 03:01:22 UTC) was followed by an
execution from the Hedgora keeper wallet `0xeB547BF08F04bcF8911dCCD0989175513a9E0089`,
`0xd6ec320e18ecf1d504f9917fe21ebedcc685c3cb5893c3a734e48edfa7ae2c2f` (block 76528033, policy #5, status 1), before the bench
wallet. A keeper instance was still running somewhere. The driver then hung: the bench executor kept watching blocks and
ignored SIGTERM. It was stopped by hand after about 24 minutes; run 3 has no CSV row. Both faults are fixed in the driver.

A keeper that simulates before sending and loses the race sends nothing, so "no keeper transaction" in runs 1 and 2 does
not prove that no keeper was running.
