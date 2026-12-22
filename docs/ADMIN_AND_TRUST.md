# Admin powers and trust

What the ProtectionManager admin can and cannot do, how long each change takes, how an owner gets out, and what
risk remains. Applies to testnet v3 and later; the pause cooldown applies from v4 (on Arc Testnet since 2026-12-10). The contracts already on Arc
Testnet (v2) and Arc Mainnet were built before the timelock: their admin changes take effect at once. See
"Deployments" below.

## Summary

| Admin action | Takes effect | Can it touch reserves? |
|---|---|---|
| Enable an adapter (`queueSetAdapter(a, true)`, then `executeSetAdapter`) | 24 h after queueing, within the 14-day window | No |
| Disable an adapter (`queueSetAdapter(a, false)`, then `executeSetAdapter`) | 24 h after queueing, within the 14-day window | No |
| Change the oracle freshness window (`queueSetMaxOracleAge`, then `executeSetMaxOracleAge`), bounded to 1 s – 1 day | 24 h after queueing, within the 14-day window | No |
| Cancel a queued change (`cancel(opId)`) | Immediately | No |
| `pause()` | Immediately; each pause ends by itself after 7 days; from v4 the next pause can start only 7 days after the previous one ended; from v5 only 30 days after its scheduled end | No |
| `unpause()` | Immediately | No |
| Allowlist or remove a keeper (`queueSetKeeper`, then `executeSetKeeper`) | 24 h after queueing (14-day window); cancellable | No |
| Change the gas tip factor (`queueSetGasTipMultiplier`, then `executeSetGasTipMultiplier`), 1.0 to 3.0 | 24 h after queueing | No |
| Release a relay's feed (`queueReleaseFeed`, then `executeReleaseFeed`), relays only | 24 h after queueing; testnet relays only | No |
| Rescue a stray token from an adapter (`rescue`) | Immediately, by the rescuer only (set once by the deployer; the rescuer is a multisig Safe) | No |
| Bind the RepayExecutor (`bindExecutor`) | Once, at deployment; cannot be changed | No |
| Transfer ownership (`transferOwnership`, then `acceptOwnership` by the new owner) | When the new owner accepts | No |

The `ReserveVault` has no admin at all. Funds leave it only to their owner (`withdraw`), to the one `RepayExecutor`
bound at deployment (a verified repayment), or as a policy's own capped tip to whoever executed that policy.

From contract v3, funds can also enter in one step: `createPolicyWithDeposit`, `topUpPolicy` and their `…Permit`
variants make the vault pull from the caller's wallet with `depositAndAllocate`. Only the manager can call it, and the
manager always passes its own `msg.sender` as the account to pull from, so one account's approval (or permit) can
never fund another account's policy. The approval goes to the vault, not the manager. The vault credits what actually
arrives. These entry points add exposure, so an admin pause blocks them like `createPolicy` and `increaseAllocation`.
Tests: `test/FundedPolicy.t.sol`.

## Timelock

- `ADMIN_DELAY = 24 hours`, `ADMIN_GRACE = 14 days`. A queued change can be executed from `readyAt` until
  `readyAt + ADMIN_GRACE`. After that it expires and must be queued again, so an old queued change cannot surprise
  anyone months later.
- Each change has an id: `setAdapterOpId(adapter, allowed)` or `maxOracleAgeOpId(maxAge)`. That is
  `keccak256(abi.encode(executeSelector, args...))`. Enabling and disabling the same adapter are two different ids.
- Events: `AdminChangeQueued(opId, action, args, readyAt)`, `AdminChangeExecuted(opId)`,
  `AdminChangeCancelled(opId)`, plus the existing `AdapterSet` and `MaxOracleAgeSet` when a change applies. Anyone can
  watch `AdminChangeQueued` and see a change a full day before it applies.
- `readyAt(opId)` is public. 0 means not queued.
- The adapters passed to the constructor are enabled at deployment, without a delay. No policy can exist before the
  contract does, so nobody is surprised by them. Every later enable or disable goes through the timelock.

Why disabling is also delayed: a disabled adapter makes its policies skip (`AdapterDisabled`). An instant disable
would let the admin switch off protection exactly when prices fall. With the delay, owners see the change coming and
can move to another adapter or exit.

