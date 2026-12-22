# USDC on Arc: native balance and ERC-20 interface (v5 item 1.6, analysis)

Status: dated 2026-12-21. Part A (analysis) and Part B (one contract fix, tests, probe script) are done on branch `v5/phase-1-policy-rules`, committed locally, not pushed. The on-chain probes have not been run yet: the owner runs `bench/arc-usdc-duality.mjs` (section 6).

Written for: the maintainers reviewing v5 before its testnet deployment.

## 1. What Arc documents (sources)

Sources, read on 2026-12-21:

- Stablecoin native model: https://docs.arc.io/arc/concepts/stablecoin-native-model
- USDC system events: https://docs.arc.io/arc/references/usdc-system-events
- EVM differences: https://docs.arc.io/arc/references/evm-differences (the EVM compatibility page returns the same text)
- Contract addresses: https://docs.arc.io/arc/references/contract-addresses

| Point | What the official source says | Status |
|---|---|---|
| Decimals of the native balance | 18 ("The native representation uses 18 decimals, consistent with how ETH works"). Used for gas, native sends and `msg.value`. | Verified (stablecoin-native-model) |
| Decimals of the ERC-20 interface | 6 (`0x3600000000000000000000000000000000000000`, "Uses 6 decimals") | Verified (stablecoin-native-model, contract-addresses) |
| One balance, two views | "`USDC.balanceOf(addr)` (6 decimals) and `addr.balance` / `eth_getBalance` (18 decimals) represent the same underlying balance"; "Transfers through either interface affect the same underlying balance." | Verified |
| Conversion | Factor 10^12. The ERC-20 view truncates the last 12 decimal places; amounts below 1e-6 USDC are in the native balance but not in `balanceOf`. Rounding direction is not stated. | Verified |
| No wrapper | "No wrapper is deployed or supported." Native USDC satisfies `IERC20` directly. | Verified |
| Do not mix `msg.value` with `balanceOf` in pool or LTV math | "Don't mix `msg.value` with `USDC.balanceOf()` in pool or LTV math." | Verified (evm-differences) |
| Native value to a contract | "Sending native value to a contract isn't guaranteed to succeed." | Verified, no detail |
| Blocklist | "A value transfer to or from a blocklisted address reverts." | Verified for value transfers. Whether the ERC-20 `transfer` path has the same check is not stated. |
| Zero address | A value transfer to `0x0` reverts; a zero-value transfer succeeds. | Verified |
| SELFDESTRUCT | Follows EIP-6780 with native value rules. Self-destructing a contract that holds USDC moves that USDC to the beneficiary. A non-zero CALL to a destructed account reverts. | Verified |
| EURC | "deployed as a standard ERC-20 token on Arc with 6 decimals" (stablecoin-native-model); "Uses 6 decimals" (contract-addresses). | Verified. "Standard" is the docs' word. |
| Minimum base fee | 20 gwei. Transactions below it are dropped by the mempool. | Verified (not a contract issue) |

**Not verified (no official statement found, so not assumed):**

- Whether an ERC-20 `transfer()` into a contract calls its `receive()` or `fallback()`. Standard USDC `transfer` makes no callback; Arc's pages do not say otherwise, but they do not say this either.
- Whether a native `call{value}` to a contract without `receive()` has a gas stipend, and what it costs on Arc.
- The current precompile address and behaviour. The pages name a historical `NativeCoinAuthority` precompile (`0x1800…0000`, testnet before Zero5) and say mint, burn and transfer are "precompile-driven". No current address is given.
- Whether the blocklist applies to the ERC-20 path (`transfer`, `transferFrom`) with the same revert as value transfers.
- Whether a native balance increase from an ERC-20 transfer is visible inside the same transaction. The docs imply it (one balance), but they do not state it for contract code.

**Evidence from Arc Testnet (read-only, Part B).** Deposit transaction `0x4668a58792cf3ec9b2ba329ba79a1224e59fc611f024e74694a4a438ccd734df` (block 76565234, status 1, v4 ProtectionManager `createPolicyWithDepositPermit`):

