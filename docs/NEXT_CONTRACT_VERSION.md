# Next contract version: changes held back

Contract v3 is deployed and source-verified on Arc Testnet (2026-12-09). The changes below need new bytecode and are
**not** deployed. Until then the app or the docs cover each one as described. When a new version is deployed, every
item needs a Foundry test, and the tests named under "Current behaviour" change with it.

| # | Change | Why | Covered today by | Current behaviour pinned by |
|---|---|---|---|---|
| 1 (**priority 1**) | `quote` / `executeProtection` return a new `Skip` when the amount is under 2 units of the debt token **and** under the remaining debt (a repayment that clears the whole debt stays allowed) | The per-repayment cap does not bound the amount from below: when the allocation is nearly used up, the allocation sets the amount and the 0.01 floor tip is paid on whatever is left. Observed on v3: policy #3 repaid 0.107186 USDC with a 0.01 tip, 9.33 % (`0x2fd6ce6188e4f3a93255db447ddbb0a3bc12c8b23c3ede650f32748ecfcd9dce`, block 76525140). | Nothing on chain. The app warns when a policy's funds fall under 2.00; the owner has to top up or revoke. | `TipEconomics.t.sol` (tip formula); observed in `docs/TESTNET_EVIDENCE.md` |
| 1b | `_validate` requires `maxPerExecution >= 2 × 10^decimals` of the debt token | The tip is `min(max(amount × tipBps / 10_000, MIN_TIP), tipMax, amount)`. Under 2.00 the 0.01 floor is more than 0.5 % of a repayment; at 0.01 or less the tip equals the repayment. | The web form refuses less than 2.00 and the app warns when a policy's funds fall under 2.00 (`apps/web/lib/presets.ts`, `apps/web/tests/presets.test.ts`). A policy created directly on the contract can still set less. | `Permissionless.t.sol`, `TipEconomics.t.sol` (tip formula) |
| 2 | A gap between two admin pauses (for example a cooldown after `unpause()` or after a pause ends), or a cap on total paused time | Today the admin can `unpause()` and `pause()` at once, or pause again the moment a pause ends, so new exposure can stay blocked for longer than 7 days. Execution and exits are never blocked. | Documented in `ADMIN_AND_TRUST.md` and the app's pause text. | `AdminTimelock.t.sol` (`test_Pause_EndsByItselfAfterSevenDays`, `test_Pause_CanFollowAnotherWithoutGap_KnownLimit`) |
| 3 | `decreaseAllocation` bumps the policy version, or `executeProtection` takes an `expectedAllocation` | An owner can empty the allocation after an executor's quote. The executor's call then reverts `NotExecutable(NothingToRepay)` (or repays less than quoted), and the executor loses its gas. | Executors simulate before sending (keeper, bench, web). Severity low: no funds at risk. `THREAT_MODEL.md` T18. | `test_DecreaseAllocation_DoesNotBumpVersion_KnownLimit`, `test_PartialDecreaseAllocation_ShrinksTheRepaymentAtTheSameVersion_KnownLimit` in `ExpectedVersion.t.sol` |

## Source note

After the v3 verification, only NatSpec comments in `ProtectionManager.sol` changed (pause wording, 2026-12-09). The
deployed bytecode is unchanged. A rebuild from the current source gives the same runtime code except the metadata
hash at the end. The verified source on Blockscout is the one at commit `aaf5413`.
