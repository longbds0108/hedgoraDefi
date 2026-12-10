# Static analysis and coverage

Run on 2026-12-09 against the contract v3 source (deployed on Arc Testnet on 2026-12-09): first at the FIX 7 commit, then again after the one-step funding and preview functions (UX-1).

## Slither

- Version: **slither 0.11.6** (crytic-compile 0.4.2). Installed in a dedicated virtualenv (`python3 -m venv ~/.venvs/hedgora-slither`), not globally. CI installs the same pinned version in its own virtualenv (`.github/workflows/ci.yml`, job `slither`).
- Toolchain: forge 1.8.4, solc 0.8.28.
- Scope: `contracts/src`. Excluded: `src/mocks/` (testnet mocks), `test/`, `script/`, `lib/` and dependencies.

  ```bash
  cd contracts
  slither . --filter-paths "test/|script/|lib/|src/mocks/|node_modules/" --exclude-dependencies --fail-medium
  ```

- CI fails on any Medium or High finding.
- No detector is disabled. A finding we reviewed is suppressed only at its line, with `// slither-disable-next-line <detector> (<reason>)`, so a new instance of the same detector still fails CI.

### First run: 40 results (1 High, 12 Medium)

| Impact | Detector | Where | Verdict |
|---|---|---|---|
| High | reentrancy-balance | `RepayExecutor.repay`: `balBefore` is read before `adapter.repay` and compared after it | **False positive, kept as is, with a test.** The adapter is allowed to pull exactly `amount` (`forceApprove(amount)`), so the balance cannot fall by more than `amount`. The only thing an adapter can do in the middle of the call is send tokens back. That makes the difference smaller than `amount`, and the call reverts `FundsLeftOver` (the safe direction). Test: `testFuzz_NoTipWithoutAVerifiedRepayment` mode 3 (`test/TipEconomics.t.sol`). The debt check right after is the main guard. |
| Medium | incorrect-equality ×5 | `ProtectionManager`: `at == 0` (`_consume`), `spentDay == today` (`remainingDaily`), `amount == 0` ×2 (`_quote`), `debt == 0` (`_hf`) | **Intended.** Each compares a sentinel or a value computed inside the contract (a queued-change marker, a UTC day index, a computed repayment, a debt with no health factor). No caller can steer any of them to bypass a check. |
| Medium | uninitialized-local ×2 | `MorphoBlueAdapter.oracleFeeds().n`, `AaveV4Adapter.positionState().cv` | **Fixed for clarity.** Both are meant to start at 0; they are now initialized explicitly (`= 0`). No behaviour change. |
| Medium | unused-return ×5 | `AaveV4Adapter.repay` (`spoke.repay`), `MorphoBlueAdapter.repay` (`morpho.repay`), `morpho.position` (supply shares), `latestRoundData` ×2 (only `updatedAt`) | **Intended.** `RepayExecutor` checks every repayment independently (tokens taken == amount, debt fell by amount less at most 2 units). Supply shares are not part of a borrower position. The feeds are read for freshness only; the price comes from the market's own oracle. |
| Low | missing-zero-check | `RepayExecutor` constructor `manager_` | **Fixed:** reverts `ZeroManager` (`test_ExecutorRejectsZeroManager`). |
| Info | unindexed-event-address | `ProtectionManager.Paused`, `Unpaused` | **Fixed:** `account` is indexed. |

### Second run, after UX-1: 3 new results (1 High, 2 Medium)

| Impact | Detector | Where | Verdict |
|---|---|---|---|
| High | arbitrary-send-erc20 | `ReserveVault.depositAndAllocate`: `safeTransferFrom(owner, …)` with `owner` as a parameter | **False positive, kept, with tests.** The function is manager-only, and the manager's only caller (`_fund`) passes its own `msg.sender`. An account's approval or permit can fund only that account's policies. Tests: `test_TopUp_CannotSpendSomeoneElsesApproval`, `test_DepositAndAllocate_IsManagerOnly`, `test_Permit_AnotherAccountsSignatureCannotFundTheCaller` (`test/FundedPolicy.t.sol`). |
| Medium | incorrect-equality | `ProtectionManager.previewPolicy`: `debtAfter == 0` | **Intended.** A value computed in a view: no debt left means no HF to compute (`test_Preview_DustDebtIsRepaidInFull`). |
| Medium | unused-return | `ProtectionManager._fund` ignores the amount `depositAndAllocate` received | **Intended.** The `AllocationChanged` event right after reads the allocation itself, which includes what was received. |

### After triage: 23 results, 0 Medium or High

| Impact | Detector | Count | Why it stays |
|---|---|---|---|
| Low | timestamp | 12 | Expiry, cooldown, daily limit, oracle age, timelock and pause all use `block.timestamp` by design. A validator can shift it by seconds; every window here is minutes to days. |
| Low | calls-loop | 2 | `_oldestFeedUpdate` / `_oldestPrice` read at most 4 feeds (Morpho) or the feeds fixed at construction (Aave). A reverting feed blocks only that adapter's execution, which is the right outcome for an unreadable price. |
| Low | reentrancy-events | 1 | `StorkPriceAdapter.updatePrice` emits after calling the Stork contract. It is reached only through `executeProtectionWithPrice`, which is `nonReentrant`. |
| Info | low-level-calls | 3 | Native-token refunds of unused oracle fees (`executeProtectionWithPrice`, `StorkPriceAdapter._refund`, `MorphoBlueAdapter.updatePrice`). Each checks the result and reverts `RefundFailed`. |
| Info | naming-convention | 5 | External interfaces keep the protocols' own names (`BASE_FEED_1`, `ORACLE`, …). |
| Optimization | cache-array-length | 1 | `AaveV4Adapter._oldestPrice` reads `_sources.length` per loop step; there are at most a few sources. |

### forge lint

`forge build` (forge 1.8.4) also prints lint notes. They cover the same ground as Slither's Low findings (timestamp, events after external calls, typecasts in mocks), plus test-only notes (`block.timestamp` reused across `vm.warp`). This project does not compile with via-IR, so those reads see the warped time.

## Coverage

`forge coverage --report summary --no-match-coverage "(test|script|mocks)"`, 2026-12-09, 216 tests as Foundry 1.8.4 counts them (220 with each invariant counted; fork tests skipped; rerun after the known-limit tests, figures unchanged):

| Contract | Lines | Statements | Branches | Functions |
|---|---|---|---|---|
| ProtectionManager | 100.00 % (269/269) | 100.00 % (342/342) | 98.63 % (72/73) | 100.00 % (52/52) |
| RepayExecutor | 100.00 % (15/15) | 100.00 % (24/24) | 100.00 % (4/4) | 100.00 % (2/2) |
| ReserveVault | 100.00 % (67/67) | 100.00 % (83/83) | 100.00 % (16/16) | 100.00 % (10/10) |
| MorphoBlueAdapter | 100.00 % (84/84) | 98.46 % (128/130) | 90.48 % (19/21) | 100.00 % (13/13) |

The one ProtectionManager branch not taken is the `0` arm of `desired = debt > maxDebtAtTarget ? … : 0` in `_size`. Both callers (`_quote` and `previewPolicy`) size the repayment at an HF at or below the trigger, so it cannot be reached: it would need HF ≤ trigger < target and debt ≤ collateral × LT / target at the same time. It stays as a defensive guard.
