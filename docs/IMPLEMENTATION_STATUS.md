# Implementation status

Last updated 2026-12-05. The plan is to finish and polish everything on Arc Testnet first; mainnet work starts only after that.

## Built and working on Arc Testnet

| Area | State |
|---|---|
| Contracts | `ReserveVault`, `ProtectionManager`, `RepayExecutor` deployed and source-verified (exact match) on Arc Testnet. Unaudited. |
| Contract tests | 52 Foundry tests (scenario, edge cases, fuzz, invariants). Line coverage: Manager 99%, Executor 100%, Vault 100%. Branch coverage: Manager 85%, Executor 100%, Vault 100%. |
| Testnet market | Hedgora mock lending market for cirBTC/USDC and cirBTC/EURC, with test collateral (mcirBTC) and mock price feeds. No interest, no liquidation. |
| App: reads | Reserves, positions, policies and `quote()` read at a single block (multicall). Activity merges explorer history with the latest RPC window. |
| App: writes | Reserve deposit and withdraw (exact approvals), policy create, edit, pause, resume, add or release funds, revoke; mock-market sandbox (mint, collateral, borrow, repay, withdraw). Every transaction is simulated first and reverts are decoded. |
| Onboarding | "Get started" card with seven steps, ticked from on-chain state, with deep links. |
| Price lab | Mock feed owner can move or refresh the test price from the Positions screen. |
| Keeper | `keeper/`: dry-run, one-shot and loop modes, testnet-only guard, mock-feed refresh, Dockerfile. A dedicated keeper wallet is registered; the deployer was removed. |
| AI assistant | DeepSeek through a server route; the server reads the on-chain snapshot itself; read-only. Needs `DEEPSEEK_API_KEY`. |

## Not done yet (testnet)

| Item | Blocker |
|---|---|
| Keeper running 24/7 | Needs a host (Railway, Render or a server) chosen by the operator. Without it, mock prices go stale after one hour and policies are skipped (`StalePrice`). |
| Public deployment of the app | Needs the operator to import the repo on Vercel and set `DEEPSEEK_API_KEY`. |
| Real price feed on testnet | No live BTC feed found on Arc Testnet: Chainlink announced feeds on Arc Mainnet only; Pyth lists only its storage-free Pro contract on testnet; Stork has a contract on testnet but BTC/USD was last pushed months ago (pull oracle: needs a Stork API key to push updates). |
| Real lending market | Waiting for a lending protocol with verifiable addresses and ABI on Arc (Aave V4, Morpho or Circle Borrow). |
| Event indexer | Activity uses the explorer API plus RPC. A dedicated indexer is needed once there are many policies. |

## Before mainnet (not started by design)

1. Independent security audit.
2. New admin wallet or multisig. The testnet deployer key is compromised and must never control a mainnet deployment.
3. Real oracle and lending adapter on Arc Mainnet, verified on-chain.
4. Keeper monitoring and at least two keepers.
