# Hedgora contracts

Foundry project for Hedgora's on-chain core. **Not audited.** Deployed on **Arc Testnet only** (addresses in
`deployments/arc-testnet.json`). Mocks are testnet-only.

| Arc Testnet | Address |
|---|---|
| ProtectionManager | [`0x9E9E5594e93EB5DF6B1055aD0dca43180Bd1dCe8`](https://explorer.testnet.arc.io/address/0x9E9E5594e93EB5DF6B1055aD0dca43180Bd1dCe8) |
| ReserveVault | [`0x1fD0a4E126054C7dfeB3B53cAc9e1fe1F0bA1B16`](https://explorer.testnet.arc.io/address/0x1fD0a4E126054C7dfeB3B53cAc9e1fe1F0bA1B16) |
| RepayExecutor | [`0xdB553cb591eDF3cB2b8646B70d87609E4bFbA501`](https://explorer.testnet.arc.io/address/0xdB553cb591eDF3cB2b8646B70d87609E4bFbA501) |

Source code of all 10 contracts (core + mocks) is **verified** on the Arc Testnet explorer (exact match).

On-chain smoke test (policy #1): HF 1.20 → repaid 5 USDC → HF 1.60, debt 20 → 15
(tx `0x3b070493e3eca343131a93cb2ee0f64002f700878deeed7abfd062f888774f36`).

| Contract | Role |
|---|---|
| `ReserveVault` | Per-owner, per-token (USDC, EURC) reserve: free + per-policy allocation. No admin path to funds. |
| `ProtectionManager` | Policy lifecycle and limits. Keeper may only call `executeProtection(id)`; the contract computes the amount. |
| `RepayExecutor` | Atomic repayment through an adapter, verified on the market. Holds no funds. |
| `ILendingAdapter` | One adapter per lending market. |
| `mocks/*` | Mock cirBTC, owner-controlled price feeds, mock lending market + adapter (Arc Testnet only). |

Repayment amount: `min(desired, debt, allocation, maxPerExecution, dailyLimit − spentToday)` with
`desired = debt − collateralValue × LT / target`. Each policy repays in its own debt asset (no FX).

```bash
npm install          # OpenZeppelin + forge-std (no git submodules)
forge build
forge test -vv
```

Deployment (Arc Testnet only) is described in `script/Deploy.s.sol`. Keep keys in a Foundry keystore
(`cast wallet import`), never in files.
