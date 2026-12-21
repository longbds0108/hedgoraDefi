# Contract versions: changes held back and changes shipped

Contract v4 is deployed and source-verified on Arc Testnet (2026-12-10, `contracts/deployments/arc-testnet.json`). It
ships every change that was held back after v3. Nothing is held back at the moment; the next candidates are listed at
the end.

## v5 in progress (branch `v5/phase-1-morpho-repay`, then `v5/phase-1-policy-rules`)

Not deployed. Testnet users must create their policies again on v5: v4 policies are not migrated. A v4 policy that has expired can stay as it is; on v5 a new policy on the same position closes it.

| # | Change | Why | Test |
|---|---|---|---|
| 1 | `MorphoBlueAdapter.repay` repays the whole debt by the borrower's shares; an amount above the debt reverts `RepayAboveDebt`. The interface is unchanged. | Repaying exactly the debt by assets underflows on Morpho (rounding). Reproduced on Arc Mainnet before the fix. See THREAT_MODEL T19. | `test/MorphoRepayAll.t.sol`, `test/fork/MorphoArcMainnetFork.t.sol` |
| 2 | `_validate` (create, update, preview) requires `maxPerExecution − tip(maxPerExecution) ≥ minRepay(token)`. Without a tip that is `maxPerExecution ≥ minRepay`, as in v4. With the default tip the least budget is 2.01 (`minRepayBudget` in the web form). | On v4 a budget of 2.00 with a tip repays 1.99 on every execution, which `RepayTooSmall` refuses, so such a policy could be created and never run. The web form refused it; the contract did not. This is not a v4 regression: those policies never ran on v4 either. v5 refuses to create them. | `test/TipBudget.t.sol` (creation, preview and update; fuzz; the web's table). `test_MaxPerBelowTwoRejected` in `MinRepay.t.sol` keeps its no-tip case. Four fuzz tests that drew budgets under the new minimum were bounded to it. |
| 3 | An expired policy no longer blocks its position. `createPolicy` on an expired policy's position closes that policy first (status Revoked, its allocation released to its **own owner's** free balance, same events as revoke). `topUpPolicy`, `topUpPolicyWithPermit` and `increaseAllocation` revert `InvalidParams("expired")` once `block.timestamp ≥ expiry`. `updatePolicy` may still set a new future expiry on an expired policy; top-ups work again after that. | v4 kept an expired policy as the position's live one forever: a new policy on that position was refused (`PositionAlreadyProtected`), and top-ups kept landing in a policy that could no longer execute. The allocation was not lost (it stays the owner's), but it could not be reused. | `PolicyRenewal.t.sol` (recreate after expiry, refused before expiry, refused top-ups and increases, extend-then-top-up, allocation to the old owner when the position changed hands, conservation); `Invariant.t.sol` handler re-creates expired policies and half of its policies lapse within the warp range. | Not deployed. v4 policies on testnet stay as they are and are not migrated. |

## Shipped in v4 (2026-12-10)

