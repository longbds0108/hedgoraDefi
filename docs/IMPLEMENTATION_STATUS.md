# Implementation status

Last updated 2026-12-05. The plan is to finish and polish everything on Arc Testnet first; mainnet work starts only after that.

## Built and working on Arc Testnet

| Area | State |
|---|---|
| Contracts | `ReserveVault`, `ProtectionManager`, `RepayExecutor` deployed and source-verified (exact match) on Arc Testnet. Unaudited. |
| Contract tests | 67 Foundry tests: scenarios, exact boundaries (trigger, cooldown, expiry, oracle age), every skip reason, every amount cap, fuzzed rounding, invariants. |
| Testnet market | Hedgora mock lending market for cirBTC/USDC and cirBTC/EURC, with test collateral (mcirBTC) and mock price feeds. No interest, no liquidation. |
| App: reads | Reserves, positions, policies and `quote()` read at a single block (multicall). Activity merges explorer history with the latest RPC window. |
| App: writes | Reserve deposit and withdraw (exact approvals), policy create (with a "You are signing" summary), edit, pause, resume, add or release funds, revoke; mock-market sandbox (mint, collateral, borrow, repay, withdraw). Each step: wallet network and account re-checked, simulated (reverts decoded), signed, confirmed, then data re-read at or after the receipt block. Verified on testnet through the UI (policy #4). |
| Onboarding | "Get started" card with seven steps, ticked from on-chain state, with deep links. |
| Price lab | Mock feed owner can move or refresh the test price from the Positions screen. |
| Keeper | `keeper/`: dry-run, one-shot and loop modes, testnet-only guard, mock-feed refresh, Dockerfile. Signs each transaction once and re-sends the same bytes on RPC errors (no duplicates); simulates just before sending; per-round JSON log with skip reasons, price age, gas balance and last successful round; optional `/health`. 13 integration checks on anvil. Dedicated keeper wallet registered; the deployer was removed. |
| Hosting | App on Vercel: https://hedgora.vercel.app (project `hedgora`, root `apps/web`). Keeper on Railway (root `keeper`, Dockerfile, loop every 15 s, refreshes mock feeds). Railway keeper repaid policy #3 three times on 2026-12-05 (per-run, daily and allocation caps each binding once); see [TESTNET_EVIDENCE.md](TESTNET_EVIDENCE.md). |
| AI assistant | DeepSeek through a server route; the server reads the on-chain snapshot itself; read-only. Each answer is labelled with its basis (snapshot at block N, empty wallet, read failed, not shared). Needs `DEEPSEEK_API_KEY`. |
| Simulator | Same integer arithmetic and rounding as the contract (6-decimal amounts, truncated collateral value); checked against real testnet events. Starts from the wallet's live position and shows the on-chain `quote()` next to the estimate. |

## Not done yet (testnet)

| Item | Blocker |
|---|---|
| Real price feed on testnet | No usable BTC feed on Arc Testnet (re-checked 2026-12-05): Arc's oracle page names Chainlink, Chronicle, Pyth, RedStone and Stork but gives no testnet feed address; Stork BTCUSD on testnet was last updated 166.7 days ago (read on chain; pull oracle, needs a Stork API key to push). |
| Real lending market | No official lending deployment with addresses on Arc Testnet (Aave, Morpho or Circle Borrow Kit). Circle's testnet cirBTC exists (`0xf0C4…32BF`). |
| Price-drop demo on testnet | Needs the feed owner (keeper wallet) to sign in the Price lab. Automatic repayment itself is proven (trigger by extra borrowing). |
| Admin key | ProtectionManager is still owned by the exposed old deployer key (can change keepers, adapters, oracle age, pause; cannot move funds). Transfer ownership to a fresh operator wallet. |
| Keeper monitoring | The keeper now logs everything an alert needs (`round failed`, `recovered`, low gas, stale feed) and can serve `/health`, but no alerting is wired up yet. |
| Event indexer | Activity uses the explorer API plus RPC. A dedicated indexer is needed once there are many policies. |

## Before mainnet (not started by design)

1. Independent security audit.
2. New admin wallet or multisig. The testnet deployer key is compromised and must never control a mainnet deployment.
3. Real oracle and lending adapter on Arc Mainnet, verified on-chain.
4. Keeper monitoring and at least two keepers.
