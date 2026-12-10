# First attempts, 2026-12-10 (not the reported results)

- `runs.csv`, `summary.md`: first keeper-mode attempt, 7 of 12. The 5 failures were the driver's own price updates
  (4 refused by the public RPC, 1 out of gas at the estimate); no run waited in vain for the keeper.
- `permissionless-runs.csv`, `permissionless-summary.md`: first permissionless attempt. All 5 runs were executed by the
  no-role bench wallet, but the hosted keeper was redeployed by a push at about 02:53 UTC and, in runs 3, 4 and 5, also sent
  `executeProtection` one block later (reverted `NotExecutable(AboveTrigger)`; transactions in `docs/TESTNET_EVIDENCE.md`).
  Runs 1 and 2 had no keeper transaction and are kept as reference only. The summary generator reads only the CSV, so its
  5/5 does not show this; the driver now checks the keeper's nonce around every permissionless run.

The reported results are in `../summary.md`.