- The USDC ERC-20 `Transfer` of 3,004,022 units (3.004022 USDC) from the user to the v4 vault `0xfBf76f90a15229e6c1De55286067c7E5BA85C1db` succeeded. The vault has no `receive()` or `fallback()` (checked in git history), so the transfer call did not need one. This shows only that a `transferFrom` into that contract succeeds without a hook. It does not show whether an ERC-20 transfer calls the recipient's hook, because the vault has no hook to call.
- A system `Transfer` log from `0xfff…fffe` carried the same value as native (`3004022000000000000` wei), so the two views moved together.
- An `eth_call` of 1 wei native from the depositor to the v4 vault reverted with "execution reverted". Native sends to the vault are refused.
- `debug_traceTransaction` is not supported on the testnet RPC (`-32601`), so the internal call tree was not read.

Arc's pages also advise: do not pair native USDC and the ERC-20 USDC as two pool tokens (they share one balance), and call `decimals()` rather than hard-code values.

## 2. Contract review

Every place that reads `msg.value`, `address(this).balance`, `balanceOf` or a balance delta, and what it does. Each row is checked against the scenarios in section 3.

| Location | Pattern | Conclusion |
|---|---|---|
| `ProtectionManager.executeProtectionWithPrice` (lines ~556–571) | `before = balance − msg.value`; adapter `updatePrice{value}`; `back = balance − before`; `back` refunded to `msg.sender`. `nonReentrant`. | **Safe under the stated trust model.** Native donations before the call are excluded. A native or ERC-20-driven increase during the call can only come from code the admin allowlisted (adapter) and the price updater behind it. Such an increase would be refunded to the keeper caller, not kept. Low risk; the refund is by balance delta rather than by the adapter's returned value. |
| `ProtectionManager.receive()` (line 316) | Accepts native only from allowlisted adapters; other senders revert `UnexpectedEther`. | **Safe.** Direct sends revert. Forced sends (SELFDESTRUCT) bypass it and stay stuck (scenario e). |
| `MorphoBlueAdapter.updatePrice` (lines 164–173) and `receive()` (176) | Same delta pattern as the manager; `receive` accepts only from `priceUpdater`. | **Safe**, same reasoning. `updatePrice` is not `nonReentrant`, but the only external call it makes is to the admin-set `priceUpdater`. |
| `StorkPriceAdapter.updatePrice` (lines 45–66), `_refund` (68–72) | `pay = min(msg.value, fee)`; `_refund(msg.value − pay)` to `msg.sender`; reverts `RefundFailed` if the caller cannot receive. | **Safe for units.** `msg.value` and `stork.getUpdateFeeV1` are both native (18-dec). A caller contract without `receive` makes its own call revert; no funds are lost. No `receive()` on this contract, so forced sends stay stuck. |
| `PythProFeedRelay.relay` (lines 99–124), `_refund` | `pay = min(msg.value, pyth.verification_fee())`; `change = msg.value − pay` refunded to `msg.sender`. Same units. | **Safe**, same as Stork. No `receive()`; forced sends stay stuck. |
| `ReserveVault.deposit` (lines ~73–76) | `received = balanceOf after − before` after `safeTransferFrom`. | **Safe.** Credits what arrived in 6-dec units. A standard ERC-20 `transferFrom` makes no callback. Donations before or after the call are not credited (see `ghostDonated` in T22). |
| `ReserveVault.depositAndAllocate` (lines ~104–107) | Same delta pattern, manager-only. | **Safe**, same reasoning. |
| `ReserveVault` (no `receive`) | Plain native sends revert. SELFDESTRUCT or ERC-20 transfers increase `balanceOf`. | Donated balance is unowned surplus. It is stuck (scenario e) and does not affect free or allocated balances. Covered by the `ghostDonated` invariant (T22). |
| `RepayExecutor.repay` (lines ~39–48) | `balBefore − balAfter == amount`, read in the same call. | **Safe.** A donation before the call is ignored. A donation during the call makes the check fail, so the whole execution reverts (fail-safe, no loss). |
| `MorphoBlueAdapter.repay` (1.1) | Pulls exactly `amount` (or the debt by shares); no balance read. | **Safe.** |
| **`AaveV4Adapter.repay` (lines ~84–95)** | Was: `left = token.balanceOf(address(this))` (the **whole** balance, not a delta), sent to `msg.sender` (the executor). | **Bug: DoS, fixed in Part B.** If the adapter held any USDC before the call (a 1-base-unit ERC-20 donation was enough), `left` included it and the executor's balance check failed with `FundsLeftOver`. The adapter had no way to return the surplus, so every later Aave repayment through it would revert. No funds were lost. **Reproduced first:** `AaveV4Adapter.t.sol::test_DonationBeforeExecution_DoesNotBlockRepayment` failed with `FundsLeftOver()` before the fix. **Now:** the adapter reads `pre = balanceOf(this)` before `safeTransferFrom` and returns only `balanceOf − pre`; the test passes, and the whole adapter suite passes (8 tests). The adapter stays labelled experimental: `deployments/arc-testnet.json` says "AaveV4Adapter: ready, not deployed: Aave V4 has no Arc deployment". |
| **`MorphoBlueAdapter.repay` (1.1), re-checked in Part B** | Repay by shares reads `borrowShares` from the position. No `balanceOf` read, no refund on this path. | **Not reproduced.** `MorphoRepayAll.t.sol::test_DonationBeforeRepayAll_IsNotForwarded` donates 1 base unit, then repays all, and it passes: the donation stays in the adapter and is not forwarded. No fix made, because the fail-first step did not fail. The test is kept as a control. The mainnet v1 adapter predates the 1.1 repay fix (T22) and its donation behaviour was not tested. |
| **Scan of `src/` for "transfer the whole `balanceOf`"** | `grep` for `balanceOf(address(this))` and `balanceOf(this)` outside tests. | Only `AaveV4Adapter` forwarded a whole balance. Other reads are deltas (`ReserveVault`, `RepayExecutor`, `ProtectionManager`, `MorphoBlueAdapter` refunds) or are in mocks. |
| `MockLendingAdapter`, `MockLendingMarket` | Mock contracts only (`src/mocks`). | Not in scope for production. The mock `updatePrice` uses the same delta pattern. |