## Pause

`pause()` blocks only actions that add exposure:

- `createPolicy`
- `resumePolicy`
- `increaseAllocation`

It never blocks:

- `executeProtection` and `executeProtectionWithPrice`. A position at its trigger is still protected.
- `revokePolicy`, `pausePolicy`, `updatePolicy` and `decreaseAllocation`.
- `ReserveVault.withdraw` and `ReserveVault.deposit`. The vault has no pause.

Each pause lasts at most 7 days. From v4 the admin must wait before the next one: 7 days on v4 (testnet), 30 days from v5. On v5, in any 37 days at most 7 are paused (about 19 %). A pause only blocks new exposure; protection, revokes and withdrawals keep working.

In detail: a pause ends by itself `PAUSE_DURATION = 7 days` after it starts (`pausedUntil`). It cannot be extended
while in force (`pause()` reverts `EnforcedPause`). From v4, `pause()` also reverts `PauseCooldown(nextPauseAt)` until
`PAUSE_COOLDOWN` after the previous pause was scheduled to end (`pauseScheduledEnd` + `PAUSE_COOLDOWN`, or 0 before the
first pause). `PAUSE_COOLDOWN` is 7 days on v4 and 30 days on v5. An early `unpause()` does not shorten the wait: the
cooldown still runs from the scheduled end. On v5, any sequence of pauses, unpauses and waits keeps the paused time in
every 37-day window at most 7 days (`testFuzz_AtMost7DaysPausedInAny37Days`). Each pause is a visible on-chain
transaction (`Paused(account, until)`), and none of them ever blocks execution or exits.

On v3 there was no cooldown: the admin could call `unpause()` and `pause()` at once, or pause again the moment a pause
ended, so new exposure could stay blocked for longer than 7 days. v3 stays on chain with that behaviour; its policies
can still be executed, revoked and withdrawn.

## How an owner gets out

Every exit is immediate. None waits for the timelock, and none is blocked by a pause:

1. `pausePolicy(id)` stops executions of that policy at once.
2. `revokePolicy(id)` ends the policy and returns its whole allocation to the owner's free balance.
3. `decreaseAllocation(id, amount)` returns part of it.
4. `ReserveVault.withdraw(token, amount)` sends free balance to the owner's wallet.

Tests: `test/AdminTimelock.t.sol`, including `testFuzz_FreeBalanceAlwaysWithdrawable`. It covers every admin state
(none, paused, adapter disable queued, adapter disabled and paused) at any time up to 30 days later.

## Residual risk

- **A faulty or malicious adapter.** There is no per-policy kill switch, by design: the admin cannot single out a
  policy. An adapter reports the position (owner, debt, collateral value, LT, price time), and
  `RepayExecutor` checks the repayment through that same adapter. An adapter that lies can therefore take what one
  execution may spend. The damage is bounded by the policy's own limits:
  - per execution: `min(allocation, maxPerExecution, dailyLimit - spent in the last 24 hours)`, tip included;
  - per rolling 24 hours: `dailyLimit` (repayments and tips of the last 24 hours);
  - in total: the policy's allocation (the rest of the owner's reserve is not reachable);
  - in time: `cooldown` between executions.

  Owners choose the adapter when they create a policy. A new adapter is visible 24 h before it can be used.
  Mitigation for owners: keep the allocation and limits small, and `pausePolicy` / `revokePolicy` if an adapter looks
  wrong.
- **Adapter-specific trust.**
  - The Morpho adapter reads freshness from the oracle's own feeds, checked at construction (FIX 2).
  - The Aave V4 adapter's freshness feeds are passed at registration and cannot be read from the Spoke
    ([SOURCES.md](SOURCES.md)). Whoever registers it must pass the Chainlink feeds behind the Spoke's sources.
- **Testnet mocks.** On Arc Testnet the lending markets and price feeds are Hedgora's own mocks. The feed owner sets
  the price, and the market owner sets the borrow rate (capped at 100 % a year). They exist to show the flow on a
  chain with no lending protocol. They are not a trust model for real markets.
