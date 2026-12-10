# Hedgora contracts

Foundry project for Hedgora's on-chain core. **Not audited.** Deployed on **Arc Testnet only** (v3 addresses in
`deployments/arc-testnet.json`; v2 in `deployments/arc-testnet-v2.json`, replaced; v1 in `deployments/arc-testnet-v1.json`, deprecated). Mocks are testnet-only.

| Arc Testnet (v3, 2026-12-09) | Address |
|---|---|
| ProtectionManager | [`0xd21bc27Fce74BEc374F9454e4e79af1D522b2642`](https://explorer.testnet.arc.io/address/0xd21bc27Fce74BEc374F9454e4e79af1D522b2642) |
| ReserveVault | [`0xfFE873cDaAF1755268FC130E8d61fc7d79c9B903`](https://explorer.testnet.arc.io/address/0xfFE873cDaAF1755268FC130E8d61fc7d79c9B903) |
| RepayExecutor | [`0xebF155711b2668e533fbb45130961550b3e44183`](https://explorer.testnet.arc.io/address/0xebF155711b2668e533fbb45130961550b3e44183) |

Source code of all 14 v3 contracts (core, mock collateral, two mock feeds, four test markets and their adapters) is
**verified** on the Arc Testnet explorer (Blockscout, full match). Transactions: `docs/TESTNET_EVIDENCE.md`.

| Contract | Role |
|---|---|
| `ReserveVault` | Per-owner, per-token (USDC, EURC) reserve: free + per-policy allocation. No admin path to funds. |
| `ProtectionManager` | Policy lifecycle and limits. **Anyone** may call `executeProtection(id, expectedVersion)` (or `executeProtectionWithPrice(id, expectedVersion, update)` to push a signed oracle update first) unless the policy set `keeperOnly`; the contract computes the amount and the optional tip. Owners can fund a policy from their wallet in one transaction (`createPolicyWithDeposit`, `topUpPolicy`, with permit variants) and preview terms with `previewPolicy`. Adapter and oracle-window changes wait 24 hours; the admin pause blocks only new exposure. Each pause lasts at most 7 days; the admin can pause again. |
| `RepayExecutor` | Atomic repayment through an adapter, verified on the market (debt must fall by the amount, up to 2 base units of protocol rounding). Holds no funds. |
| `ILendingAdapter` | One adapter per lending market. Enabled at deployment, or later by the admin with `queueSetAdapter` then `executeSetAdapter` 24 hours later. |
| `adapters/MorphoBlueAdapter` | Morpho Blue market (accrued debt, oracle at 1e36, LLTV). Unit- and fork-tested. **Not deployed**: Morpho Blue is not on Arc Testnet. |
| `adapters/AaveV4Adapter` | Aave V4 Spoke reserve (needs Hedgora's executor approved as a position manager). Unit- and fork-tested. **Not deployed**: Aave V4 is not on Arc. |
| `oracles/StorkPriceAdapter` | Chainlink-style feed over Stork; `updatePrice` verifies a signed Stork update in the same transaction. Tested with a local harness and on an Arc Testnet fork. **Not deployed**: no fresh Stork feed and no API key. |
| `mocks/*` | Mock cirBTC (fallback collateral), owner-controlled price feeds, test lending market + adapter (Arc Testnet only). |

Repayment: `budget = min(allocation, maxPerExecution, dailyLimit − spentToday)`,
`amount = min(desired, debt, budget)` with `desired = debt − collateralValue × LT / target`.
Tip: `min(max(amount × tipBps / 10000, 0.01), tipMax, amount)`, `tipBps ≤ 50`, `tipMax ≥ 0.01` when a tip is offered; if `amount + tip` would exceed the budget, the amount is reduced
so that both fit. The tip is paid to the caller only after the repayment is verified. Each policy repays in its own debt
asset (no FX).

```bash
npm install          # OpenZeppelin + forge-std (no git submodules)
forge build
forge test           # 216 passed, 4 skipped (fork tests) on Foundry 1.8.4, which counts the 5 invariants as 1; script/test-summary.sh [all] prints 220/0/4, 224 in total
FORK_TESTS=true forge test --match-path 'test/fork/*'   # needs network access to public RPCs
```

Deployment (Arc Testnet only): `script/deploy-testnet.mjs` reads `DEPLOYER_PRIVATE_KEY` from the git-ignored
`contracts/.env` and the feed owner's address from `FEED_OWNER_PRIVATE_KEY` in `keeper/.env` (only the address is used).
It refuses a feed owner equal to the keeper or the deployer, checks code at every address and `owner()` on both feeds,
and writes the manifest. Without `ADMIN_ADDRESS` the deployer stays the owner (testnet decision); with it, ownership is
offered with `transferOwnership` and the admin finishes with `acceptOwnership()` from their own wallet. The admin's key is
never needed by the scripts. `script/cctp-topup.mjs` moves testnet USDC to Arc with CCTP V2. Keys only in env vars or a
Foundry keystore, never in files.