**Search result:** no other full-balance forwards. `grep` finds only `MockLendingMarket` (mock) and `AaveV4Adapter` using `balanceOf(address(this))` outside a delta.

**Units (scenario d):** no comparison in the code mixes `msg.value` or `address(this).balance` (18-dec) with a 6-dec token amount. The only uses are native-to-native (`msg.value`, refund, fee) and 6-dec-to-6-dec (`balanceOf` deltas). Safe as written. Any future code that compares the two must divide the native value by 10^12 first.

## 3. Scenarios

| Scenario | Result |
|---|---|
| (a) USDC ERC-20 transferred into a contract (native balance rises without `receive`) | **Safe** for accounting: every credit path uses a delta or `freeBalance` bookkeeping, not `balanceOf` totals. The contract keeps the surplus (see e). **Exception:** the Aave adapter forwarded its whole balance and reverted later (DoS, section 2). Fixed in Part B. |
| (b) Native sent to a contract (`balanceOf` rises) | Direct native sends revert on the vault, manager (non-adapter) and oracle contracts that have no `receive`. Forced sends via SELFDESTRUCT succeed and are stuck (e). No user balance changes. |
| (c) Donation during a transaction (reentrancy through an adapter or token) | `executeProtectionWithPrice` and the executor/vault paths are `nonReentrant`. The adapter and relay calls go to admin-set contracts. Any surplus is either refunded to the caller (manager, Morpho adapter, relays) or makes the check revert (executor). No loss to users, the caller may receive a small refund. |
| (d) 18 ↔ 6 decimal conversion | No mixing in the code (section 2). Risk only for future changes. |
| (e) Stuck funds | Surplus in the vault, manager, executor, adapters and relays cannot be withdrawn by anyone. Amounts are whatever was donated or forced. No user-owned balance is affected. The Aave adapter case was different: it was not stuck but it blocked execution, and it is fixed (section 2). Sub-1e-6 native dust (below the ERC-20 unit) is also stuck and harmless. |
| (f) Oracle fees paid in native USDC | **Safe.** Fees are paid from `msg.value` in native wei and refunded in native wei. The conversion to 6 decimals is never needed. |

**Blocklist (not a unit issue, but relevant):** a Circle blocklist entry on the vault, the executor, the manager or a user would revert value transfers and possibly ERC-20 transfers for that address. Funds for that address would be frozen (not lost). Whether the ERC-20 path is blocked is **not verified**.

