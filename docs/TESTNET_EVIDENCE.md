# Arc Testnet acceptance evidence

Run on 2026-12-05 against the live deployment on Arc Testnet (chain 5042002). Every transaction below can be opened on
`https://explorer.testnet.arc.io/tx/<hash>`. "Local" means a test that ran on this machine (Foundry, anvil or a browser against
the local build); "Arc Testnet" means a transaction that is on chain.

## Who did what

| Role | Address | Notes |
|---|---|---|
| Keeper (Railway, loop every 15 s) | `0xeB547BF08F04bcF8911dCCD0989175513a9E0089` | Dedicated keeper wallet, registered with `isKeeper`. Also owns the two mock price feeds. Key only in Railway variables. |
| Demo borrower | `0xd3cC8602718285d51C82D62c7D73c0143F69Eab7` | Throwaway testnet wallet created for this run. Policies #3 and #4. |
| Admin (ProtectionManager owner) | `0xF9642B695D4DDf58599c953a791F94c2e96b6a57` | Old deployer. Its key is known to be exposed (testnet only); see "Admin key" below. Funded the demo wallet and market liquidity. |

## A. Automatic repayment by the Railway keeper: Pass (Arc Testnet)

Demo position: 0.0005 mcirBTC at 80,000 USD (value 40 USDC), LT 0.80. Policy #3: trigger 1.70, target 1.90, max 1 USDC per
run, 1.5 USDC per UTC day, cooldown 60 s, allocation 3 USDC.

The trigger was crossed by borrowing 3 more USDC (HF 1.7778 → 1.5238), not by moving the price: the mock feeds belong to the
keeper wallet, whose key is held only by the operator (see "Blocked" below). The contract path is identical; `quote()` only
looks at the health factor.

| Step | Transaction | Block · time (UTC) | Result |
|---|---|---|---|
| Policy #3 created | `0x09416b285efb055776195c8953b7b09ca990d9df47551c3de6d687c0f0f16881` | 75751104 | debt 18, HF 1.7778, quote `AboveTrigger` |
| Trigger: demo borrows 3 USDC | `0x019506d5b30b4eb8bf3a41df336159893957ad55e7b1b5ecae2fd068bb5328eb` | 75751166 · 14:26:29 | debt 21, HF 1.5238, quote `None` (1 USDC) |
| **Keeper repays (Railway)** | `0xa35c6abed7994f1c768df8c046fc9ce0ba8a046a4dee1ce1b955ef5a4d8181a1` | 75751175 · 14:26:33 | sender `0xeB54…0089`, `ProtectionExecuted(3)`: 1 USDC, debt 21 → 20, HF 1.5238 → 1.6000. **4 s after the trigger block.** |
| Keeper repays again after cooldown | `0x4d01bd0a78f4b1dd490f1f798e70671b72bc0f030fc099317f2515c43b659658` | 75751307 · 14:27:40 | 0.5 USDC, debt 20 → 19.5, HF 1.6000 → 1.6410 (67 s after the first: cooldown 60 s) |

Railway log lines for the two executions (`railway logs`):

```
14:26:33 [INFO] execution sent id="3" tx="0xa35c6abe…81a1" nonce=30 quotedAmount="1 USDC"
14:26:37 [INFO] executed id="3" block="75751175" sender="0xeB547BF08F04bcF8911dCCD0989175513a9E0089" gasUsed="269785" repaid="1 USDC" debtBefore="21 USDC" debtAfter="20 USDC" hfBefore="1.5238" hfAfter="1.6000"
14:27:39 [INFO] execution sent id="3" tx="0x4d01bd0a…9658" nonce=31 quotedAmount="0.5 USDC"
14:27:40 [INFO] executed id="3" block="75751307" … repaid="0.5 USDC" debtBefore="20 USDC" debtAfter="19.5 USDC" hfBefore="1.6000" hfAfter="1.6410"
```

The earlier policy #2 repayment (`0x4335b382…3ad8`, 9 EURC, 46 → 37) was sent with `keeper.mjs --once` from a workstation.
It proves the contract path; the rows above are the proof for the Railway loop.

## B. Budget limits: Pass (Arc Testnet and local)

| Limit | Evidence | Numbers |
|---|---|---|
| maxPerExecution | `0xa35c6abe…81a1` | target needed 4.157895 USDC (`quote().desired`), paid exactly 1 (the cap). HF after 1.60 stays below target 1.90, and the UI simulator gives the same 1.600000 (web test `tests/risk.test.ts`). |
| Daily limit | `0x4d01bd0a…9658` | 1.5 per day, 1 spent: paid 0.5 although max per run is 1 and target needed 3.16. |
| Allocation | update `0x35c7b3c9…e982` raised limits to 5 / 10, then `0x45e4b637d0daae02774d7ecf4906d1461643fe1a7a0a1de1a91eda7469ce48a3` | allocation left 1.5: paid 1.5 although target needed 2.657895. Debt 19.5 → 18, HF 1.6410 → 1.7778. Allocation now 0. |
| Allocation empty | quote after borrow `0xa08f5e07…cdd7` | HF 1.5238 in the trigger zone, quote `NothingToRepay`; Railway log skip count `{"NothingToRepay":1}` from 14:29:48. |

