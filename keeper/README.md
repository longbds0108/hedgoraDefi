# Hedgora keeper

A small Node service that watches every Hedgora policy and calls `executeProtection(id)` when the contract's own `quote(id)` says the policy is executable.

The keeper only picks the moment. The contract re-checks everything on each call: policy status, expiry, cooldown, oracle freshness, the trigger, and the allocation, per-execution and daily limits. The contract also fixes the amount and pays only the position's own debt. A keeper that is not registered with `setKeeper` is refused on-chain.

> Arc Testnet only. The contracts are unaudited. The keeper refuses any other chain unless `ALLOW_NON_TESTNET=yes` is set, and that should only happen for an audited deployment.

## Run

```bash
cd keeper
npm install
cp .env.example .env      # then set KEEPER_PRIVATE_KEY (this file is git-ignored)

npm run dry               # read-only report, no key needed
npm run once              # one round, then exit (exit code 1 if an execution failed)
npm start                 # loop every INTERVAL_MS
```

Logs are JSON lines: `round` (the skip reason for every policy), `executed` (tx, repaid amount, HF before and after), and warnings for failed executions or low gas.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `KEEPER_PRIVATE_KEY` | none | Key of a registered keeper. Not needed for `--dry-run`. |
| `ARC_RPC_URL` | `https://rpc.testnet.arc.io` | RPC endpoint |
| `PROTECTION_MANAGER` | testnet deployment | Manager address |
| `INTERVAL_MS` | `15000` | Delay between rounds |
| `MAX_TX_PER_ROUND` | `5` | Upper bound on transactions per round |
| `MIN_GAS_USDC` | `0.5` | Warn when the keeper's USDC (gas) balance falls below this |
| `REFRESH_MOCK_FEEDS` | empty | Testnet only, see below |

### Mock price feeds (testnet)

The testnet market uses mock price feeds that go stale after `maxOracleAge` (1 hour). While a price is stale the contract skips the policy (`StalePrice`). With `REFRESH_MOCK_FEEDS` set, the keeper re-posts each feed's **unchanged** price once half of that age has passed. This only works when the keeper wallet owns the feeds. Leave the variable empty with real oracles.

## Operating notes

- Use a dedicated keeper wallet that holds only gas money. The admin registers it with `setKeeper(address, true)` and removes the old one with `setKeeper(old, false)`. On the current testnet deployment the keeper is `0xeB547BF08F04bcF8911dCCD0989175513a9E0089`; it also owns both mock price feeds.
- Run more than one keeper for redundancy. A second keeper's call simply reverts with `NotExecutable(Cooldown)` once the first has repaid.
- The app cannot see whether a keeper is running, so it never shows the keeper as "running". Add your own uptime monitoring (process manager plus alerting on `round` logs) before relying on it.
