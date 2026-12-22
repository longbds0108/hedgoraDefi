# Hedgora keeper

A small Node service that watches every Hedgora policy and calls `executeProtection(id)` when the contract's own `quote(id)` says the policy is executable.

The keeper only picks the moment. The contract re-checks everything on each call: policy status, expiry, cooldown, oracle freshness, the trigger, and the allocation, per-execution and daily limits. The contract also fixes the amount and pays only the position's own debt.

Execution is permissionless: anyone may run this keeper, so a policy keeps working if the Hedgora keeper is down. A policy that opted into `keeperOnly` is skipped unless the admin allowlisted this address with `setKeeper`. A policy may pay the caller a small tip (at most 0.5 % of the repayment, capped by the policy's `tipMax`), taken from its own allocation and counted in every limit, and paid only after the repayment is verified. The keeper logs it as `tipEarned`.

> Arc Testnet only. The contracts are unaudited. The keeper refuses any other chain unless `ALLOW_NON_TESTNET=yes` is set, and that should only happen for an audited deployment.

## Run

```bash
cd keeper
npm install
cp .env.example .env      # then set KEEPER_PRIVATE_KEY (this file is git-ignored)

npm run dry               # read-only report, no key needed
npm run once              # one round, then exit (exit code 1 if an execution failed)
npm start                 # subscribe to Arc blocks; 1 s polling fallback
```

Logs are JSON lines: one `round` per new block (batch quote of every active policy), `executed` (tx, repaid amount, HF before and after), and alerts for failed rounds, low gas, and stale prices.

## Run 24/7 in the cloud

The keeper is a background worker: it needs no domain and no open port, only the environment variables below. Set `KEEPER_PRIVATE_KEY` in the host's secret settings, never in the repository.

**Railway** ([railway.com](https://railway.com))
1. New Project → Deploy from GitHub repo → pick this repository.
2. Service → Settings → Root Directory: `keeper`. Railway builds the `Dockerfile` in that folder.
3. Variables (names only; values go in Railway's Variables tab, never in the repository):

   | Name | Value | Secret |
   |---|---|---|
   | `KEEPER_PRIVATE_KEY` | the keeper wallet's key | yes |
   | `PROTECTION_MANAGER` | leave unset: the manager comes from `deployments/arc-testnet-v5.json` in the image. If set, it must equal that manifest; v1 and v4 are refused | no |
   | `REFRESH_MOCK_FEEDS` | empty: the mock feeds belong to a separate feed-owner wallet, not the keeper | no |
   | `ALERT_WEBHOOK_URL` | the alert receiver's URL (it carries a token); Discord, Slack or generic | no |
   | `ALERT_FORMAT` | `generic` (default), `slack`, `discord`, or `telegram` | no |
   | `ALERT_TELEGRAM_BOT_TOKEN`, `ALERT_TELEGRAM_CHAT_ID` | for `telegram` instead of the webhook URL | no |
   | `ALERT_MIN_INTERVAL_MS` | optional, default `60000` | no |

   The image carries `deployments/arc-testnet-v5.json` (copied by `npm run sync:deployment` after the v5 deploy, then rebuild). The keeper refuses to start without a v5 manifest, and refuses v1 (`0x9E9E…dCe8`) and v4. It logs `keeper started` with `chainId`, `manager` and `deployment` on every start. Do not set `HEALTH_PORT` on Railway: the service has no inbound port.
4. Deploy. The JSON log lines appear under Deployments → Logs.

Deploy from the CLI (from `keeper/`, a linked Railway project): `railway up --detach`.

**Pushes to `main` also deploy the keeper**: the Railway service is connected to this repository. A push that changes `keeper/` ships to the testnet keeper, so check `railway logs` for `round failed` after every push.

**Render** ([render.com](https://render.com))
1. New → Background Worker → connect this repository.
2. Root Directory: `keeper`; Runtime: Docker (or Node with build `npm ci` and start `node keeper.mjs`).
3. Environment: same variables as above. Deploy.

**Any server with Docker**
```bash
cd keeper
docker build -t hedgora-keeper .
docker run -d --name hedgora-keeper --restart unless-stopped --env-file .env hedgora-keeper
docker logs -f hedgora-keeper
```

After it starts, check for the `keeper started` line (chainId 5042002 and the v2 manager), then `watching Arc new blocks over WebSocket` and `round` JSON lines. If WebSocket is unavailable, the keeper reports and uses 1 s polling. In the app, the mock feed age on Positions should stay under 30 minutes.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `KEEPER_PRIVATE_KEY` | none | Key of the wallet that sends executions (any address; allowlisted only matters for keeperOnly policies). Not needed for `--dry-run`. |
| `ARC_RPC_URL` | `https://rpc.testnet.arc.io` | RPC endpoint |
| `KEEPER_RPC_URLS` | empty | Optional comma-separated HTTP RPC URLs, tried in order (replaces `ARC_RPC_URL` for HTTP when set). Reads use viem's fallback transport: on an error the next URL answers. A signed transaction that fails on a network error is re-sent, with the same bytes, through the next URL, so a failover can never become a second transaction. Logs show only the hosts. Empty: one URL, exactly as before. Not set on the Railway keeper |
| `PROTECTION_MANAGER` | leave unset, or the v5 manager `0xD9414Dabe1fFB447cB60449d8D7CeF820e1732a5` (redeployed 2026-12-22) | Manager address; if set, must equal the manifest. v4 and the superseded v5 `0x7Bd6…` are refused |
| `ARC_WS_URL` | derived from `ARC_RPC_URL` | WebSocket endpoint for new-block subscriptions |
| `INTERVAL_MS` | `1000` | Polling fallback interval; normal mode subscribes to blocks |
| `ROUND_MIN_INTERVAL_MS` | `2000` | Minimum time between rounds. Blocks that arrive during the wait are skipped; the next round reads the newest block. Arc's public RPC refuses bursts of reads (about 10 to 20 `eth_call` a second) |
| `MAX_TX_PER_ROUND` | `5` | Upper bound on transactions per round |
| `MIN_GAS_USDC` | `0.5` | Warn when the keeper's USDC (gas) balance falls below this |
| `DEPLOYMENT_MANIFEST` | `deployments/arc-testnet-v5.json` | The v5 manifest the manager address comes from. Any other version is refused |
| `ALERT_WEBHOOK_URL` | empty | Optional webhook for alerts: `rpc-errors` (after `RPC_ERROR_ALERT_AFTER` failed rounds in a row), `revert-streak` (after `REVERT_ALERT_AFTER` failed executions in a row), `low-gas`, `stale-price`. `generic` and `slack` send `text` plus fields; `discord` sends `content`; the URL is never logged |
| `ALERT_FORMAT` | `generic` | `generic`, `slack`, `discord`, or `telegram` (needs the two Telegram variables below) |
| `ALERT_TELEGRAM_BOT_TOKEN` / `ALERT_TELEGRAM_CHAT_ID` | empty | Telegram bot alerts through sendMessage. The token is redacted from any error text |
| `RPC_ERROR_ALERT_AFTER` | `5` | Alert after this many failed rounds in a row |
| `REVERT_ALERT_AFTER` | `3` | Alert after this many failed executions in a row |
| `ALERT_MIN_INTERVAL_MS` | `60000` | Per-alert-key webhook rate limit |
| `HEALTH_STALE_MS` | `5000` | `/health` returns 503 if no successful block round is recent |
| `REFRESH_MOCK_FEEDS` | empty | Testnet only, see below |
| `MOCK_PRICE_SOURCE` | empty | Set to `coinbase` to publish public spot prices for the mock feeds listed in `MOCK_PRICE_PAIRS`. Testnet only, see below |
| `MOCK_PRICE_PAIRS` | empty | Comma list `feed=[source:]BASE-QUOTE`. Source `coinbase` (default, spot, any quote) or `hyperliquid` (BTC perp mid, USD quote only). Example: `0xE7…=hyperliquid:BTC-USD,0x7a4b…=coinbase:BTC-EUR` |
| `PRICE_SOURCE_BASE_URL` | `https://api.coinbase.com` | Public price endpoint base URL |
| `STORK_API_KEY` | empty | Stork REST API key. With it, a policy skipped for `StalePrice` on a Stork-priced market is executed with `executeProtectionWithPrice`, pushing a fresh signed price in the same transaction. Secret: host settings only. |
| `STORK_ADAPTERS` | empty | Comma list `adapter:ASSET` (e.g. `0x…:BTCUSD`) of lending adapters priced by Stork |
| `ORACLE_PAIRS` | empty | Comma list of groups; each group is 1 to 3 addresses separated by `:`, in the contract's priority order: primary (the Pyth Pro relay feed), then Chainlink (the fallback, once a verified address exists), then the **ChroniclePriceAdapter** (the adapter address, not the raw Chronicle feed, which refuses non-whitelisted callers with `NotTolled`). Read and alert only; execution does not depend on it. Alerts: `oracle-stale` (primary older than `ORACLE_ALERT_AGE_SEC`), `oracle-fallback` (a fallback is in use), `oracle-none` (no source fresh), `oracle-deviation` (two fresh sources more than `ORACLE_ALERT_DEVIATION_BPS` apart). |
| `ORACLE_ALERT_AGE_SEC` | `1800` | Alert `oracle-stale` when a feed is older than this (30 minutes) |
| `STORK_REST_URL` | `https://rest.jp.stork-oracle.network` | Stork REST endpoint |
| `STORK_FEE_WEI` | `1` | Value sent per update (Stork's on-chain fee on Arc is 1 wei) |
| `RECEIPT_TIMEOUT_MS` | `60000` | How long to wait for a receipt before logging the execution as failed |
| `HEALTH_PORT` | empty | Serve `GET /health` as JSON: `ok`, `chainId`, `manager`, `deployment`, `lastBlock`, `policiesTracked`, `lastSuccessAt`, `lastExecution`, `consecutiveFailures`, `consecutiveReverts`. 503 when stale or rounds fail. Any other path is 404 |
| `KEEPER_ADDRESS` | empty | Dry-run only: report the gas balance of this address without a key |

No Stork-priced market is deployed on Arc Testnet (no API key; see `docs/SOURCES.md`), so the Stork variables stay empty. Pyth Pro replaced Stork as the testnet price source on 2026-12-10 ("Pyth Pro source" below).

### Feed refresher: live BTC price on the testnet feeds

No oracle publishes a live, public, keyless BTC/USD or EUR/USD price on Arc Testnet (checked 2026-12-10, `docs/SOURCES.md`).
`feed-refresher.mjs` keeps Hedgora's two mock feeds on the live price instead. It signs with the **feed owner**
(`FEED_OWNER_PRIVATE_KEY`), never with the keeper key:

| Feed | Source (public, no key) |
|---|---|
| cirBTC/USD `0x5B234eFa8e6A9A2De78C123B4db39c147711263C` | Coinbase `BTC-USD` spot |
| cirBTC/EUR `0x629B6C38b64Edf89b67A1AD23E4054Ca318028D5` | Coinbase `BTC-USD` ÷ `EUR-USD` spot |

A feed is updated only when the live price moved more than `FEED_DEVIATION_BPS` basis points (default 10 = 0.1 %; the Railway
service uses 50 = 0.5 % since 2026-12-10) or the feed is 10 minutes old
(`FEED_MAX_AGE_SEC=600`); the contract treats a price older than 1 hour as stale. It checks every 30 s
(`FEED_INTERVAL_MS`) and logs one `price check` line per pass. Nothing is sent, and a log line says why, when:
- the price source fails (`price source failed`);
- a reading is more than 20 % away from the last accepted reading of the past 10 minutes (`price reading looks
  abnormal`); a lasting new level is accepted once that window has passed;
- one update would move the feed more than 50 %;
- the feed owner cannot pay for one transaction (`feed owner cannot pay for one transaction`, an error). Under 1 USDC it
  still sends and warns `feed owner low on gas`.

Alerts go to `ALERT_WEBHOOK_URL`, the same receiver as the keeper's (JSON with `text`, `type`, `key`, `state`, `at`). One
message when a problem starts and one when it ends, never one per pass:
- `feed-stale` for a feed older than `FEED_STALE_ALERT_SEC` (default 1800 s), not reported while the refresher is paused on purpose;
- `price-source` after 3 failed passes in a row (Coinbase or Pyth Pro), resolved at the next success.

Without `ALERT_WEBHOOK_URL` nothing is sent; the start line says `alerts: none`.

Each transaction is signed once with gas = estimate + 20 %; on an RPC error the same signed bytes are sent once more
(through the second `KEEPER_RPC_URLS` entry when there is one), so a retry never becomes a second update.

```bash
node --env-file-if-exists=.env feed-refresher.mjs status   # feeds, live prices, whether it is paused (no key needed)
node --env-file-if-exists=.env feed-refresher.mjs once     # one pass
node --env-file-if-exists=.env feed-refresher.mjs          # loop
node feed-refresher.mjs off    # pause (local): creates keeper/.feed-refresher-paused; nothing is sent until `on`
node feed-refresher.mjs on
```

### Pyth Pro source

With `MOCK_PRICE_SOURCE=pyth-pro` the refresher relays prices signed by Pyth Pro instead of posting Coinbase prices
itself. Each feed is then owned by a `PythProFeedRelay` (`contracts/src/oracles/PythProFeedRelay.sol`), which checks the
signature with the Pyth Pro verifier on Arc in the same transaction (`docs/SOURCES.md`, "Pyth Pro relay"):

| Feed | Pyth Pro feeds |
|---|---|
| cirBTC/USD | Crypto.BTC/USD (1) |
| cirBTC/EUR | Crypto.BTC/USD (1) ÷ FX.EUR/USD (327) |

Pyth Pro limits the number of requests, so each pass (30 s) watches the free Coinbase price and asks Pyth Pro only when a
feed is due: the watched price moved more than `FEED_DEVIATION_BPS`, or the feed is `FEED_MAX_AGE_SEC` old. That is 144
requests a day in a flat market, more when the price moves, instead of 2,880. The Coinbase price only decides *when* to
ask; it is never written on chain. If it cannot be read, the age of the feeds still counts.

One signed update holds both feeds (`POST /v1/latest_price`, EVM format) and is decoded locally with the relay's own
maths, so the deviation, maximum age and 50 % checks compare against exactly the price that would land. The
abnormal-reading check compares it with the watched Coinbase price of the same pass. The transaction is `relay(update)` on the relay; it still pays gas from the
`FEED_OWNER_PRIVATE_KEY` wallet, though any wallet could relay. Extra cases:
- EUR/USD missing, or older than the relay's `maxQuoteAge` (3 days; the FX market closes on weekends and holidays):
  the EUR feed waits (`EUR/USD quote missing or too old (FX market closed); nothing sent`), the USD feed still moves;
- Pyth Pro refuses (`price source failed; nothing sent`, for example HTTP 429): it is left alone for `PYTH_RETRY_SEC`
  (60 s), then twice as long after each further refusal, up to 15 minutes; a longer `Retry-After` wins, up to one hour.
  `nextTryInSec` is in the log line, and the passes in between log `waiting`;
- a request did not lead to an update (Pyth Pro is still under the threshold, no EUR/USD quote, abnormal reading, no
  gas): the feed does not ask again for the same reason for 5 minutes, unless the price moves on by 0.1 %;
- the combined request fails for another reason than the token or the rate limit: BTC/USD is fetched alone;
- the relay found nothing newer to write: `relay skipped: the update was not newer than the last one`;
- at start it refuses to run when a relay does not write the feed it is paired with, or does not own it.

Extra variables: `PYTH_PRO_TOKEN` (secret, never logged); optional `PYTH_RETRY_SEC`, `PYTH_RELAY_USD`, `PYTH_RELAY_EUR` (default:
`pythProRelays` in `contracts/deployments/arc-testnet.json`, else the relays deployed on 2026-12-10, USD
`0x468998A279834cfE5c60133e471C29C4663001A9` and EUR `0xd4c2dCA97F4Ee6363783Fbc201B79D7a7Dae46D2`).

The relays are managed with `contracts/script/pyth-relays.mjs`. `status` and `check` only read; `deploy`, `release`
and `restore` send nothing without `--send`:
```bash
cd contracts
node --env-file=../keeper/.env script/pyth-relays.mjs check            # live update verified by the Pyth Pro contract (eth_call)
node --env-file=../keeper/.env script/pyth-relays.mjs deploy --send    # deploy relays, feeds -> relays, first relayed price
node --env-file=../keeper/.env script/pyth-relays.mjs release --send   # before a proof run: feeds back to the feed owner
node --env-file=../keeper/.env script/pyth-relays.mjs restore --send   # after it: feeds back to the relays
```
While a feed is released the refresher refuses to start (and a running one logs failed relays), so pause it as for
any proof run.

Proof and benchmark runs move the price on purpose, so the refresher must be paused before them and resumed afterwards
(on Railway: `FEED_REFRESHER_PAUSED=true`, below). It ran on the project owner's machine on 2026-12-10 until 07:25 UTC
(transactions in `docs/TESTNET_EVIDENCE.md`); since then it runs on Railway. Run only one copy: two copies with the same
key compete for nonces. A local run after that date starts paused (the pause file was left in place).

### Feed refresher on Railway

Since 2026-12-10 the refresher runs 24/7 as its own Railway service, **`feed-refresher`**, in the same project as the
keeper service (`hedgoraDefi`). Both services build the same image from this folder:

| | Keeper service (`hedgoraDefi`) | `feed-refresher` service |
|---|---|---|
| Source | GitHub `longbds0108/hedgoraDefi`, branch `main`, deploys on every push | the same |
| Build | root directory `keeper`, `Dockerfile` | root directory `keeper`, Dockerfile `/keeper/Dockerfile` |
| Start | image `CMD`: `node start.mjs` | the same; `start.mjs` reads `HEDGORA_ROLE` |
| Signs with | `KEEPER_PRIVATE_KEY` (keeper `0xeB54…0089`) | `FEED_OWNER_PRIVATE_KEY` (feed owner `0x0B95…4c4`) |
| Restart | on failure, 10 retries | the same |

`start.mjs` runs `keeper.mjs` when `HEDGORA_ROLE` is unset or `keeper`, and `feed-refresher.mjs` when it is
`feed-refresher`; any other value stops at start. The keeper service sets nothing new.

Variables of the `feed-refresher` service (names only; values live in Railway):
- `HEDGORA_ROLE=feed-refresher`
- `FEED_OWNER_PRIVATE_KEY` (secret; the feed-owner key, never the keeper key)
- `ARC_RPC_URL` (the keeper uses the same default, `https://rpc.testnet.arc.io`); `KEEPER_RPC_URLS` optional
- `MOCK_PRICE_SOURCE=coinbase` (or `pyth-pro` with `PYTH_PRO_TOKEN`, `PYTH_RELAY_USD`, `PYTH_RELAY_EUR`; see "Pyth Pro source")
- `FEED_DEVIATION_BPS=50` (0.5 %; a whole number from 1 to 1999, anything else stops the service at start; the older
  name `FEED_MIN_MOVE_BPS` is still read when `FEED_DEVIATION_BPS` is not set)
- optional: `FEED_REFRESHER_PAUSED`, `FEED_MAX_AGE_SEC`, `FEED_INTERVAL_MS`, `ALERT_WEBHOOK_URL`, `FEED_STALE_ALERT_SEC`; no `HEALTH_PORT`

How it was set up, all with the Railway CLI (no dashboard step):
```bash
railway add --service feed-refresher                       # empty service, no source yet, so nothing deploys
grep '^FEED_OWNER_PRIVATE_KEY=' .env | cut -d= -f2- | railway variable set FEED_OWNER_PRIVATE_KEY --stdin --service feed-refresher --skip-deploys
railway variable set HEDGORA_ROLE=feed-refresher --service feed-refresher --skip-deploys   # and MOCK_PRICE_SOURCE, ARC_RPC_URL
railway api 'mutation($sid: String!, $eid: String, $input: ServiceInstanceUpdateInput!) { serviceInstanceUpdate(serviceId: $sid, environmentId: $eid, input: $input) }' \
  --raw-var sid=<service id> --raw-var eid=<environment id> \
  --var 'input={"rootDirectory":"keeper","dockerfilePath":"/keeper/Dockerfile","restartPolicyType":"ON_FAILURE","restartPolicyMaxRetries":10,"numReplicas":1}'
railway service source connect --repo longbds0108/hedgoraDefi --branch main --service feed-refresher   # first deploy
```

**Pause and resume** (before and after a proof or benchmark):
```bash
railway variable set FEED_REFRESHER_PAUSED=true --service feed-refresher    # redeploys; logs "due but paused; nothing sent"
railway variable delete FEED_REFRESHER_PAUSED --service feed-refresher      # or set it to false
```
Stopping the service's deployment also works; a later push or redeploy starts it again.

**Logs.** `railway logs --service feed-refresher`: a `feed refresher started` line (feed owner, both feeds, source,
0.5 % (FEED_DEVIATION_BPS=50), 10 min), one `price check` line per pass, and `feed updated` with the transaction for each update.

**Gas.** Fund the feed-owner wallet with USDC on Arc Testnet (for example from the Circle faucet). One update used
40,453 gas at 25 gwei, 0.00101 USDC (2026-12-10). On 2026-12-10 the two feeds needed 37 updates an hour over 1.3 hours on
the local copy, and 55 an hour in the first 14 minutes on Railway (0.9 to 1.3 USDC a day); with a quiet price the
10-minute refresh alone is 12 an hour (about 0.3 USDC a day).
Below about 0.0012 USDC (one transaction with its gas limit) nothing can be sent: the feeds go stale after an hour and
the keeper then skips every policy (`StalePrice`). Never give the keeper the feed-owner key, or the reverse.

### Mock price feeds (testnet), keeper-side option

The testnet market uses mock price feeds that go stale after `maxOracleAge` (1 hour). While a price is stale the contract skips the policy (`StalePrice`). With `REFRESH_MOCK_FEEDS` set, the keeper refreshes each feed once half of that age has passed. By default it re-posts the **unchanged** price, so the mock stays at its last value (80,000 USD for cirBTC/USD on the current deployment, verified on chain). With `MOCK_PRICE_SOURCE=coinbase` and `MOCK_PRICE_PAIRS` (for example `0xE7…=BTC-USD,0x7a4b…=BTC-EUR`), the refresh publishes the public price named for that feed instead: Coinbase spot or the Hyperliquid BTC mid (USD only, Hyperliquid has no EUR quote). Neither needs an API key. `HYPERLIQUID_API_URL` (default `https://api.hyperliquid.xyz`) sets the Hyperliquid endpoint. A refresh that moves the price by more than 50 % is refused, and a failed price read publishes nothing, so the feed then goes stale. This only works when the keeper wallet owns the feeds. Leave the variable empty with real oracles.

## Logs

One JSON object per line. Messages are stable so a log drain can alert on them:

| `msg` | Level | Fields |
|---|---|---|
| `round` | info | `block`, `blockTime`, `skips` (count per skip reason), `live` (id, skip, hf, debt, `priceAgeSec` per live policy), `executable`, `feeds` (price, `ageSec`, `stale`), `gasUsdc`, `lastSuccessAt`, `ms` |
| `execution sent` / `executed` | info | policy id, tx hash, nonce; then block, sender, repaid, debt and HF before/after |
| `policy no longer executable at send time; nothing sent` | info | the simulation just before signing found a new skip reason (another keeper, the owner, a price move) |
| `execution failed` | warn | tx hash if one was sent, decoded revert and skip reason |
| `round failed` | warn, error from the 4th in a row | `consecutiveFailures`, `lastSuccessAt` |
| `recovered` | info | number of failed rounds before this one |
| `keeper gas balance is low` | warn | balance and threshold |
| `price feed is stale; policies on it cannot execute` | warn | feed and age |
| `mock feed refreshed` | info | `source: "mock-feed-refresh"`, kept apart from any real price source |

## Safety of retries

Each transaction is simulated, signed once, and the same signed bytes are re-sent on a transient RPC error (`method not
supported`, timeout, 5xx). A retry can therefore never become a second transaction. With `KEEPER_RPC_URLS`, the first
re-send goes through the next URL at once; after the last URL it starts again from the first, with a pause. Each round starts again from chain state,
so a restart needs no local state. The gas limit is the estimate + 20 %: a bare estimate can fall a few hundred gas short of
what an execution needs (an execution on anvil reverted at exactly its 306,006 limit).

## Running more than one keeper

Several processes may run with the same key, on purpose (redundancy) or not (an old deployment, a second environment, a
local copy). On Arc Testnet in December 2026 a keeper instance outside Railway did use the testnet keeper key. This is
safe for funds and for the repayment amounts, because the contract, not the keeper, decides whether a policy runs and how
much it repays, and each instance simulates before it sends. What overlapping instances cause is wasted work:

- **Lost race, one block apart.** Both quote the same block; the later transaction reverts on chain (`NotExecutable`,
  usually `AboveTrigger`) and pays its gas. Logged as warn: `another executor executed this policy first; this transaction
  reverted`.
- **Same nonce.** With one key the instances compete for nonces. When the node answers `nonce too low`,
  `replacement transaction underpriced` or similar, the keeper does not retry in a loop: it waits until that nonce is
  mined, then reads chain state. If any sender executed the policy since the quoted block, or `quote()` no longer allows
  it, nothing more is sent (`policy no longer executable at send time; nothing sent`, reason `ExecutedByAnother`, level
  warn). Otherwise it simulates again and sends once with a fresh pending nonce; a second conflict ends the attempt until
  the next round. Identical signed bytes from two instances are simply the same transaction (`already known`).
- **What to look for in the logs.** `nonce conflict: another sender with this key used the nonce` (warn) and transactions
  from the keeper address that no instance logged as `execution sent`.

Proofs that depend on the keeper not acting must not rely on "the keeper was stopped": the permissionless proof of
2026-12-10 took the keeper wallet's gas away for its duration (`bench/keeper-gas.mjs`), so the keeper could not send at all.
Tested in `test/e2e.mjs` scenario 18.


## Tests

`npm test` starts a local anvil chain (Foundry), deploys the contracts from `../contracts/out` (`forge build` first) and
runs the keeper as a child process: dry-run, `--once`, cooldown, two keepers in one block, daily limit, an RPC outage with
recovery, a restart, a non-allowlisted key skipping a keeperOnly policy, a lost send response, and a non-allowlisted
executor earning the capped tip on an open policy, a Stork price update fetched from a local stand-in for the Stork REST API and verified on chain, alert webhook delivery (low gas, round failure, URL never logged), and a refused WebSocket falling back to polling, a refusal to start with the deprecated v1 manager, rounds throttled to one per `ROUND_MIN_INTERVAL_MS` with block numbers that only increase, an owner edit pending during execution (`VersionChanged`), and several instances sharing one key (nonce conflicts, no re-send after another execution, two processes repaying once), and `KEEPER_RPC_URLS` with one dead and one live URL (reads fall back, the same signed transaction goes through the live URL). The e2e script prints one `PASS` line per check (29); the unit tests (18) cover the price sources, the feed refresher's thresholds and EUR price, and the RPC URL list.

## Price-drop benchmark

See [`../bench/README.md`](../bench/README.md). It uses prepared, funded Arc Testnet policies and owner-controlled mock feeds. The driver writes receipt evidence to `bench/results/<date>/runs.csv`; `bench/summary.mjs` derives the Markdown summary. Keep the keeper active for the 12 automatic cases. For the 5 permissionless cases no keeper may send: stop every instance, or take the keeper wallet's gas for the duration (`bench/keeper-gas.mjs`, as on 2026-12-10); the driver starts a separate executor for each case and checks the keeper's nonce and balance around every run. Live runs require testnet keys and prepared policies; do not use production keys or real oracles.

## Operating notes

- Use a dedicated keeper wallet that holds only gas money. For keeperOnly policies the admin allowlists it with `setKeeper(address, true)` and removes an old one with `setKeeper(old, false)`. On the current testnet deployment the keeper is `0xeB547BF08F04bcF8911dCCD0989175513a9E0089`; the mock price feeds belong to a separate feed-owner wallet.
- Run more than one keeper for redundancy, preferably with different keys. When two send in the same block, the contract executes only the first; the second either sees the new state in its pre-send simulation and sends nothing, or reverts on-chain and pays a little gas. With the same key see [Running more than one keeper](#running-more-than-one-keeper).
- The app cannot see whether a keeper is running, so it never shows the keeper as "running". Add your own uptime monitoring before relying on it: alert when no `round` line arrives for a minute, on `round failed` at level error, and on `keeper gas balance is low`; or poll `/health` with `HEALTH_PORT` set.

## Several instances, indexing and the watchdog

- `INDEX_FROM_BLOCK` (default 0): the block the policy index starts from. Policies are found from `PolicyCreated` events, in chunks of 5,000 blocks; a failed chunk is retried on the next round.
- `KEEPER_SHARD_INDEX` and `KEEPER_SHARD_COUNT` (default 0 of 1): instance *i* of *n* sends only for policy ids where `id % n == i`, so two instances do not send for the same policy. Instances that share one key still meet nonce conflicts; one key per instance is the recommended setup.
- `ORACLE_ALERT_DEVIATION_BPS` (default 200): alert when the two price sources of a market are further apart. The feed-age alert is `ORACLE_ALERT_AGE_SEC` (default 1800).
- `keeper/watchdog.mjs` runs outside the keeper: `KEEPER_HEALTH_URLS=https://.../health node watchdog.mjs`. It alerts `keeper-dead` when a keeper has not completed a round for `KEEPER_DEAD_AFTER_SEC` (default 3600), and uses the same alert settings as the keeper.

