# Hedgora keeper

A small Node service that watches every Hedgora policy and calls `executeProtection(id)` when the contract's own `quote(id)` says the policy is executable.

The keeper only picks the moment. The contract re-checks everything on each call: policy status, expiry, cooldown, oracle freshness, the trigger, and the allocation, per-execution and daily limits. The contract also fixes the amount and pays only the position's own debt.

Execution is permissionless (ProtectionManager v2): anyone may run this keeper, so a policy keeps working if the Hedgora keeper is down. A policy that opted into `keeperOnly` is skipped unless the admin allowlisted this address with `setKeeper`. A policy may pay the caller a small tip (at most 0.5 % of the repayment, capped by the policy's `tipMax`), taken from its own allocation and counted in every limit, and paid only after the repayment is verified. The keeper logs it as `tipEarned`.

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
   | `PROTECTION_MANAGER` | `0x856577feD956Add245664498053CAE2E607CAB7D` (ProtectionManager v2) | no |
   | `REFRESH_MOCK_FEEDS` | the two mock feed addresses, comma-separated, from `contracts/deployments/arc-testnet.json` | no |
   | `ALERT_WEBHOOK_URL` | the alert receiver's URL (it carries a token) | yes |
   | `ALERT_MIN_INTERVAL_MS` | optional, default `60000` | no |

   Leave `PROTECTION_MANAGER` at v2. The keeper refuses to start with the deprecated v1 address (`0x9E9E…dCe8`), and logs `keeper started` with `chainId` and `manager` on every start. Do not set `HEALTH_PORT` on Railway: the service has no inbound port.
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
| `PROTECTION_MANAGER` | testnet deployment | Manager address |
| `ARC_WS_URL` | derived from `ARC_RPC_URL` | WebSocket endpoint for new-block subscriptions |
| `INTERVAL_MS` | `1000` | Polling fallback interval; normal mode subscribes to blocks |
| `ROUND_MIN_INTERVAL_MS` | `2000` | Minimum time between rounds. Blocks that arrive during the wait are skipped; the next round reads the newest block. Arc's public RPC refuses bursts of reads (about 10 to 20 `eth_call` a second) |
| `MAX_TX_PER_ROUND` | `5` | Upper bound on transactions per round |
| `MIN_GAS_USDC` | `0.5` | Warn when the keeper's USDC (gas) balance falls below this |
| `ALERT_WEBHOOK_URL` | empty | Optional webhook receiving JSON alerts for round failures, low gas, and stale prices; never logged. The JSON includes a `text` field, so a Slack incoming webhook accepts it as is |
| `ALERT_MIN_INTERVAL_MS` | `60000` | Per-alert-key webhook rate limit |
| `HEALTH_STALE_MS` | `5000` | `/health` returns 503 if no successful block round is recent |
| `REFRESH_MOCK_FEEDS` | empty | Testnet only, see below |
| `MOCK_PRICE_SOURCE` | empty | Set to `coinbase` to publish public spot prices for the mock feeds listed in `MOCK_PRICE_PAIRS`. Testnet only, see below |
| `MOCK_PRICE_PAIRS` | empty | Comma list `feed=[source:]BASE-QUOTE`. Source `coinbase` (default, spot, any quote) or `hyperliquid` (BTC perp mid, USD quote only). Example: `0xE7…=hyperliquid:BTC-USD,0x7a4b…=coinbase:BTC-EUR` |
| `PRICE_SOURCE_BASE_URL` | `https://api.coinbase.com` | Public price endpoint base URL |
| `STORK_API_KEY` | empty | Stork REST API key. With it, a policy skipped for `StalePrice` on a Stork-priced market is executed with `executeProtectionWithPrice`, pushing a fresh signed price in the same transaction. Secret: host settings only. |
| `STORK_ADAPTERS` | empty | Comma list `adapter:ASSET` (e.g. `0x…:BTCUSD`) of lending adapters priced by Stork |
| `STORK_REST_URL` | `https://rest.jp.stork-oracle.network` | Stork REST endpoint |
| `STORK_FEE_WEI` | `1` | Value sent per update (Stork's on-chain fee on Arc is 1 wei) |
| `RECEIPT_TIMEOUT_MS` | `60000` | How long to wait for a receipt before logging the execution as failed |
| `HEALTH_PORT` | empty | Serve `GET /health` (includes latest block/source; 503 when stale or rounds fail) |
| `KEEPER_ADDRESS` | empty | Dry-run only: report the gas balance of this address without a key |

No Stork-priced market is deployed on Arc Testnet yet (no API key; see `docs/SOURCES.md`), so the Stork variables stay empty for now.

### Mock price feeds (testnet)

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
supported`, timeout, 5xx). A retry can therefore never become a second transaction. Each round starts again from chain state,
so a restart needs no local state.

## Tests

`npm test` starts a local anvil chain (Foundry), deploys the contracts from `../contracts/out` (`forge build` first) and
runs the keeper as a child process: dry-run, `--once`, cooldown, two keepers in one block, daily limit, an RPC outage with
recovery, a restart, a non-allowlisted key skipping a keeperOnly policy, a lost send response, and a non-allowlisted
executor earning the capped tip on an open policy, a Stork price update fetched from a local stand-in for the Stork REST API and verified on chain, alert webhook delivery (low gas, round failure, URL never logged), and a refused WebSocket falling back to polling, a refusal to start with the deprecated v1 manager, and rounds throttled to one per `ROUND_MIN_INTERVAL_MS` with block numbers that only increase. 23 checks.

## Price-drop benchmark

See [`../bench/README.md`](../bench/README.md). It uses prepared, funded Arc Testnet policies and owner-controlled mock feeds. The driver writes receipt evidence to `bench/results/<date>/runs.csv`; `bench/summary.mjs` derives the Markdown summary. Keep the keeper active for the 30 automatic cases. For the 10 permissionless cases, stop every keeper first; the driver starts a separate executor for each case. Live runs require testnet keys and prepared policies; do not use production keys or real oracles.

## Operating notes

- Use a dedicated keeper wallet that holds only gas money. For keeperOnly policies the admin allowlists it with `setKeeper(address, true)` and removes an old one with `setKeeper(old, false)`. On the current testnet deployment the keeper is `0xeB547BF08F04bcF8911dCCD0989175513a9E0089`; it also owns both mock price feeds.
- Run more than one keeper for redundancy. When two send in the same block, the contract executes only the first; the second either sees the new state in its pre-send simulation and sends nothing, or reverts on-chain and pays a little gas.
- The app cannot see whether a keeper is running, so it never shows the keeper as "running". Add your own uptime monitoring before relying on it: alert when no `round` line arrives for a minute, on `round failed` at level error, and on `keeper gas balance is low`; or poll `/health` with `HEALTH_PORT` set.
