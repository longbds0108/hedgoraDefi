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

- Chronicle: the feeds on Arc Testnet are listed in `apps/web/lib/price-source.ts`. No official contact with Chronicle exists yet. The outreach draft is [chronicle-outreach.md](chronicle-outreach.md); it has not been sent. Send the feed address, the last `updatedAt`, and the block time.
- Pyth Pro: the relays (`script/pyth-relays.mjs`) write the prices. If a relay is stale, run the relay again with a fresh Pyth Pro update. Do not write a price by hand.
- While a feed is stale, nothing executes on it: that is the design. Do not change `maxOracleAge` (it is capped at 1 hour by the contract's own bound) to unblock it.

## 5. Circle freezes USDC or the contract address

- If Circle freezes the ProtectionManager, the ReserveVault or a user's address, transfers from that address fail. Policies on the frozen address cannot repay.
- Contact Circle: no official contact with Circle exists yet. [owner to fill in: the channel and the account to use, when one is set up]. Give the contract address, the network, and the freeze notice.
- Do not move funds to another address to get around a freeze. Users may be asked to move their own reserve through the app.

## 6. Migration to a new contract (procedure, no helper)

Owner decision (2026-12-22): no function moves a user's funds from one ReserveVault to another. Each user moves their own position:

1. Announce the new manager and the date to users, in the channel the owner chooses: [owner to fill in].
2. The user calls `revokePolicy(id)` on the old ProtectionManager. The whole allocation goes back to the user's free balance, and **protection stops at that moment**.
3. The user calls `ReserveVault.withdraw(token, amount)` on the old vault for the free balance.
4. The user creates a policy on the new manager with the same terms (trigger, target, limits, cooldown, expiry) and deposits the reserve there.

**Warning: between step 2 and step 4 the loan has no protection.** If the loan reaches its trigger in that window, Hedgora does not repay it. Move only when the loan is well above its trigger, and keep steps 2 to 4 as close together as possible.

A migration helper, if one is ever needed, is only built when real users need it. It is a separate contract that the user signs in one transaction, and it is audited on its own. It is not part of v5.

## 7. Keeper operations on Railway (v5, Arc Testnet)

Scope: the v5 keeper on Arc Testnet (chain 5042002). Nothing here changes mainnet.

**2026-12-22 redeploy.** The v5 manager is now `0xD9414Dabe1fFB447cB60449d8D7CeF820e1732a5` ([SOURCES.md](SOURCES.md#v5-redeploy-from-the-current-source-2026-12-22)). The earlier v5 `0x7Bd6DA958c0b0479b1Eac0BCeBA386B0E6eD0109` is superseded, and the keeper refuses it. Its queued changes must not be executed. The keeper service on Railway still runs the image built before this change, so it needs a new build with the new manifest (below).

**Environment the keeper needs on Railway.** Set by the owner in the Railway dashboard. Never write a key or a webhook URL in a repo file, a commit or a log.

| Variable | Value | Note |
|---|---|---|
| `ORACLE_PAIRS` | `0x5B234eFa8e6A9A2De78C123B4db39c147711263C:0x2E4E1017699EecE3251503D4081FC8C52f63B9A9,0x629B6C38b64Edf89b67A1AD23E4054Ca318028D5:0x3b639b5824F9aDD76B5Cbe52d150F4825f3E6Ff7` | Two groups, in priority order: `primary:reference`. Primary = the Pyth relay feed each market prices with (CIRBTC/USD `0x5B23…`, CIRBTC/EUR `0x629B…`). Reference = the Chronicle adapter (USD `0x2E4E…`, EUR `0x3b63…`), not the raw Chronicle feed. Unchanged by the 2026-12-22 redeploy: the Chronicle adapters were reused at the same addresses. Matches the queued sources in `contracts/deployments/arc-testnet-v5.json`. |
| `PROTECTION_MANAGER` | **unset** (recommended), or `0xD9414Dabe1fFB447cB60449d8D7CeF820e1732a5` | Optional. The manager comes from the manifest in the image. If set, it must equal the manifest's manager, or the keeper refuses to start. Railway may still hold the old v4 `0x477f…65b2`: change or delete it **before** the new build starts. The superseded `0x7Bd6…` is refused. |
| `ORACLE_ALERT_AGE_SEC` | `1800` (default) | `oracle-stale` when the primary is older than 30 minutes or unreadable. |
| `ORACLE_ALERT_DEVIATION_BPS` | `200` (default) | `oracle-deviation` when two fresh sources are further apart. |
| `KEEPER_PRIVATE_KEY` | **missing** (owner to set) | The keeper's signing key. Its wallet is `0xeB547BF08F04bcF8911dCCD0989175513a9E0089`. That wallet is **not yet a keeper on v5**: `executeSetKeeper` is queued and executable from 2026-12-23 22:51:14 ICT (15:51:14 UTC), and nothing executes it automatically. Without the key the keeper cannot start. |
| `ALERT_WEBHOOK_URL` | **missing** (owner to set) | Receiver for `oracle-stale`, `oracle-fallback`, `oracle-none`, `oracle-deviation`, `keeper-dead` and the feed-refresher alerts. Without it the alerts are logged only. |

**How to set them on Railway (owner).** Do this in the Railway dashboard, not in a file or a commit:

1. Open the keeper service, then its Variables tab.
2. Set `ORACLE_PAIRS` to the value in the table.
3. Set `KEEPER_PRIVATE_KEY` to the keeper wallet's private key, in the form `0x` followed by 64 hex characters. Copy it from the owner's secure store. Check that the address it controls is `0xeB547BF08F04bcF8911dCCD0989175513a9E0089`. Never paste the key into chat, a repository file, a log or a commit.
4. Set `ALERT_WEBHOOK_URL` to the owner's receiver URL. Treat it as a secret: it lets anyone post into the alert channel.
5. Redeploy or restart the keeper so it reads the new values.

After setting the variables, check the logs for the `oracle` line of each group: `sources`, `inUse`, `agesSec`, `deviationBps`.

**What the keeper does with the sources.** It reads them and alerts. It never changes what executes. `ProtectionManager` decides: it uses the first fresh source in the queued order (primary, then reference), and it rejects a pair that is more than `maxDeviationBps` apart. A stale Chronicle does not block execution.

**Expected state before the sources are executed.** Until `executePriceSources` runs for a market (earliest 2026-12-23 22:51 ICT), the manager still has no active source list. Run the one-command executor after the last queued change is ready, which is **2026-12-23 22:51:22 ICT** (the mock EUR change; the keeper change is ready at 22:51:14 ICT):

```
cd contracts
node script/execute-all-timelocks-testnet.mjs            # plan only, sends nothing
node script/execute-all-timelocks-testnet.mjs --execute  # after 22:51:22 ICT: sends the five transactions in order
```

It executes `executeSetKeeper` first, then the four `executePriceSources`, and reads each effect back. If any item is still waiting, it sends nothing and prints the time it can run. Each item can also be run alone: `execute-set-keeper-testnet.mjs --execute` and `execute-price-sources-testnet.mjs --execute`. Until the keeper change runs, the keeper wallet cannot execute keeper-only policies. The keeper's `oracle` lines are informational for that period.

**Pyth Pro rate limit (HTTP 429).** The feed refresher alerts `pyth-rate-limit` and waits at least 5 minutes between tries. Do not restart it in a loop to retry. Check the quota with a single request first. On 2026-12-22 the owner chose to wait for the quota to reset rather than raise it, so the refresher stays paused until a check succeeds and the owner says so. The refresher is paused by the file `keeper/.feed-refresher-paused` (`node keeper/feed-refresher.mjs on|off`) and stays paused until the owner decides otherwise.

## After the incident

- Write down the timeline, the cause, the users affected and the fix, in `docs/`.
- Update [THREAT_MODEL.md](THREAT_MODEL.md) with a new row and a test that reproduces the cause.
- Run the full test set before any new deploy. A deploy needs the owner's explicit approval.
