# Hedgora

> Your collateral falls. Your debt adjusts. Automatically.

Loan protection on [Arc](https://docs.arc.io). You keep a USDC or EURC reserve and sign a policy with a trigger, a target and hard limits. When your loan's health factor falls to the trigger, anyone may call `executeProtection` (Hedgora runs a keeper; a policy can opt into keeper-only) and the contract repays part of the debt from that reserve. The contract enforces every limit, so the caller cannot choose the amount or the recipient. An optional, capped tip (at most 0.5 % of the repayment) pays whoever executes.

**Live (testnet): https://hedgora.vercel.app**

**Status: working on Arc Testnet, unaudited, not on Arc Mainnet.** The v2 contracts are deployed and source-verified on Arc Testnet. The app reads and writes them and a keeper on Railway watches every policy. Execution is permissionless: a wallet with no role repaid [0.77 USDC on a Circle cirBTC position, HF 2.10 → 2.60, and earned a 0.0039 USDC tip](https://explorer.testnet.arc.io/tx/0x56d817e41d4f21f20bb8d87e111608ee3d2705fda3d50a337e5a4c6acb12a364). On testnet the main markets take Circle's testnet **cirBTC** as collateral. The lending market and price feeds are Hedgora mocks, because no lending protocol or fresh BTC feed exists on Arc Testnet ([docs/SOURCES.md](docs/SOURCES.md)). USDC from five other testnets can be brought in with **CCTP V2** on the Top up page ([recorded transfer](https://explorer.testnet.arc.io/tx/0xd4c9cee867d0cc763a3100fb4ef5aef5caad8b002bf5ff87d31c6e53c44dbde9)). Adapters for **Morpho Blue** and **Aave V4** and a **Stork** pull-oracle adapter are built and tested but not deployed: none of them has what it needs on Arc Testnet. Details: [docs/IMPLEMENTATION_STATUS.md](docs/IMPLEMENTATION_STATUS.md). Acceptance evidence and a two-minute demo script: [docs/TESTNET_EVIDENCE.md](docs/TESTNET_EVIDENCE.md).

## Repository

```
apps/web/     Next.js 16 app: landing, docs and the app (ten screens, including CCTP top-up)
contracts/    Foundry: ReserveVault, ProtectionManager, RepayExecutor, adapters (test market, Morpho Blue, Aave V4), Stork adapter
keeper/       Node keeper: calls executeProtection when quote() allows it; optional Stork price updates
docs/         implementation status, sources of every external address, testnet evidence
HANDOFF.md    full handoff guide (Vietnamese): code map, decisions, traps, next steps
```

## Run the app

```bash
cd apps/web
npm install
npm run dev                                   # http://localhost:3000
npx tsc --noEmit --incremental false -p .     # typecheck
npm run build                                 # production build
npm test                                      # simulator maths vs real testnet events
```

With no configuration, the app uses the Arc Testnet deployment bundled in `lib/chain.ts`. The AI assistant needs `DEEPSEEK_API_KEY` in `apps/web/.env.local` (server-side only; see `.env.example`).

## Try it on Arc Testnet

1. Get testnet USDC and EURC from the [Circle faucet](https://faucet.circle.com). USDC also pays gas on Arc.
2. Open the app and connect a wallet on Arc Testnet (chain 5042002). The **Get started** card on the dashboard walks through each step and ticks it from on-chain state:
   get cirBTC from the Circle faucet (or mint the mcirBTC fallback) → lock it as collateral → borrow → fund a reserve in the same stablecoin → create a policy.
   USDC on Ethereum, Base, Arbitrum or OP Sepolia or Avalanche Fuji can be moved to Arc on the **Top up** page (Circle CCTP V2).
3. When the health factor reaches the trigger, the keeper (or anyone, or you with **Execute now**) executes the policy and the contract repays from its allocation. The repayment appears in Activity.
   The owner of the mock price feeds can move the price in the **Testnet price lab** on Positions to trigger protection on demand.

## Contracts

```bash
cd contracts
npm install          # OpenZeppelin and forge-std via npm
forge build
forge test           # 109 tests: unit, exact boundaries, edge cases, fuzz, invariants, adapters, Stork
FORK_TESTS=true forge test --match-path 'test/fork/*'   # 6 fork tests: Stork on Arc Testnet, Morpho Blue and Aave V4 on Ethereum
forge coverage
```

Addresses, transactions and verification status: [contracts/deployments/arc-testnet.json](contracts/deployments/arc-testnet.json).

| Contract (v2) | Arc Testnet |
|---|---|
| ProtectionManager | `0x856577feD956Add245664498053CAE2E607CAB7D` |
| ReserveVault | `0x4b3260A73561f4c3DeC8aCF415E87fC3c49b999C` |
| RepayExecutor | `0x18E337AeA088dc39984596b8fAE5F0AD1c1242B8` |

The v1 contracts (`contracts/deployments/arc-testnet-v1.json`) are deprecated: their owner key was exposed, so the system was redeployed with a fresh deployer and ownership goes to a separate admin.

## Keeper

```bash
cd keeper
npm install
npm run dry          # read-only report
npm test             # 17 checks on a local anvil chain (needs Foundry)
```

Configuration, the Dockerfile and cloud deployment steps are in [keeper/README.md](keeper/README.md).

## Safety

- Unaudited. Testnet only. Do not use with real funds.
- Protection reduces debt when conditions are met; prices can move faster than a keeper. It does not guarantee against liquidation.
- No sample data anywhere in the app: every balance, position and event is read from chain, and a failed read is shown as a failure.
