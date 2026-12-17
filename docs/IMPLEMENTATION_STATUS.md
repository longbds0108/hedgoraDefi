# Implementation status

Last updated 2026-12-10.

**Status.** Arc Testnet = live, unaudited. Arc Mainnet = contracts deployed for integration testing, paused, unaudited, single-key owner, do not use with real funds.

The app is read-only on Arc Mainnet: every write action is disabled there, and a banner says why. Arc Testnet is still where features are built and tested first.

## Built and working on Arc Testnet

| Area | State |
|---|---|
| Contracts | v4 of `ReserveVault`, `ProtectionManager`, `RepayExecutor` deployed and source-verified on Arc Testnet (2026-12-10), on the v3 adapters, markets and feeds. Unaudited. Execution is permissionless with an optional capped tip (≤ 0.5 % of any repayment that does not clear the loan); a policy can opt into keeper-only. v4 refuses a repayment under 2 units unless it clears the loan (`RepayTooSmall`), bumps the policy version on `decreaseAllocation`, and puts 7 days between admin pauses. Proven on chain by the hosted keeper and by a wallet with no role. v3 stays on chain; the app offers v3 policy owners one button to stop and withdraw. |
| Contract tests | 253 Foundry tests passing with 1000 fuzz runs, 0 failing, 6 opt-in fork test suites skipped by default, 259 in total (counted by `contracts/script/test-summary.sh`, each invariant as one test, 2026-12-10): scenarios, exact boundaries, every skip reason, every amount cap, minimum repayment, tip maths, fuzzed rounding, invariants, Stork verification, the Pyth Pro relay, Morpho Blue and Aave V4 adapters. Coverage: ProtectionManager 100 % lines, 98.75 % branches. |
| Testnet market | Hedgora test lending market: cirBTC/USDC and cirBTC/EURC with **Circle's testnet cirBTC** as collateral, plus mcirBTC fallback markets, with simple interest (owner-set rate) and a close-factor liquidation. Mock price feeds (no live keyless BTC feed on Arc Testnet), fed Pyth Pro–signed BTC prices through `PythProFeedRelay` by `keeper/feed-refresher.mjs`; proof runs move it on purpose. |
| App: reads | Reserves, positions, policies and `quote()` read at a single block (multicall). Activity merges explorer history with the latest RPC window. |
| App: writes | Reserve deposit and withdraw (exact approvals), policy create (with a "You are signing" summary), edit, pause, resume, add or release funds, revoke; mock-market sandbox (mint, collateral, borrow, repay, withdraw). Each step: wallet network and account re-checked, simulated (reverts decoded), signed, confirmed, then data re-read at or after the receipt block. Verified on testnet through the UI (policy #4). |
| Onboarding | A wallet without a loan sees a test-loan card on Home and Protect: mint test BTC, then open a loan at HF 1.60 in one batched step (EIP-5792 when the wallet supports it), then protect it with a permit signature. Counted on Arc Testnet: 6 wallet prompts from an empty wallet, 2 with a loan (`docs/USABILITY_TEST.md`). |
| CCTP top-up | `/topup`: burn USDC on one of five testnets, wait for Circle's attestation, mint on Arc, deposit into the reserve; progress saved in the browser. Real Base Sepolia → Arc → reserve transfers recorded by script and, on 2026-12-17, from the page itself. |
| Real-protocol adapters | `MorphoBlueAdapter`, `AaveV4Adapter`, `StorkPriceAdapter`: built, unit- and fork-tested, not deployed (no Arc Testnet deployment of Morpho or Aave; no fresh Stork feed). `PythProFeedRelay` (Pyth Pro, replaces Stork on testnet): deployed on Arc Testnet 2026-12-10, source-verified. |
| Price lab | The owner of a mock feed can move or refresh its price from the Positions screen; no other wallet sees it. The Pyth Pro relays own the feeds outside proof runs. |
| Feed refresher | `keeper/feed-refresher.mjs`, paying gas from the feed-owner wallet: relays Pyth Pro BTC/USD (and BTC/USD ÷ EUR/USD for the EUR feed) through the relays since 2026-12-10, Coinbase before that (still available as `MOCK_PRICE_SOURCE=coinbase`), watches the free Coinbase price every 30 s and asks Pyth Pro only when a feed is due (waits 1 to 15 minutes after a refusal such as HTTP 429), updates on a move above 0.5 % on Railway (`FEED_DEVIATION_BPS=50`; 0.1 % until 2026-12-10) or after 10 minutes, refuses a jump above 50 %, refuses a reading more than 20 % from the last accepted one within 10 minutes, checks the feed owner's gas before each send, off switch (`FEED_REFRESHER_PAUSED=true` on a host, the pause file locally). Runs 24/7 as its own Railway service, `feed-refresher`, since 2026-12-10 07:25 UTC (same image as the keeper, `HEDGORA_ROLE=feed-refresher`); before that from the project owner's machine (`bench/results/2026-12-10/feed-refresher.log`). |
| Keeper | `keeper/`: dry-run, one-shot and block-driven modes, testnet-only guard, optional mock-feed refresh, `KEEPER_RPC_URLS` fallback (reads fall back; the same signed transaction is re-sent through the next URL). WebSocket new-block subscription with 1 s polling fallback; policy status and active `quote()` calls use Multicall3 on Arc, with local fallback if the Multicall address has no code. Preserves simulation-before-send and same signed bytes on resend. JSON logs, `/health`, optional rate-limited webhook for round failure, low gas and stale price. Local E2E: see current run below. |
| Price-drop benchmark | Driver, independent executor, CSV-to-Markdown summarizer and receipt verifier in `bench/`. Run on Arc Testnet v4 on 2026-12-10: 12 keeper runs (12 of 12, p50 2 s, p95 3 s) and 5 permissionless runs with the keeper wallet holding no gas (5 of 5, p50 1 s, p95 2 s); `bench/results/2026-12-10-v4/summary.md`. The v4 proof (protected vs unprotected, USDC and EURC, plus the `RepayTooSmall` case) is in `bench/results/2026-12-10/proof-v4.md`; the v3 runs stay as history (`summary.md`, `proof-v3.md` in the same folder). |
| Hosting | App on Vercel: https://hedgora.vercel.app (project `hedgora`, root `apps/web`). Keeper on Railway (root `keeper`, Dockerfile, Node 24): the block-subscription build with rounds at most every 2 s, on ProtectionManager v4 since 2026-12-10; no alert webhook configured yet. A second instance outside Railway also used the keeper key on 2026-12-10; the keeper tolerates it (see `keeper/README.md`). Earlier v1 keeper transactions are documented in [TESTNET_EVIDENCE.md](TESTNET_EVIDENCE.md). |
| AI assistant | DeepSeek through a server route; the server reads the on-chain snapshot itself; read-only. Each answer is labelled with its basis (snapshot at block N, empty wallet, read failed, not shared). Needs `DEEPSEEK_API_KEY`. |
| Simulator | Same integer arithmetic and rounding as the contract (6-decimal amounts, truncated collateral value); checked against real testnet events. Starts from the wallet's live position and shows the on-chain `quote()` next to the estimate. |

## Not done yet (testnet)

| Item | Blocker |
|---|---|
| Real price feed on testnet | No live keyless BTC/USD or EUR/USD feed on Arc Testnet (re-checked 2026-12-10: Chainlink and Pyth Core list Arc mainnet only, Pyth Pro needs a token, Stork's BTCUSD is 171 days old, no RedStone feed found; `docs/SOURCES.md`). Since 2026-12-10 the mock feeds take only Pyth Pro prices: the project has a Pyth Pro token, and `PythProFeedRelay` (USD `0x468998A279834cfE5c60133e471C29C4663001A9`, EUR `0xd4c2dCA97F4Ee6363783Fbc201B79D7a7Dae46D2`) owns each feed and writes a price only after the Pyth Pro verifier on Arc accepts it. The Stork path stays built and tested, not deployed. |
| Real lending market | No official lending deployment on Arc Testnet. Morpho Blue and Aave V4 are on Arc Mainnet only (Aave V4: Main Spoke and Forex Spoke, from Aave's address book `AaveV4Arc.sol`, checked on chain 2026-12-10). Adapters are ready for both and fork-tested on Arc Mainnet. |
| Admin | Testnet v3 and v4: the deployer 0xB154…28Be is owner by decision. Mainnet v1: single-key owner `0x4682F12D04C44cD8FBb83C21142e1255626E58D1`, not a multisig. `script/handover.mjs` keeps its block on the v1 address. |
| Refund fix on chain | Fixed and tested (`contracts/test/PriceRefund.t.sol`), deployed since testnet v3. Mainnet v1 still runs the old code. |
| Keeper monitoring | Webhook hook is implemented but no webhook URL is configured or live-delivery verified. |
| Event indexer | Activity uses the explorer API plus RPC. A dedicated indexer is needed once there are many policies. |

## Before mainnet holds real funds (not started)

1. Independent security audit.
2. Admin multisig. No testnet key, old or new, may control a mainnet deployment. Mainnet v1 is single-key and paused.
3. Real oracle on Arc Mainnet, verified on-chain. The Morpho Blue adapter is already deployed there (v1).
4. Keeper monitoring and at least two keepers.
