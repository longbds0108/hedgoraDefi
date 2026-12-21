# Project audit (phase 1, read-only)

Date: 2026-12-21. Scope: repository at `ui-redesign` / `main` (HEAD `1586aa9`), testnet deployment (Arc Testnet, ProtectionManager v4).
Method: read the contracts' access control and pause logic, the keeper and feed refresher, the web read path, the existing
docs (`docs/THREAT_MODEL.md`, `docs/ADMIN_AND_TRUST.md`, `docs/STATIC_ANALYSIS.md`), and the live state of the testnet
feed. Nothing was changed, deployed, committed or sent on chain in this phase.

Severity: **Critical** (funds or protection can fail silently for users), **High** (a demo or a mainnet decision depends on it),
**Medium** (correctness or trust gap with a clear fix), **Low** (documentation or hygiene). The P0/P1/P2 roadmap is in
`IMPROVEMENT_ROADMAP.md` (not yet written).

## 1. Live state (checked 2026-12-21 07:20 UTC)

| Item | Value | Evidence |
|---|---|---|
| cirBTC/USD feed `0x5B23…263C` | 46,091.39, last update 3 days 14 h ago (round 1228) | `eth_call latestRoundData` on Arc Testnet |
| cirBTC/EUR feed `0x629B…28D5` | 43,113.13, same age (round 1221) | same |
| Pyth Pro (token in `keeper/.env`) | HTTP 429 `/v1/latest_price is rate limited` | one request, 2026-12-21 |
| Protection on testnet | paused for every loan: the contract refuses repayments when the price is over 1 h old | `apps/web` shows "The BTC price is out of date… Nothing to do" on every protection page (checked 2026-12-18) |

Consequence: the automatic repayment, the headline feature, is not working on testnet at the time of this audit. The
outage began on 2026-12-17 at about 14:34–14:54 UTC.

## 2. Findings

### Critical / High (P0)

**F-01 Feed outage was not detected by any alert (High, operational).**
`keeper/feed-refresher.mjs` contains no alert code: `grep -i alert` returns 0 lines. The keeper (`keeper/keeper.mjs`) does send
alerts to `ALERT_WEBHOOK_URL` (low gas, round failure), but the refresher's failures (`price source failed`,
`feed update failed`) only go to the log. No alert was sent; the stale state showed only when someone opened the app, and the feed is still stale 3.7 days later.
Fix: send an alert when a feed is older than 30 min, or when the refresher fails N passes in a row, through the same
webhook. Scope: `keeper/` only, no contract change.

**Status (2026-12-21): done locally, not committed.** `keeper/feed-refresher.mjs` sends `feed-stale` and `price-source` alerts to `ALERT_WEBHOOK_URL`; checked by section 9 of `keeper/test/feed-refresher-e2e.mjs` (2 feeds and 1 source raised once each, resolved once each). `npm test` in `keeper/`: 38 unit tests and all e2e checks pass.

**F-02 The testnet price source is rate-limited and has no fallback (High, product decision).**
Pyth Pro has refused every request since 2026-12-17, about 3.7 days, far longer than a per-minute limit. The likeliest
cause is a daily or monthly quota of the project's Pyth Pro account. The code cannot fix this: it only avoids spending
requests (the change of commit `1586aa9`, which cut the request rate from about 2,880 to about 144 a day in a flat market).
Options for the owner: check or raise the Pyth Pro quota, or switch the testnet feeds to Coinbase (2 relay-release transactions
plus a Railway variable change). Not decided; nothing was sent.

**F-03 The web app reads Arc through one RPC endpoint (High, reliability).**
`apps/web/lib/hedgora.ts:27` and `apps/web/lib/network.ts:40` use `http(undefined, …)`, which is one default URL with
retries. Browser console on `/activity` (mobile, 2026-12-18) showed `429` from `rpc.testnet.arc.io`. The keeper already
supports several URLs (`KEEPER_RPC_URLS`); the web app does not. Fix: a fallback transport over two or more URLs.
Before this is done, the second endpoint must be confirmed in Arc's documentation (not yet checked).

**Status (2026-12-21): done locally, not committed.** The Arc docs list three testnet endpoints besides Circle's: `rpc.drpc`, `rpc.blockdaemon` and `rpc.quicknode` on `testnet.arc.io`. All four answered `eth_chainId` 0x4cef52 (5042002) on 2026-12-21. `apps/web/lib/rpc-transport.ts` tries them in order for testnet reads (`network.ts`, `hedgora.ts`); mainnet keeps one endpoint, its backups are not checked. `apps/web/tests/rpc-transport.test.ts` (4 tests, local servers) checks the hand-over; `npm test` in `apps/web`: 105 of 105 pass; `tsc --noEmit` passes.

