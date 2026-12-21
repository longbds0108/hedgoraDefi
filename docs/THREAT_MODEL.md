# Threat model

Scope: `ProtectionManager`, `ReserveVault`, `RepayExecutor` and the lending adapters, as built from this repository
(contract v3). It also covers the keeper and the web app as far as they can affect funds. Admin powers are detailed in
[ADMIN_AND_TRUST.md](ADMIN_AND_TRUST.md); static analysis and coverage are in
[STATIC_ANALYSIS.md](STATIC_ANALYSIS.md). The contracts are unaudited.

## Assets

1. **Reserves** in `ReserveVault`: each owner's free balance and per-policy allocations (USDC, EURC).
2. **Loan positions** on the lending market: Hedgora never holds the collateral, but a wrong repayment or a missed one
   changes the owner's liquidation risk.
3. **Policy terms**: trigger, target, caps, cooldown, expiry, tip, keeperOnly.

## Actors

| Actor | Trusted for | Not trusted for |
|---|---|---|
| Policy owner | their own policies and reserve | anything of other owners |
| Executor (anyone) | nothing; it only chooses when to call | amount, recipient, limits |
| Hedgora keeper | liveness only (one of many possible executors) | anything else |
| Admin (ProtectionManager owner) | adapter allowlist and oracle window (24 h timelock), keeper allowlist, a pause of new exposure (each at most 7 days; the admin can pause again) | reserves: the vault has no admin path |
| Adapter (allowlisted) | reporting the position and repaying it | the rest of the reserve (bounded by the policy's caps) |
| Oracle / price feed | the price inside the freshness window | prices older than `maxOracleAge` |
| Mock feed owner (testnet only) | moving the mock price for tests | not a production role |

## Threats and mitigations

| # | Threat | Mitigation | Evidence |
|---|---|---|---|
| T1 | Executor picks a harmful amount or recipient | The amount is computed on chain from the position and the caps. Funds go only to the bound `RepayExecutor` and then the market. The tip is capped and goes to `msg.sender`. | `test/Permissionless.t.sol`, `test/Boundaries.t.sol` |
| T2 | Repayment claimed but not applied (lying adapter or market) | `RepayExecutor` requires the tokens taken to equal `amount`, and the debt to fall by `amount` less at most 2 units. The manager then requires the HF to rise. The tip is paid only after both checks pass. | `testFuzz_NoTipWithoutAVerifiedRepayment` in `TipEconomics.t.sol` (4 lying modes), `test_Executor_Refuses*` in `Branches.t.sol` |
| T3 | Reentrancy through adapter, token or refund | `nonReentrant` on all manager entry points, the vault and the executor. Effects happen before interactions in `_execute`. The vault accepts calls from the manager only. | `test_Reentrancy_AdapterCallingBackIsRefused`, `test_Reentrancy_TokenCallingBackIsRefused` in `Permissionless.t.sol` |
| T4 | Front-running an owner's policy edit | `executeProtection(id, expectedVersion)` reverts `VersionChanged` if the policy was updated after the caller's quote. The keeper reads quote and version in one block. | `test/ExpectedVersion.t.sol`, keeper e2e 17/17b |
| T5 | Two executors race in one block | Cooldown and the daily limit are rechecked on chain; the second call reverts and nothing moves. | `test_TwoExecutorsSameBlock_SecondRevertsOnCooldown` (also with a Stork update), keeper e2e 5 |
| T6 | Stale or manipulated price | Execution skips if the price is older than `maxOracleAge` (at most 1 day, changed only through the timelock). Morpho: freshness is the oldest of the oracle's own feeds. Signed Stork updates are verified by the Stork contract. | `test/MorphoBlueAdapter.t.sol`, `test/StorkPrice.t.sol`, `test/fork/*` |
| T7 | Admin drains or freezes funds | The vault has no admin. Adapter and oracle-window changes wait 24 h. Each pause lasts at most 7 days; the admin can pause again after 30 days (v5; 7 days on v4). A pause only blocks new exposure; protection, revokes and withdrawals keep working. On v5 at most 7 of every 37 days are paused (residual risk below). Decrease and execute are never paused either. | `test/AdminTimelock.t.sol` (`testFuzz_FreeBalanceAlwaysWithdrawable`) |
| T8 | Admin enables a malicious adapter | 24 h notice (`AdminChangeQueued`). A policy uses only the adapter its owner chose. Damage is bounded by that policy's allocation, per-execution cap, daily cap and cooldown. | `ADMIN_AND_TRUST.md` "Residual risk" |
| T9 | Tip too small to attract executors | A policy that offers a tip pays at least `MIN_TIP` = 0.01, about 1.38× the measured execution gas. `amount + tip ≤ budget` always holds. | `test/TipEconomics.t.sol`, `apps/web/tests/tip.test.ts` |
| T10 | Deposit credited for more than arrived (fee-on-transfer token) | The vault credits only what actually arrived (fee-on-transfer safe). | `test_FeeOnTransferCreditsOnlyWhatArrived` in `ReserveVault.t.sol`, `test_FeeOnTransfer_*` in `FundedPolicy.t.sol` |
| T11 | Keeper key compromise | The keeper holds gas money only. It cannot choose amounts or recipients, and does not own the testnet feeds from v3 on (separate feed-owner wallet). | `keeper/keeper.mjs`, deployment plan in `HANDOFF.md` |
| T12 | Keeper down | Execution is permissionless. The tip pays any third party. A policy can opt into keeperOnly, at the cost of this fallback. | `bench/independent-executor.mjs`, `Permissionless.t.sol` |
| T13 | Web app shows wrong state or signs something unexpected | Every write is simulated first and re-checks chain and account before signing. Data is re-read at the receipt block. No demo data. | `apps/web` tests, Playwright checks in `HANDOFF.md` |
| T14 | One-step funding pulls from an account that did not ask (approval or permit abuse) | `depositAndAllocate` is manager-only, and the manager passes only its own `msg.sender`. The permit's owner is `msg.sender`, so another account's signature cannot fund the caller. A permit copied from the mempool and used first only sets the same allowance, and the call still works. | `test_TopUp_CannotSpendSomeoneElsesApproval`, `test_DepositAndAllocate_IsManagerOnly`, `test_Permit_*` in `FundedPolicy.t.sol` |
| T15 | Ledger drift between the vault's books and its balance | Every path that moves tokens updates `free + allocated` by exactly what moved. Fee-on-transfer tokens are credited with what arrived. | `testFuzz_FreePlusAllocatedEqualsVaultBalance`, `testFuzz_FeeToken_FreePlusAllocatedEqualsVaultBalance` |
| T16 | Policy form shows figures the contract would not produce | `previewPolicy` uses the same sizing function as execution (`_size`) and validates the terms like `createPolicy`. | `testFuzz_Preview_TriggerPriceGivesThePreviewedRepayment`, `test_Preview_MatchesQuoteAndExecutionBelowTheTrigger` |
| T17 | Tip takes most of a tiny repayment | The tip is `min(max(amount × tipBps / 10_000, MIN_TIP), tipMax, amount)`. Under 2.00 the 0.01 floor is more than 0.5 % of the repayment, and at 0.01 or less it equals the repayment. Observed on v3 when a policy's funds ran out: repay 0.107186 USDC, tip 0.01 (9.33 %), tx `0x2fd6ce6188e4f3a93255db447ddbb0a3bc12c8b23c3ede650f32748ecfcd9dce`. **Mitigated in v4 (on Arc Testnet since 2026-12-10):** `quote` returns `RepayTooSmall` when the amount is under 2 units of the debt token and under the remaining debt (a final payoff stays allowed), and `_validate` requires `maxPerExecution >= 2 × 10^decimals`. So the floor tip is at most 0.5 % of any repayment that does not clear the loan. Shown on chain: policy #3 on v4 (funds 1.50, debt 7.50) was refused for 64 s while the hosted keeper ran. A final payoff under 2.00 may still pay the 0.01 floor on a small amount; that only happens once per loan. The web form and preview mirror the rule (`apps/web/lib/presets.ts` `sizeSkip`). Gap: `_validate` accepts `maxPerExecution` = 2.00 with a tip, and since repayment + tip must fit in that limit, such a policy can only repay 1.99 and never acts. Funds are not at risk (they can be withdrawn), but the user is unprotected. The web form refuses it (`minRepayBudget`: 2.01 with the default tip); the contract check is listed in [NEXT_CONTRACT_VERSION.md](NEXT_CONTRACT_VERSION.md). | `MinRepay.t.sol` (unit and fuzz), `invariant_NoSmallRepaymentAndTipAtMostHalfPercent`, `TipEconomics.t.sol`; `apps/web/tests/presets.test.ts` |
| T18 | Owner empties the allocation after an executor's quote | On v3 `decreaseAllocation` did not bump the policy version, so `expectedVersion` did not cover it: the executor's call reverted `NotExecutable(NothingToRepay)`, or repaid less than it quoted, and the executor lost its gas (no funds at risk). **Fixed in v4:** `decreaseAllocation` bumps the version, so a quote taken before it reverts `VersionChanged` at the version check. Executors still simulate right before sending (keeper, bench, web). | `test_DecreaseAllocation_BumpsVersion`, `test_PartialDecreaseAllocation_StaleQuoteReverts_NewVersionRepaysTheRest`, `test_PauseResumeAndIncreaseKeepTheVersion_DecreaseBumpsIt` in `ExpectedVersion.t.sol` |
| T19 | A full repayment on Morpho reverts, so a small debt left after a partial repayment cannot be cleared | Morpho converts the repaid assets to shares rounding down, while the debt is read rounding up: repaying exactly the debt by assets can burn one share too many and underflow. **Fixed in v5:** `MorphoBlueAdapter.repay` reads the debt in the same call, and when `amount == debt` it repays by the borrower's shares (Morpho then pulls exactly the debt). An amount above the debt reverts `RepayAboveDebt`. Partial repayments are unchanged. Reproduced on Arc Mainnet with the pre-fix adapter (`0x11` underflow). | `testFuzz_RepayBoundaries`, `test_RepayAll_AfterInterest` in `MorphoRepayAll.t.sol`; `test_RepayAllAfterInterest_ThroughExecutor`, `test_RepayOneUnitBelowDebtAfterInterest_OnTheRealMorpho`, `test_RepayOneUnitAboveDebtIsRefused_OnTheRealMorpho` in `fork/MorphoArcMainnetFork.t.sol` |
| T20 | A policy whose budget cannot repay 2.00 after the tip is created and never runs | Creation, update and preview refuse a budget with `maxPerExecution − tip(maxPerExecution) < minRepay`. The web form uses the same rule (`minRepayBudget`, 2.01 with the default tip). **Fixed in v5.** On v4 such policies were accepted by the contract and skipped on every execution (no funds at risk, but the owner's allocation stayed idle). | `TipBudget.t.sol`: `test_TipAtTwoUnitBudget_RefusedAtCreate`, `test_TipAtTwoUnitBudget_RefusedByPreviewAndUpdate`, `testFuzz_CreateAcceptsExactlyTheBudgetsThatRepayTwo`, `test_MinBudgetMatchesTheWebForm` |
| T21 | An expired policy keeps its position locked and keeps taking top-ups | v4 never cleared an expired policy from `livePolicyOf`, so a new policy on that position was refused, and `topUpPolicy`, `topUpPolicyWithPermit` and `increaseAllocation` still accepted funds for a policy that could no longer execute. **Fixed in v5:** creating a policy closes an expired one and releases its allocation to its own owner; top-ups and increases revert `expired` after expiry; `updatePolicy` can still extend it. | `PolicyRenewal.t.sol` (8 tests, including the conservation check); the handler in `Invariant.t.sol` re-creates expired policies |
| T22 | The Arc Mainnet `MorphoBlueAdapter` (`0x981EB9ea7662d07dDC190b5709CF23BDA76F2498`, `deployments/arc-mainnet.json`) has the T19 bug: repaying the whole debt by assets reverts | That adapter is the pre-v5 code. Reproduced on the fork with the pre-fix adapter (T19). A full repayment reverts and no funds move, so nothing is lost. **Bytecode check (read-only, 2026-12-21, `eth_getCode` at block 0x23ceb9a): matches.** The runtime code equals the build of commit `08cfd1d`, the deploy commit recorded in `contracts/broadcast/DeployMainnet.s.sol/5042/run-latest.json` (creation tx `0xc56ae187…efe`), after ignoring the metadata hash and the immutables. Its `repay` has no `RepayAboveDebt` check, so the bug is in the deployed code. The immutables in the code are the Morpho address, the market id `c2db…815d`, the price source, USDC, cirBTC and LLTV 0.86, as in `deployments/arc-mainnet.json`; two other addresses (`0x2AA8…`, `0xF026…`) and one zero word are not in that file and were not checked. **Not fixed there:** the mainnet contracts are immutable and the deployment is for integration testing only (the app is read-only there). v5 fixes T19 for new deployments. | `test_RepayAllAfterInterest_ThroughExecutor` and the T19 fork tests in `fork/MorphoArcMainnetFork.t.sol` cover the fixed adapter; the mainnet bug itself is recorded here, not tested against the live deployment |
| T23 | The daily limit lets a policy spend twice its limit in a short time around midnight | The limit resets at 00:00 UTC (kept from v4). A 24-hour window can cross two UTC days, so it can hold up to 2 × `dailyLimit`: e.g. 1,000 + 500 before midnight and 1,500 just after. **Not changed in v5, by decision.** The allocation is still the absolute cap across all days; `cooldown` and `maxPerExecution` limit the speed; a repayment never goes above the debt or what is needed to reach the target. The rule is documented on `remainingDaily`. | `testFuzz_SpendInAnyTwentyFourHoursAtMostTwoDailyLimits` and `test_TwoDailyLimitsWithinTwentySeconds_AcrossMidnight` in `test/DailyWindow.t.sol` |

## Residual risks

- **Unaudited code.**
- **A malicious or broken adapter** can take up to one policy's caps per cooldown (T8). There is no per-policy kill
  switch; owners exit with `pausePolicy` / `revokePolicy`.
- **Pauses can repeat, with a gap.** Each pause lasts at most 7 days. On v4 the next one could start 7 days after the
  previous pause ended, so the admin could keep new exposure blocked about half of the time. **Fixed in v5:** the cooldown
  is 30 days from the scheduled end of the previous pause (an early `unpause()` does not shorten it), so at most 7 of every
  37 days are paused, about 19 %. Execution and exits are never blocked. Tests: `test_Pause_NeedsCooldownAfterUnpause`,
  `test_Pause_NeedsCooldownAfterExpiry`, `testFuzz_AtMost7DaysPausedInAny37Days` in `test/AdminTimelock.t.sol`.
- **Single-key admin on testnet** (by decision). A mainnet deployment should hand ownership to a Safe
  (`contracts/script/safe-handover.mjs`).
- **Testnet mocks.** Markets and feeds on Arc Testnet are Hedgora's own mocks. They show the flow, not real market risk.
- **Aave V4 freshness feeds** are chosen at registration, not read from the Spoke. This is a trust assumption on the
  registrar ([SOURCES.md](SOURCES.md)).
- **Oracle liveness.** If every price goes stale, nothing executes (by design). The position then has only the
  lending market's own protection.

## Out of scope

Lending-market risk (bad debt, governance, the market's own oracle), stablecoin depeg and issuer risk, and the
security of user wallets.
