# Attempt 2 (v4 permissionless phase): stopped at run 1, the keeper still had gas

The permissionless phase must run with the Hedgora keeper unable to send. The plan was: drain the keeper wallet's gas
(`bench/keeper-gas.mjs drain`), run the 5 cases, give the gas back. The drain call failed (no transaction was sent;
the public RPC refused it, and `keeper-gas.mjs` did not retry yet), and the shell line that chained the steps checked
the exit code of a `tail` pipe instead of the drain, so the benchmark started anyway.

Run 1 (`runs.csv`): the price step at block 76547683 made policy #6 executable; the no-role bench wallet
`0xe56215b0b64bca8Bb0ee456314C0a8b32beC63d9` executed it at block 76547686
(`0xfd343b46378987aafbf5d04fcaf7022543de9a0f13bcc42e0067ffc8011eb3c6`, repaid 4.99, tip 0.01). In the same block the
hosted keeper's own `executeProtection` landed and reverted (`0x276083c02f49ec86038e9814ed4bac26d5d0e99aebff68dae36c684855b91733`,
83,931 gas). The driver's guard read the keeper's nonce before and after the run (483 → 484, `keeper-guard.json`),
marked the run failed ("keeper-was-running") and stopped, as it should: with a keeper able to send, a permissionless
success does not show that the protocol works without it.

Nothing was transferred in this attempt (the restore step refused: nothing drained). Next attempt: drain run on its
own and checked (keeper balance 0 at block 76547761), then the 5 runs, then the restore; `keeper-gas.mjs` now retries
the refused send and reads the balance no earlier than the transfer's block.