Local: Foundry `test_ClampedByMaxPerExecution`, `test_ClampedByAllocation`, `test_DailyLimitAndUtcDayReset`,
`test_Amount_MaxPerExecutionBindsAndHfStaysBelowTarget`, `testFuzz_AmountWithinEveryBound`,
`testFuzz_Amount_RoundingNeverUndershootsTarget`; keeper anvil test steps 3 and 6.

## C. Pause and revoke: Pass (Arc Testnet)

| Step | Transaction | Observation |
|---|---|---|
| Pause #3 while HF 1.5238 ≤ trigger | `0x0a29908ae20d4652b7e43772331e31c5907963585c642aeaff7da62596ce9dc2` | quote `NotActive` |
| Add 2 USDC allocation while paused | `0x9e58648fb8b14d2fabf7955974471865ce0c194b5723fd69c22ac11ed6f6a731` | allocation 2, free 1 |
| Observe 91 s | no `ProtectionExecuted(3)` in blocks 75751558–75751786 | debt stays 21, allocation stays 2; Railway rounds report `{"NotActive":1}` |
| Revoke #3 | `0xc6ccac941a8397b77d952137b4300c23ce2c867af22b4a9a9f094db5c4cd6d9d` | allocation 2 → 0, free 1 → 3 (`AllocationChanged(3, 0)`) |
| Withdraw free reserve | `0x38165f2cc046987cdeb0ccbd170e492d7a4cf203386b79ca5740beb3bff9c452` | 3 USDC back to the wallet, free 0 |

## Full policy lifecycle through the UI: Pass (Arc Testnet, local build, demo wallet)

Browser (Playwright) against the local build, signing with the demo wallet. Policy #4 on the USDC mock market:

| Action | Transaction |
|---|---|
| Approve exactly 1 USDC | `0x41012262a92e8b7c8f26acd843fa5c2346ad9f87d062a22c2ff32b1fd7c93959` |
| Deposit 1 USDC | `0xa9a899657f58339822bdba2faafc8c39d83d32ee314bd6dd9e55a0fc0082da78` |
| Create #4 (1.30 → 1.60, 0.5 / 1, 60 min, 30 days, allocation 0.6), after the "You are signing" summary | `0x30a5cf8f265a7482dfafb84be54d2ddf10a362b49a0e20291cfe97f1368870c7` |
| Edit trigger to 1.35 (version 2) | `0xc3ea64997d2fd22d97206ea4d5a6d40bf01244c8611c56e18b309fde7e06f03f` |
| Pause | `0x178396510cd3a9ccd3b790439a12f11d57d717b5294f5bf83d4f9a2f37afdd03` |
| Resume | `0x7b5737733f22c95a3d57903650c8bee1ec4aeb5e72cc9122e869f6fccd5fcbbe` |
| Add 0.2 (allocation 0.8) | `0x1584b0840c900a0b79235f3acf389f63ce8d905bd93f093db4770a25bd2840c8` |
| Release 0.3 (allocation 0.5) | `0xc5d91d3149b3afb0fa2ad8907e8e7f5762d4ec424a9350bdc57bfac58f920162` |
| Revoke (allocation 0, free 1) | `0x78391888e42eb5602131dc0d204b61f4d42ba6ad63713cc409adb37b1cf54a14` |
| Withdraw 1 USDC | `0xa28b488926932806e92f62712e875fd8d3c99ae8053cea2370e8e252086980a0` |

After each step the test read the policy from chain (status, version, trigger, allocation) and it matched.

## D. Recoverable errors

| Case | Where | Result | Evidence |
|---|---|---|---|
| Wallet on the wrong chain when connecting | Local build | Pass | "Wrong network" screen, no data; "Switch wallet" then loads live data |
| Wallet silently on another chain at signing | Arc Testnet | Pass | refused before the wallet opens ("Nothing was sent"), nonce unchanged; retry on Arc confirmed once: `0x0958867e40bd0e811d322878446f815ce35bfe52ec94da74a9d068eb174e3bcf` |
| Missing allowance, approval rejected | Arc Testnet | Pass | rejection explained, nonce unchanged; retry sent exactly approve + deposit (nonce +2): `0x2b60c2df…46ac`, `0x0c5ee101…fa74` |
| Reserve too small | Local build | Pass | withdraw above free and allocation above free are blocked with a reason; button disabled |
| RPC unreachable from the browser | Local build | Pass | last good block kept and marked "Latest read failed", no substitute numbers; Refresh recovers |
| RPC down for the keeper | Local (anvil + failing proxy) | Pass | rounds fail and are logged with `consecutiveFailures`, `recovered` logged, then exactly one execution |
| Send answer lost (504) after the node accepted the tx | Local (anvil) | Pass | the same signed bytes are re-sent: same hash, nonce +1 only |
| Two keepers in the same block | Local (anvil) | Pass | debt repaid once; the second transaction reverts on-chain (cooldown) |
| Oracle stale | Local (Foundry, keeper log, UI) | Pass local, Not Run on Arc Testnet | `test_Oracle_AgeExactlyAtMaxIsFresh_OneSecondMoreIsStale`, `test_StalePriceReverts`. On testnet the keeper refreshes the mock feeds, so a stale price was not produced on purpose. |