## 4. Proposed fixes

1. **AaveV4Adapter (bug, done in Part B):** measure the surplus as a delta. Record `pre = token.balanceOf(address(this))` before the `safeTransferFrom`, and send `balanceOf − pre` after the Spoke call. Keeps the interface, adds no dependency. The repro test failed before the fix and passes after.
2. **Vault, manager, executor and oracle surplus:** no change needed for safety. The surplus is donated money that no one owns. Document it as stuck (done in T22 for the vault).
3. **Sweep function: decided (owner, Part B): no sweep.** Surplus from donations or forced sends stays where it is. This is intentional in the vault, the manager, the executor, the adapters and the relays. It does not affect any user balance, and no function in v5 can withdraw it. A sweep would be a new function that moves money, which needs owner approval and a separate review, so none is added.
4. **Refund by balance delta: kept (owner, Part B).** The manager (`executeProtectionWithPrice`) and the Morpho adapter refund the balance delta, not the adapter's returned value. Reason: a delta refunds only what this call added, so a donation made before the call is never paid to the caller, and a surplus added during the call goes back to the keeper caller rather than into the protocol. Both paths are `nonReentrant` or call admin-set contracts only. Hardening to refund only the adapter's reported value would change an internal path and was not made.

## 5. Open points for review

- Aave V4 on the v5 testnet: not needed unless the owner asks for it. `deployments/arc-testnet.json` says it is not deployed. The fix is in the code for when it is.
- The unverified items in section 1 remain open until the probes in section 6 are run on Arc Testnet. The Part B contract tests use a simulated dual-balance token (`test/helpers/DualBalanceUSDC.sol`) and say so; they do not prove Arc's precompile behaviour.
- Stuck surplus is recorded in THREAT_MODEL (T24).

## 6. Part B: what was done and what is still open

| Item | Result |
|---|---|
| Aave repay surplus (section 2) | Fixed by balance delta. Repro test failed before the fix (`FundsLeftOver`), passes after. Adapter suite 8/8. |
| Morpho repay-all donation | Not reproduced (control test passes). No fix. |
| Full `balanceOf` forwards in `src/` | None left except the Aave case (now fixed). |
| Sweep (section 4.3) | Owner chose no sweep. No function added. |
| Delta refund (section 4.4) | Kept, reason recorded. |
| Dual-balance simulation (`DualBalance.t.sol`, 9 tests) | Pass. Covers rounding, transfers, sub-unit remainder, reverting and forced receive, a full flow with tip, price-update fee refund, and donations to vault, manager and executor. The token is a simulation, not Arc's precompile. |
| Invariant donations (`Invariant.t.sol`) | Handler donates ERC-20 and native to vault, manager and executor. Vault balance equals the ghost ledger; executor and manager hold only donations. Pass. |
| Real v4 deposit evidence | Section 1, read-only. |
| On-chain probes (`bench/arc-usdc-duality.mjs`) | **Optional, not run.** The script stays in the repo; it is not required for v5. If it is run, the owner runs it with `BENCH_PRIVATE_KEY` and `--execute`; results go to `bench/results/<date>/arc-usdc-duality.md`. Probes a, a', b1, b1s, b1t, b2, c1, c2, d, e answer the unverified items in section 1. The 2,300-gas probes (b1, b1s, b1t) go through `ArcStipendSender`, because a transaction cannot be limited to 2,300 gas (21,000 intrinsic). `send` forwards 2,300 gas, so the recipient gets 4,600 (2,300 + stipend). `sendStipend` gives the recipient exactly the 2,300 stipend, like `transfer`. Each probe is isolated: a failure is recorded and the rest run. |
| Local check of the script | Run once on a local anvil with chain id 5042002 and a simulated USDC view at `0x3600…`. The `--execute` path deploys, sends and writes the report. The storage-writing receive gave `ok=false` and `calls +0` through `send` and `sendStipend`; the empty-receive control passes in `ArcStipendTest`. This is a test of the script only, **not evidence about Arc**. |
| Vault and policy steps on-chain | Not in the probe script. Needs the v5 deployment (Part C). |
