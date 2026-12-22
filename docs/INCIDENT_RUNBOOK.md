# Incident runbook

For the project owner and the people on call. It covers what to do first, who to tell and what the contracts do in each case. Read [ADMIN_AND_TRUST.md](ADMIN_AND_TRUST.md) for who can do what.

Placeholders in `[brackets]` are facts the owner fills in. They are not in the repository on purpose.

## What the contracts do and do not do

- **Pause** stops new exposure: new policies, resumes, top-ups and allocation increases. It does **not** stop `executeProtection` (protection keeps running), revoking a policy, or withdrawing a reserve. Each pause ends by itself after 7 days, and on v5 the next pause can start only 30 days after the previous one ended (see ADMIN_AND_TRUST.md). A policy owner can also stop their own policy with `pausePolicy(id)`.
- **No admin path changes a price or takes a user's reserve.** The admin can change the adapters, the oracle age, the keepers and the tip factor, each after 24 hours.
- **Keepers** only execute what `quote()` allows. Policies without `keeperOnly` run without a keeper.

## 1. A bug or an unexpected loss is suspected

1. Pause new exposure: call `pause()` from the admin Safe (or the owner key, until the handover). Check `paused()`.
2. Record the block, the transaction hashes and the policy ids. Do not change the keeper in the middle of this, because the keeper is the only one that executes keeper-only policies.
3. Decide whether an adapter or a price source is at fault. If an adapter: queue its removal (`queueSetAdapter(adapter, false)`) and wait 24 hours; `cancel(opId)` stops a queued change. If a feed: step 4.
4. Tell the users (section 3). Do not promise a repayment you cannot make.
5. Fix it in a new contract version. Do not add a proxy or an upgrade path to an existing contract.

## 2. The keeper is down or the feeds are stale

- The keeper's `/health` returns 503 when its last round is older than `HEALTH_STALE_MS`. The watchdog (`keeper/watchdog.mjs`, run outside the keeper) alerts `keeper-dead` after one hour without a completed round.
- Protection does not run without a keeper for keeper-only policies. Policies without `keeperOnly` can be executed by anyone: a user or a bot can call `executeProtection`.
- Restart the keeper. Check `lastRoundAt` and `consecutiveFailures`. If the RPC is the cause, set `KEEPER_RPC_URLS` to a second endpoint.
- A `oracle-stale` alert (feed older than 30 minutes) means the policy cannot execute on that feed (the contract refuses a stale price). Do not raise `maxOracleAge` to get around it; see step 4.

## 3. Tell the users

- Channel: [owner to fill in: the app banner, the Telegram or Discord channel, the email list].
- Message: what happened, which network, whether funds moved, whether protection is paused, and what the user should do (check their loan, top up, or wait).
- Do not post a transaction hash for a policy that belongs to one user without that user's consent.

## 4. A Chronicle or Pyth Pro feed is stale or wrong

- Chronicle: the feeds on Arc Testnet are listed in `apps/web/lib/price-source.ts`. The contact and the open questions are in [chronicle-outreach.md](chronicle-outreach.md). Send the feed address, the last `updatedAt`, and the block time.
- Pyth Pro: the relays (`script/pyth-relays.mjs`) write the prices. If a relay is stale, run the relay again with a fresh Pyth Pro update. Do not write a price by hand.
- While a feed is stale, nothing executes on it: that is the design. Do not change `maxOracleAge` (it is capped at 1 hour by the contract's own bound) to unblock it.

## 5. Circle freezes USDC or the contract address

- If Circle freezes the ProtectionManager, the ReserveVault or a user's address, transfers from that address fail. Policies on the frozen address cannot repay.
- Contact Circle: [owner to fill in: Circle support channel and the account used]. Give the contract address, the network, and the freeze notice.
- Do not move funds to another address to get around a freeze. Users may be asked to move their own reserve through the app.

## 6. A migration deadline

- If the contracts are replaced, users must move their policies. The migration helper described in the README is not available yet (see THREAT_MODEL.md, residual risks). Until it exists, a user can revoke the policy (`revokePolicy`), withdraw the reserve (`ReserveVault.withdraw`) and create a new policy on the new manager.
- Deadline for users: [owner to fill in: date and time, with the time zone]. Announce it at least [owner to fill in: notice period] before.
- After the deadline the old manager's keeper is stopped. Protection on the old manager stops then; say so in the notice.

## After the incident

- Write down the timeline, the cause, the users affected and the fix, in `docs/`.
- Update [THREAT_MODEL.md](THREAT_MODEL.md) with a new row and a test that reproduces the cause.
- Run the full test set before any new deploy. A deploy needs the owner's explicit approval.
