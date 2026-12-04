# Hedgora

> Your collateral falls. Your debt adjusts. Automatically.

Autonomous loan protection on Arc: a USDC reserve that repays debt according to a user-signed, on-chain-bounded policy.
Specification: [ArcShield_Master_Blueprint.md](ArcShield_Master_Blueprint.md) (written under the working name "ArcShield"; the product is Hedgora).

**Status: frontend design implementation (phase 1, UI).** Contracts, keeper and indexer are not built yet. See [docs/IMPLEMENTATION_STATUS.md](docs/IMPLEMENTATION_STATUS.md).

## Run

```bash
cd apps/web
npm install
cp .env.example .env.local   # optional; defaults point at Arc Testnet
npm run dev                  # http://localhost:3000
npm run build && npm start   # production
npm run typecheck
```

## What you can do today

- **Landing** (`/`): hero with an illustrative HF chart, integration status strip, a working risk simulator, an interactive architecture diagram, FAQ and risk disclosure.
- **App** (`/dashboard`, `/markets`, `/positions`, `/protection`, `/reserve`, `/simulator`, `/assistant`, `/activity`, `/settings`):
  - **Disconnected:** honest empty states, never placeholder balances.
  - **Wallet on Arc Testnet:** reads real USDC (ERC-20, 6 dp) and gas (native, 18 dp) balances at a fixed block. Actions are disabled with the reason "contracts not deployed".
  - **Demo mode** (button in any empty state, or Settings): the blueprint's §4 example, behind a permanent "DEMO MODE" banner. Flows such as the Protection wizard, deposit and withdraw, and pause/revoke run locally and never produce a fake tx hash.

## Structure

```
apps/web/
  app/                 routes (landing + (app) group with shared shell)
  components/          shell, charts (SVG), simulator, wizard, gates, UI primitives
  lib/chain.ts         Arc Testnet config (verified 2026-12-04): native USDC gas 18 dp, ERC-20 USDC 6 dp + empty deployment registry
  lib/risk.ts          Risk engine: BigInt fixed-point (1e18), Blueprint §4 formulas
  lib/demo.ts          labelled demo dataset (no addresses, no tx hashes)
  lib/app-state.tsx    wallet (EIP-1193 + viem), theme, demo mode, live reads
docs/                  implementation status
```

Arc-specific implementation notes (USDC dual interface, fee handling, deterministic finality, and event indexing) are documented in [ArcShield_Master_Blueprint.md](ArcShield_Master_Blueprint.md#23-quy-tắc-triển-khai-riêng-của-arc-đối-chiếu-docsarcio-2026-12-04). Arc docs list a Borrow App Kit for cirBTC-backed USDC loans, but Hedgora has not integrated it.
