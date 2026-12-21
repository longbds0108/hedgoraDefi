# USDC on Arc: native balance and ERC-20 interface (v5 item 1.6, analysis)

Status: analysis only, dated 2026-12-21. No contract was changed. Waiting for owner review before Part B.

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
| **`AaveV4Adapter.repay` (lines ~84–95)** | `left = token.balanceOf(address(this))` (the **whole** balance, not a delta), and `left` is sent to `msg.sender` (the executor). | **Bug: DoS.** If the adapter holds any USDC before the call (an ERC-20 donation of 1 base unit is enough), `left` includes it and the executor's balance check fails with `FundsLeftOver`. The adapter has no way to return the surplus, so every later Aave repayment through it reverts. No funds are lost, but Aave-market protection stops permanently. **Latent:** `deployments/arc-testnet.json` says "AaveV4Adapter: ready, not deployed: Aave V4 has no Arc deployment". Must be fixed before any deployment of this adapter. Reproduction is planned for Part B. |
| `MockLendingAdapter`, `MockLendingMarket` | Mock contracts only (`src/mocks`). | Not in scope for production. The mock `updatePrice` uses the same delta pattern. |

**Search result:** no other full-balance forwards. `grep` finds only `MockLendingMarket` (mock) and `AaveV4Adapter` using `balanceOf(address(this))` outside a delta.

**Units (scenario d):** no comparison in the code mixes `msg.value` or `address(this).balance` (18-dec) with a 6-dec token amount. The only uses are native-to-native (`msg.value`, refund, fee) and 6-dec-to-6-dec (`balanceOf` deltas). Safe as written. Any future code that compares the two must divide the native value by 10^12 first.

## 3. Scenarios

| Scenario | Result |
|---|---|
| (a) USDC ERC-20 transferred into a contract (native balance rises without `receive`) | **Safe** for accounting: every credit path uses a delta or `freeBalance` bookkeeping, not `balanceOf` totals. The contract keeps the surplus (see e). **Exception:** the Aave adapter forwards its whole balance and reverts later (DoS, section 2). |
| (b) Native sent to a contract (`balanceOf` rises) | Direct native sends revert on the vault, manager (non-adapter) and oracle contracts that have no `receive`. Forced sends via SELFDESTRUCT succeed and are stuck (e). No user balance changes. |
| (c) Donation during a transaction (reentrancy through an adapter or token) | `executeProtectionWithPrice` and the executor/vault paths are `nonReentrant`. The adapter and relay calls go to admin-set contracts. Any surplus is either refunded to the caller (manager, Morpho adapter, relays) or makes the check revert (executor). No loss to users, the caller may receive a small refund. |
| (d) 18 ↔ 6 decimal conversion | No mixing in the code (section 2). Risk only for future changes. |
| (e) Stuck funds | Surplus in the vault, manager, executor, adapters and relays cannot be withdrawn by anyone. Amounts are whatever was donated or forced. No user-owned balance is affected. The Aave adapter case is different: it is not stuck but it blocks execution (section 2). Sub-1e-6 native dust (below the ERC-20 unit) is also stuck and harmless. |
| (f) Oracle fees paid in native USDC | **Safe.** Fees are paid from `msg.value` in native wei and refunded in native wei. The conversion to 6 decimals is never needed. |

**Blocklist (not a unit issue, but relevant):** a Circle blocklist entry on the vault, the executor, the manager or a user would revert value transfers and possibly ERC-20 transfers for that address. Funds for that address would be frozen (not lost). Whether the ERC-20 path is blocked is **not verified**.

## 4. Proposed fixes

1. **AaveV4Adapter (bug, fix in Part B):** measure the surplus as a delta. Record `pre = token.balanceOf(address(this))` before the `safeTransferFrom`, and send `balanceOf − pre` after the Spoke call. Keeps the interface, adds no dependency. A test reproduces the DoS first (a 1-unit donation makes a later repayment revert), and it must fail before the fix.
2. **Vault, manager, executor and oracle surplus:** no change needed for safety. The surplus is donated money that no one owns. Document it as stuck (done in T22 for the vault).
3. **Sweep function:** **not recommended by default.** A sweep to a fixed address set in the constructor would let the protocol take donated or forced funds. It cannot touch free or allocated balances if written that way, but it is still a new function that moves money, and the owner rule is to stop before adding one. **Owner decision needed:** (i) no sweep, document stuck surplus (recommended), or (ii) permissionless `skim(token)` to an immutable treasury, which needs a separate review.
4. **Refund by balance delta:** the manager and the Morpho adapter refund the balance delta, not the adapter's returned value. Safe under the trust model. Possible hardening: refund only what the adapter reports as unspent. This changes an internal path, not the interface. Low priority, owner decision.

## 5. Open points for review

- Confirm the Aave adapter bug (fix in Part B) and whether Aave V4 is needed on the v5 testnet at all. The current testnet file says it is not deployed.
- Decide the sweep question (section 4.3).
- The unverified items in section 1 remain open. Part B tests use a simulated dual-balance token and say so; they do not prove Arc's precompile behaviour.