### Medium (P1)

**F-04 `updatePolicy` is not blocked by pause (Medium, contract).**
`contracts/src/ProtectionManager.sol:455`: `updatePolicy` has no `whenNotPaused`, while `createPolicy`, `topUpPolicy`,
`increaseAllocation` and `resumePolicy` do. Execution is not blocked by pause either (by design). So during an admin pause an
owner can raise `maxPerExecution` or the daily limit of an existing policy, which is new exposure in the sense the pause
is meant to stop. Decision needed: block increases during pause, or document the choice. Any change needs a new contract
version and the deploy gate.

**F-05 The pause residual risk is described differently in the docs and the code (Medium, documentation and trust).** *Status (2026-12-21): `docs/THREAT_MODEL.md` corrected to the code (7-day cycle); the cited test name did not exist in the repo and was replaced by `test_Pause_NeedsCooldownAfterUnpause`.*
`docs/THREAT_MODEL.md` (Residual risks) says the admin can pause "again at once (after `unpause()` or when a pause ends)".
The code says otherwise: `pause()` requires `block.timestamp >= pausedUntil + PAUSE_COOLDOWN` (`ProtectionManager.sol:317–335`,
7 days each), and `unpause()` sets `pausedUntil = now`, so the next pause is also 7 days away. The honest description is
"a pause of 7 days, then 7 days of no pause, repeatable": the admin can keep new exposure blocked about half of the time,
indefinitely. The test named `test_Pause_CanFollowAnotherWithoutGap_KnownLimit` was not read in this phase; check it
before changing the doc.

**F-06 Single-key admin on testnet, Safe handover not yet done (Medium, mainnet blocker).**
By decision, the deployer `0xB154…28Be` owns v3 and v4. `contracts/script/safe-handover.mjs` exists; no mainnet owner
is a multisig yet (`docs/ADMIN_AND_TRUST.md`).

**F-07 Frontend and keeper test counts in the docs are out of date (Low→Medium, trust in the evidence).**
`README.md` line 66 says `apps/web/tests/*.test.ts`, 92 tests; the last recorded run (commit `1884209`) was 101. `HANDOFF.md`
line 215 still gives the keeper counts before the refresher change. Re-run and update from the command output, not by hand.

### Low (P2)

**F-08 Aave V4 freshness feeds are chosen at registration, not read from the Spoke** (`docs/THREAT_MODEL.md`, residual
risk). A trust assumption on the registrar; document it on the mainnet checklist.

**F-09 Slither results are from v4 (2026-12-10).** The report lists 26 results, 0 Medium or High. It must be re-run after
any contract change.

**F-10 Mainnet is read-only in the app, with v1 contracts** (README status line). Expected by the owner; listed only so
that a mainnet claim does not go beyond it.

## 3. What is already solid (checked, not re-tested in this phase)

- `ProtectionManager`: admin functions are `onlyOwner`; adapter and oracle-age changes go through a 24 h queue; the oracle age
  is capped at 1 day (`MAX_ORACLE_AGE_CAP`); `executeProtection` and `executeProtectionWithPrice` are `nonReentrant`.
- `executeProtection` takes `expectedVersion`, so an owner's edit after a quote cannot be front-run (threat T4).
- The keeper and the feed refresher sign only with their own keys, refuse to start when the key does not own the feed, and
  handle nonce conflicts (`keeper/test/e2e.mjs`, `keeper/test/feed-refresher-e2e.mjs`: 29 + 45 checks, run on
  2026-12-18 with `npm test` in `keeper/`, all passing).
- The web app: wrong network blocks reads and shows the switch action; deposit and withdraw dialogs validate amounts;
  the Change dialog shows the on-chain limits; a 0.01 USDC deposit and withdraw both confirmed on chain (2026-12-18).
  No page showed a JavaScript error in the run of 2026-12-18.

## 4. Not done in this phase

- Competitor research (≥ 5 products), market research, economic analysis.
- Benchmarks (200–500 runs), stress and historical replay tests. These send transactions on Arc Testnet and need a live feed
  (F-02) and funds in the test wallet; the feed is stale now.
- Fixes. F-01 and F-03 can be done in `keeper/` and `apps/web/lib/` without changing business logic; F-04 and F-05 need the
  contract deploy gate.
- Mainnet readiness sign-off. It is not claimed.

## 5. Owner decisions needed

1. Feed source for testnet: Pyth Pro quota (check the account), or Coinbase (2 relay transactions and a Railway variable).
2. F-04: block owner limit increases during pause, in a new contract version (deploy gate), or keep and document.
3. Approve running the 200–500 Arc Testnet benchmark once the feed is live: about 0.005–0.01 USDC gas per run, and it moves the test feed.
