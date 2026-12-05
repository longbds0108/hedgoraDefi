# Implementation status

Last updated 2026-12-05. The plan is to finish and polish everything on Arc Testnet first; mainnet work starts only after that.

## Built and working on Arc Testnet

| Area | State |
|---|---|
| Contracts | v2 of `ReserveVault`, `ProtectionManager`, `RepayExecutor` deployed and source-verified on Arc Testnet (all 14 contracts, Blockscout full match). Unaudited. Execution is permissionless with an optional capped tip (≤ 0.5 %); a policy can opt into keeper-only. Proven on chain by a wallet with no role. |
| Contract tests | 109 Foundry tests (+3 opt-in fork suites, 6 tests): scenarios, exact boundaries, every skip reason, every amount cap, tip maths, fuzzed rounding, invariants, Stork verification, Morpho Blue and Aave V4 adapters. |
| Testnet market | Hedgora test lending market: cirBTC/USDC and cirBTC/EURC with **Circle's testnet cirBTC** as collateral, plus mcirBTC fallback markets. Mock price feeds (no fresh feed on Arc Testnet). No interest, no liquidation. |
| App: reads | Reserves, positions, policies and `quote()` read at a single block (multicall). Activity merges explorer history with the latest RPC window. |
| App: writes | Reserve deposit and withdraw (exact approvals), policy create (with a "You are signing" summary), edit, pause, resume, add or release funds, revoke; mock-market sandbox (mint, collateral, borrow, repay, withdraw). Each step: wallet network and account re-checked, simulated (reverts decoded), signed, confirmed, then data re-read at or after the receipt block. Verified on testnet through the UI (policy #4). |
| Onboarding | "Get started" card with seven steps, ticked from on-chain state, with deep links (Circle faucet for cirBTC, mint for the fallback). |
| CCTP top-up | `/topup`: burn USDC on one of five testnets, wait for Circle's attestation, mint on Arc, deposit into the reserve; progress saved in the browser. One real Base Sepolia → Arc → reserve transfer recorded (by script, same calls). |
| Real-protocol adapters | `MorphoBlueAdapter`, `AaveV4Adapter`, `StorkPriceAdapter`: built, unit- and fork-tested, not deployed (no Arc Testnet deployment of Morpho or Aave; no fresh Stork feed). |
| Price lab | Mock feed owner can move or refresh the test price from the Positions screen. |
| Keeper | `keeper/`: dry-run, one-shot and loop modes, testnet-only guard, mock-feed refresh, Dockerfile. Signs each transaction once and re-sends the same bytes on RPC errors (no duplicates); simulates just before sending; per-round JSON log with skip reasons, price age, gas balance and last successful round; optional `/health`. 17 integration checks on anvil, including a non-allowlisted executor earning a tip and Stork updates. Dedicated keeper wallet registered. |
| Hosting | App on Vercel: https://hedgora.vercel.app (project `hedgora`, root `apps/web`). Keeper on Railway (root `keeper`, Dockerfile, loop every 15 s, refreshes mock feeds). On v1 the Railway keeper repaid policy #3 three times on 2026-12-05 (per-run, daily and allocation caps each binding once); since the v2 redeploy it watches the v2 policies; see [TESTNET_EVIDENCE.md](TESTNET_EVIDENCE.md). |
| AI assistant | DeepSeek through a server route; the server reads the on-chain snapshot itself; read-only. Each answer is labelled with its basis (snapshot at block N, empty wallet, read failed, not shared). Needs `DEEPSEEK_API_KEY`. |
| Simulator | Same integer arithmetic and rounding as the contract (6-decimal amounts, truncated collateral value); checked against real testnet events. Starts from the wallet's live position and shows the on-chain `quote()` next to the estimate. |

## Not done yet (testnet)

| Item | Blocker |
|---|---|
| Real price feed on testnet | No usable BTC feed on Arc Testnet (re-checked 2026-12-05). The Stork pull adapter and the keeper's Stork path are built and tested; going live needs a Stork API key (REST answers 401 without one). |
| Real lending market | No official lending deployment on Arc Testnet. Morpho Blue is on Arc Mainnet only; Aave V4 is not on Arc. Adapters are ready for both. |
| Price-drop demo on testnet | Needs the feed owner (keeper wallet) to sign in the Price lab. Automatic repayment itself is proven (trigger by extra borrowing). |
| Admin handover | v2 is owned by a fresh interim deployer. `script/handover.mjs` with `ADMIN_ADDRESS` starts the transfer; the admin accepts from their own wallet. Waiting for the admin address. |
| Keeper monitoring | The keeper now logs everything an alert needs (`round failed`, `recovered`, low gas, stale feed) and can serve `/health`, but no alerting is wired up yet. |
| Event indexer | Activity uses the explorer API plus RPC. A dedicated indexer is needed once there are many policies. |

## Before mainnet (not started by design)

1. Independent security audit.
2. Admin multisig. No testnet key, old or new, may control a mainnet deployment.
3. Real oracle and lending adapter on Arc Mainnet, verified on-chain.
4. Keeper monitoring and at least two keepers.
