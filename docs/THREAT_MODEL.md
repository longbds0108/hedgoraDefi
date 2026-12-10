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
| T7 | Admin drains or freezes funds | The vault has no admin. Adapter and oracle-window changes wait 24 h. Each pause lasts at most 7 days; the admin can pause again. A pause only blocks new exposure; protection, revokes and withdrawals keep working. Pauses can follow one another (residual risk below). Decrease and execute are never paused either. | `test/AdminTimelock.t.sol` (`testFuzz_FreeBalanceAlwaysWithdrawable`) |
| T8 | Admin enables a malicious adapter | 24 h notice (`AdminChangeQueued`). A policy uses only the adapter its owner chose. Damage is bounded by that policy's allocation, per-execution cap, daily cap and cooldown. | `ADMIN_AND_TRUST.md` "Residual risk" |
| T9 | Tip too small to attract executors | A policy that offers a tip pays at least `MIN_TIP` = 0.01, about 1.38× the measured execution gas. `amount + tip ≤ budget` always holds. | `test/TipEconomics.t.sol`, `apps/web/tests/tip.test.ts` |
| T10 | Deposit credited for more than arrived (fee-on-transfer token) | The vault credits only what actually arrived (fee-on-transfer safe). | `test_FeeOnTransferCreditsOnlyWhatArrived` in `ReserveVault.t.sol`, `test_FeeOnTransfer_*` in `FundedPolicy.t.sol` |
| T11 | Keeper key compromise | The keeper holds gas money only. It cannot choose amounts or recipients, and does not own the testnet feeds from v3 on (separate feed-owner wallet). | `keeper/keeper.mjs`, deployment plan in `HANDOFF.md` |
| T12 | Keeper down | Execution is permissionless. The tip pays any third party. A policy can opt into keeperOnly, at the cost of this fallback. | `bench/independent-executor.mjs`, `Permissionless.t.sol` |
| T13 | Web app shows wrong state or signs something unexpected | Every write is simulated first and re-checks chain and account before signing. Data is re-read at the receipt block. No demo data. | `apps/web` tests, Playwright checks in `HANDOFF.md` |
| T14 | One-step funding pulls from an account that did not ask (approval or permit abuse) | `depositAndAllocate` is manager-only, and the manager passes only its own `msg.sender`. The permit's owner is `msg.sender`, so another account's signature cannot fund the caller. A permit copied from the mempool and used first only sets the same allowance, and the call still works. | `test_TopUp_CannotSpendSomeoneElsesApproval`, `test_DepositAndAllocate_IsManagerOnly`, `test_Permit_*` in `FundedPolicy.t.sol` |
| T15 | Ledger drift between the vault's books and its balance | Every path that moves tokens updates `free + allocated` by exactly what moved. Fee-on-transfer tokens are credited with what arrived. | `testFuzz_FreePlusAllocatedEqualsVaultBalance`, `testFuzz_FeeToken_FreePlusAllocatedEqualsVaultBalance` |
| T16 | Policy form shows figures the contract would not produce | `previewPolicy` uses the same sizing function as execution (`_size`) and validates the terms like `createPolicy`. | `testFuzz_Preview_TriggerPriceGivesThePreviewedRepayment`, `test_Preview_MatchesQuoteAndExecutionBelowTheTrigger` |
| T17 | Tip takes most of a tiny repayment | The tip is `min(max(amount × tipBps / 10_000, MIN_TIP), tipMax, amount)`. Under 2.00 the 0.01 floor is more than 0.5 % of the repayment, and at 0.01 or less it equals the repayment (for example `maxPerExecution` = 0.02, or an almost empty allocation: repay 0.005, tip 0.005). **Limit enforced in the UI only on v3:** the web form refuses "Max per repayment" under 2.00, and the app warns "Protection funds are almost empty" under 2.00. A policy created directly on the contract can still set less. Observed on v3 when a policy's funds ran out: repay 0.107186 USDC, tip 0.01 (9.33 %), tx `0x2fd6ce6188e4f3a93255db447ddbb0a3bc12c8b23c3ede650f32748ecfcd9dce`. The UI check does not prevent this, because near the end of the funds the allocation sets the amount. Next version, priority 1: skip when the amount is under 2 units and under the remaining debt; also `_validate` requires `maxPerExecution >= 2 × 10^decimals` ([NEXT_CONTRACT_VERSION.md](NEXT_CONTRACT_VERSION.md) #1 and #1b). | `apps/web/tests/presets.test.ts`; tip formula in `TipEconomics.t.sol` |
| T18 | Owner empties the allocation after an executor's quote | `decreaseAllocation` does not bump the policy version, so `expectedVersion` does not cover it. The executor's call then reverts `NotExecutable(NothingToRepay)`, or repays less than it quoted after a partial decrease. **Severity low:** no funds move wrongly, every cap holds, the executor loses only its gas. Executors simulate right before sending (keeper, bench, web), which narrows the window to one block. Next version: bump the version in `decreaseAllocation`, or add `expectedAllocation` ([NEXT_CONTRACT_VERSION.md](NEXT_CONTRACT_VERSION.md) #3). | `test_DecreaseAllocation_DoesNotBumpVersion_KnownLimit`, `test_PartialDecreaseAllocation_ShrinksTheRepaymentAtTheSameVersion_KnownLimit` in `ExpectedVersion.t.sol` |

## Residual risks

- **Unaudited code.**
- **A malicious or broken adapter** can take up to one policy's caps per cooldown (T8). There is no per-policy kill
  switch; owners exit with `pausePolicy` / `revokePolicy`.
- **Pauses can follow one another.** Each pause lasts at most 7 days, but the admin can pause again at once
  (after `unpause()` or when a pause ends), so new exposure can stay blocked longer. Execution and exits are never
  blocked. A gap between pauses is left to the next version ([NEXT_CONTRACT_VERSION.md](NEXT_CONTRACT_VERSION.md) #2;
  `test_Pause_CanFollowAnotherWithoutGap_KnownLimit`).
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