- **Rescuer (adapters).** The Morpho and Aave adapters take an optional rescuer, named once by the deployer with `setRescuer` and never changed. Convention (owner decision, 2026-12-22): the rescuer is a multisig Safe, never the keeper key or any EOA. It can only take tokens that are not user funds: an adapter keeps nothing between transactions. Deploy scripts comment this step (`contracts/script/DeployMainnetV2.s.sol`).
- **Keepers.** A keeper change takes 24 h (`queueSetKeeper`, then `executeSetKeeper`). It matters only for policies that opted into `keeperOnly`. If the admin
  removes every keeper, those policies stop executing until their owner sets `keeperOnly = false` with `updatePolicy`
  (immediate, not paused). Policies without `keeperOnly` (the default) can be executed by anyone.
- **Ownership.** `renounceOwnership` (inherited from OpenZeppelin `Ownable`) would freeze the adapter list and the
  oracle window forever. A pause in force would still end within 7 days, and nobody could pause again. Ownership moves in two steps
  (`Ownable2Step`), so a wrong address in `transferOwnership` changes nothing until that address accepts.
- **Single key.** On testnet v3 and v4 the owner is the deployer key 0xB154…28Be, by decision. A mainnet deployment should be
  owned by a multisig (next section).

## Handover to a multisig (for a future mainnet deployment)

Nothing below has been run on Arc Mainnet. The planner script is read-only: it never sends a transaction and never
reads a private key.

The Safe v1.4.1 contracts are deployed on Arc Mainnet and Arc Testnet, with the same bytecode hash as on Ethereum
(eth_getCode, 2026-12-09; [SOURCES.md](SOURCES.md), "Safe contracts on Arc").

1. Create a Safe with at least 3 signers and a threshold of at least 2. Do not reuse the deployer key as a signer.
2. Plan and check:

   ```bash
   cd contracts
   RPC_URL=https://rpc.mainnet.arc.io MANAGER=0x<ProtectionManager> SAFE=0x<Safe> \
   OUT=accept-ownership.json node script/safe-handover.mjs
   ```

   It reports the current owner and pending owner, the Safe's signers, threshold, version and singleton. It also lists
   problems, and exits 1 if there are any:
   - threshold below 2;
   - fewer than 3 signers;
   - a non-canonical singleton;
   - the current owner also a signer;
   - a manager without the timelock.
3. The current owner sends the printed `transferOwnership(SAFE)` calldata.
4. The Safe signers load `accept-ownership.json` into the Safe app's Transaction Builder and execute it
   (`acceptOwnership()`).
5. Run the script again. It must print `done: the Safe owns ProtectionManager` with no problems.

After the handover, every admin change goes through the Safe:

- queue (Safe transaction) → wait 24 h → execute (Safe transaction);
- `pause` and `cancel` are single Safe transactions.

Rehearsal (2026-12-09, local anvil fork of Arc Testnet, nothing sent to a real chain):

- A Safe 2-of-3 was created from the canonical factory and singleton.
- The script reported "step 1 pending" and flagged the v2 manager as predating the timelock.
- After `transferOwnership` it reported "step 2 pending".
- After the batch's `acceptOwnership()` it reported "done: the Safe owns ProtectionManager".
- On the fork, the Safe's call was impersonated. Collecting Safe signatures was not exercised.

## Deployments

| Deployment | Owner | Timelock / expiring pause |
|---|---|---|
| Arc Testnet v2 (`contracts/deployments/arc-testnet-v2.json`, replaced 2026-12-09) | deployer 0x6908…446B, single key | No: built before this change |
| Arc Testnet v3 (`contracts/deployments/arc-testnet-v3.json`, 2026-12-09, replaced 2026-12-10) | deployer 0xB154…28Be, single key, by decision | Yes (no pause cooldown) |
| Arc Testnet v4 (`contracts/deployments/arc-testnet.json`, 2026-12-10) | deployer 0xB154…28Be, single key, by decision | Yes, with the 7-day pause cooldown |
| Arc Mainnet (`contracts/deployments/arc-mainnet*.json`) | single key | No: built before this change; paused by `script/mainnet-pause.mjs` |

**Arc Mainnet v1** (`contracts/deployments/arc-mainnet.json`): for integration testing only, deprecated, not for real funds. v5 will be deployed fresh after an audit. (Written in English, as the other repository docs are.)
