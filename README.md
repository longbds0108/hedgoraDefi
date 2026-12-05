# Hedgora

> Your collateral falls. Your debt adjusts. Automatically.

Loan protection on [Arc](https://docs.arc.io). You keep a USDC or EURC reserve and sign a policy with a trigger, a target and hard limits. When your loan's health factor falls to the trigger, a keeper repays part of the debt from that reserve. The contract enforces every limit, so the keeper cannot choose the amount or the recipient.

**Live (testnet): https://hedgora.vercel.app**

**Status: working on Arc Testnet, unaudited, not on Arc Mainnet.** The contracts are deployed and source-verified on Arc Testnet. The app reads and writes them, and a keeper running on Railway repays automatically: for example [1 USDC, debt 21 → 20, HF 1.52 → 1.60](https://explorer.testnet.arc.io/tx/0xa35c6abed7994f1c768df8c046fc9ce0ba8a046a4dee1ce1b955ef5a4d8181a1), 4 seconds after the trigger. Collateral, prices and the lending market on testnet are Hedgora's own mocks. Details: [docs/IMPLEMENTATION_STATUS.md](docs/IMPLEMENTATION_STATUS.md). Acceptance evidence and a two-minute demo script: [docs/TESTNET_EVIDENCE.md](docs/TESTNET_EVIDENCE.md).

## Repository

```
apps/web/     Next.js 16 app: landing, docs and the app (nine screens)
contracts/    Foundry: ReserveVault, ProtectionManager, RepayExecutor, adapter interface, testnet mocks
keeper/       Node keeper: calls executeProtection when quote() allows it
docs/         implementation status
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
   mint test cirBTC → lock it as collateral → borrow → fund a reserve in the same stablecoin → create a policy.
3. When the health factor reaches the trigger, the keeper repays from the policy allocation. The repayment appears in Activity.
   The owner of the mock price feeds can move the price in the **Testnet price lab** on Positions to trigger protection on demand.

## Contracts

```bash
cd contracts
npm install          # OpenZeppelin and forge-std via npm
forge build
forge test           # 67 tests: unit, exact boundaries, edge cases, fuzz, invariants
forge coverage
```

Addresses, transactions and verification status: [contracts/deployments/arc-testnet.json](contracts/deployments/arc-testnet.json).

| Contract | Arc Testnet |
|---|---|
| ProtectionManager | `0x9E9E5594e93EB5DF6B1055aD0dca43180Bd1dCe8` |
| ReserveVault | `0x1fD0a4E126054C7dfeB3B53cAc9e1fe1F0bA1B16` |
| RepayExecutor | `0xdB553cb591eDF3cB2b8646B70d87609E4bFbA501` |

## Keeper

```bash
cd keeper
npm install
npm run dry          # read-only report
npm test             # 13 checks on a local anvil chain (needs Foundry)
```

Configuration, the Dockerfile and cloud deployment steps are in [keeper/README.md](keeper/README.md).

## Safety

- Unaudited. Testnet only. Do not use with real funds.
- Protection reduces debt when conditions are met; prices can move faster than a keeper. It does not guarantee against liquidation.
- No sample data anywhere in the app: every balance, position and event is read from chain, and a failed read is shown as a failure.