| # | Change | Why | Test | On chain |
|---|---|---|---|---|
| 1 | `quote` / `executeProtection` return `Skip.RepayTooSmall` (11) when the amount is under 2 units of the debt token **and** under the remaining debt; a repayment that clears the whole debt stays allowed. `previewPolicy` reports it as `skipAtTrigger`. | On v3 the allocation, not the per-repayment cap, set the amount once funds were nearly used up, and the 0.01 floor tip was paid on whatever was left: policy #3 repaid 0.107186 USDC with a 0.01 tip, 9.33 % (`0x2fd6ce6188e4f3a93255db447ddbb0a3bc12c8b23c3ede650f32748ecfcd9dce`). | `MinRepay.t.sol` (unit tests; fuzz `testFuzz_NeverExecutesBelowMinRepayUnlessPayoff`, `testFuzz_TipAtMostHalfAPercent`); invariant `invariant_NoSmallRepaymentAndTipAtMostHalfPercent` | Policy #3 on v4 (funds 1.50, debt 7.50): `quote` = `RepayTooSmall`, execute reverts `NotExecutable(11)`, the hosted keeper skipped it for 64 s ([TESTNET_EVIDENCE.md](TESTNET_EVIDENCE.md#minimum-repayment-on-chain-repaytoosmall-2026-12-10)) |
| 1b | `_validate` requires `maxPerExecution >= minRepay(token)` = 2 × 10^decimals of the debt token, on create, update and preview | Under 2.00 the 0.01 floor is more than 0.5 % of a repayment. The web form already refused it; a policy created directly on the contract could still set less. | `MinRepay.t.sol` (`InvalidParams("maxPerExecution")` on create, deposit, preview and update) | `minRepay(USDC)` = `minRepay(EURC)` = 2,000,000 |
| 2 | After a pause, the next `pause()` waits `PAUSE_COOLDOWN` = 7 days from the end of the previous one (`nextPauseAt()`, error `PauseCooldown`) | On v3 the admin could `unpause()` and `pause()` at once, or pause again the moment a pause ended, so new exposure could stay blocked for longer than 7 days. Now new exposure is blocked at most half the time. Execution and exits are never blocked. | `AdminTimelock.t.sol` (`test_Pause_NeedsCooldownAfterUnpause`, `test_Pause_NeedsCooldownAfterExpiry`, `testFuzz_PausedAtMostHalfTheTime`) | `PAUSE_COOLDOWN` = 604,800 s, `nextPauseAt()` = 0 (never paused) |
| 3 | `decreaseAllocation` bumps the policy version | An owner could empty the allocation after an executor's quote; the executor's call then reverted (or repaid less than quoted) and the executor lost its gas. Now a quote taken before the decrease reverts `VersionChanged` at the version check, before any work. | `ExpectedVersion.t.sol` (`test_DecreaseAllocation_BumpsVersion`, `test_PartialDecreaseAllocation_StaleQuoteReverts_NewVersionRepaysTheRest`, `test_PauseResumeAndIncreaseKeepTheVersion_DecreaseBumpsIt`) | deployed in v4 |

The v3 tests that pinned the old behaviour (`test_DecreaseAllocation_DoesNotBumpVersion_KnownLimit`,
`test_PartialDecreaseAllocation_ShrinksTheRepaymentAtTheSameVersion_KnownLimit`, `test_Pause_CanFollowAnotherWithoutGap_KnownLimit`)
were replaced by the tests above.

## Candidates for a later version

| Change | Why | Covered today by |
|---|---|---|
| A real price feed behind the test markets | Arc Testnet has no live keyless BTC/USD or EUR/USD feed ([SOURCES.md](SOURCES.md#price-feed-on-arc-testnet)); the mocks take Pyth Pro–signed prices through `PythProFeedRelay`. On Arc Mainnet the Chainlink BTC/USD feed is the candidate. | `ILendingAdapter.positionState` returns `priceUpdatedAt`, so an adapter on a real feed needs no ProtectionManager change; adapters are added through the 24-hour timelock. |
| `createPolicyWithReserveAndDeposit(params, fromReserve, depositAmount)` (and a permit form) | v4 funds a new policy from the free reserve or from the wallet, not both in one call. When the reserve covers only part, `/protect` needs one more prompt: create with the wallet part, then `increaseAllocation` ([USABILITY_TEST.md](USABILITY_TEST.md#5-reserve-first-preset-switch-and-term-help-2026-12-10)). | `apps/web/lib/funding.ts`: the reserve covers it all → 1 prompt; wallet only → unchanged; a mix → the wallet steps plus `increaseAllocation`, shown before signing. |
| Admin handover to a multisig before any mainnet use with funds | Single-key owner today. | `contracts/script/safe-handover.mjs`, [ADMIN_AND_TRUST.md](ADMIN_AND_TRUST.md). |