## Wallet and page checks: Pass (local build)

30 browser checks: every page opened from the sidebar with no wallet (connect prompts, no page errors), wrong network,
account switch (previous wallet's data cleared at once, header shows the new account), wallet-side disconnect, reload,
in-app disconnect followed by a wallet account switch (does not reconnect), activity rows with policy, token, amount, debt and HF
before/after and no duplicates between explorer and RPC, simulator starting from the live position, reserve free and
allocated shown separately, assistant status.

## Assistant: Pass

| Case | Result |
|---|---|
| No `DEEPSEEK_API_KEY` | GET `{"configured":false}`, POST 503 with a clear message; page shows "Not configured" |
| Demo wallet shared | header `x-hedgora-snapshot: ok`; answer: debt 21.00 USDC, HF 1.524, no active policy, free reserve 0, matching chain at block 75753659 |
| Fresh wallet shared | `x-hedgora-snapshot: empty`; answer says there is no position and points to the first steps, no invented numbers |
| Snapshot read fails | the model is told not to guess; the page labels the answer "could not be read" |

## Roles read on chain (block 75750848)

| Check | Value |
|---|---|
| `ProtectionManager.owner()` | `0xF9642B…6a57` (old deployer), `pendingOwner()` none |
| `isKeeper(0xeB54…0089)` / `isKeeper(0xF964…6a57)` | true / false |
| `isAdapter` USDC and EURC mock adapters | true / true |
| `executor()` / `vault()` | `0xdB553c…A501` / `0x1fD0a4…1B16`, both match the manifest, the app and the keeper |
| `ReserveVault.manager()` / `executor()` | the manager and executor above (bind is one-time) |
| Mock feed owners | both `0xeB54…0089` (keeper wallet) |
| `maxOracleAge` / `paused` | 3600 s / false |

### Admin key

The old deployer still owns ProtectionManager. Anyone holding its exposed key could: register or remove keepers, enable or
disable adapters, change `maxOracleAge` (1 s to 1 day), pause and unpause. It cannot move reserves (the vault has no admin
path), cannot change a policy's adapter, amount rules or recipient, and does not own the mock feeds. Worst case on testnet is
disruption of the demo. Recommended before any further public demo: `transferOwnership` to a fresh admin wallet the operator
controls (two-step; that wallet must call `acceptOwnership`). A mainnet deployment must use new keys and a multisig.

## Blocked or not done

| Item | What is missing |
|---|---|
| Price-drop variant of scenario A | A signature from the feed owner (the keeper wallet). The Price lab on Positions already does it: connect `0xeB54…0089` in a browser wallet, press −10 %, and the Railway keeper responds on its next round. |
| Real oracle on Arc Testnet | None usable: Stork BTCUSD on testnet last updated 166.7 days ago (read on chain); Chainlink, Pyth, RedStone, Chronicle publish no Arc Testnet BTC feed address in their or Arc's documentation. |
| Real lending market on Arc Testnet | No official Aave, Morpho or Circle lending deployment with addresses in Arc's documentation. Circle's testnet cirBTC (`0xf0C4a4CE82A5746AbAAd9425360Ab04fbBA432BF`) exists, but nothing to borrow against it with verifiable addresses. |

## Two-minute demo (from a prepared position)

Preparation (before the audience): a wallet with a mock position and a policy whose trigger sits just under the current HF,
for example HF 1.78 with trigger 1.70, target 1.90, allocation 3, max 1 per run. The Railway keeper must be running
(`railway logs` shows a `round` line every 15 s).

1. **0:00 Dashboard.** Show the position (debt, HF), the policy (trigger, target, allocation) and the reserve. Everything
   is read from chain at the block shown in the header.
2. **0:20 Trigger.** Either the keeper-wallet operator opens Positions → Testnet price lab and presses −10 %, or the borrower
   opens Positions → Manage → Borrow and borrows enough to bring HF under the trigger. Sign. HF now shows below the trigger
   and Protection says "Executable now".
3. **0:40 Keeper.** Wait one round (up to 15 s). Optionally show `railway logs`: `execution sent`, then `executed` with
   the tx hash.
4. **1:00 Result.** The page refreshes by itself: debt down by the capped amount, HF up (e.g. 1.52 → 1.60), allocation down.
   Activity shows "Keeper repayment · Policy #N · repaid 1 USDC · debt 21 → 20 · HF 1.524 → 1.600".
5. **1:30 Explorer.** Click the tx link: sender is the keeper wallet, the `ProtectionExecuted` log carries amount, HF and
   debt before and after. The keeper never chose the amount: it is the minimum of target need, allocation, per-run and
   daily limits, computed on-chain.
