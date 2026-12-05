# Hedgora contracts

Foundry project for Hedgora's on-chain core. **Not audited.** Deployed on **Arc Testnet only** (v2 addresses in
`deployments/arc-testnet.json`; v1 in `deployments/arc-testnet-v1.json`, deprecated). Mocks are testnet-only.

| Arc Testnet (v2) | Address |
|---|---|
| ProtectionManager | [`0x856577feD956Add245664498053CAE2E607CAB7D`](https://explorer.testnet.arc.io/address/0x856577feD956Add245664498053CAE2E607CAB7D) |
| ReserveVault | [`0x4b3260A73561f4c3DeC8aCF415E87fC3c49b999C`](https://explorer.testnet.arc.io/address/0x4b3260A73561f4c3DeC8aCF415E87fC3c49b999C) |
| RepayExecutor | [`0x18E337AeA088dc39984596b8fAE5F0AD1c1242B8`](https://explorer.testnet.arc.io/address/0x18E337AeA088dc39984596b8fAE5F0AD1c1242B8) |

Source code of all 14 v2 contracts (core, mock collateral, two mock feeds, four test markets and their adapters) is
**verified** on the Arc Testnet explorer (Blockscout, full match). Transactions: `docs/TESTNET_EVIDENCE.md`.

| Contract | Role |
|---|---|
| `ReserveVault` | Per-owner, per-token (USDC, EURC) reserve: free + per-policy allocation. No admin path to funds. |
| `ProtectionManager` | Policy lifecycle and limits. **Anyone** may call `executeProtection(id)` (or `executeProtectionWithPrice(id, update)` to push a signed oracle update first) unless the policy set `keeperOnly`; the contract computes the amount and the optional tip. |
| `RepayExecutor` | Atomic repayment through an adapter, verified on the market (debt must fall by the amount, up to 2 base units of protocol rounding). Holds no funds. |
| `ILendingAdapter` | One adapter per lending market. Registered by the admin with `setAdapter`. |
| `adapters/MorphoBlueAdapter` | Morpho Blue market (accrued debt, oracle at 1e36, LLTV). Unit- and fork-tested. **Not deployed**: Morpho Blue is not on Arc Testnet. |
| `adapters/AaveV4Adapter` | Aave V4 Spoke reserve (needs Hedgora's executor approved as a position manager). Unit- and fork-tested. **Not deployed**: Aave V4 is not on Arc. |
| `oracles/StorkPriceAdapter` | Chainlink-style feed over Stork; `updatePrice` verifies a signed Stork update in the same transaction. Tested with a local harness and on an Arc Testnet fork. **Not deployed**: no fresh Stork feed and no API key. |
| `mocks/*` | Mock cirBTC (fallback collateral), owner-controlled price feeds, test lending market + adapter (Arc Testnet only). |

Repayment: `budget = min(allocation, maxPerExecution, dailyLimit − spentToday)`,
`amount = min(desired, debt, budget)` with `desired = debt − collateralValue × LT / target`.
Tip: `min(amount × tipBps / 10000, tipMax)`, `tipBps ≤ 50`; if `amount + tip` would exceed the budget, the amount is reduced
so that both fit. The tip is paid to the caller only after the repayment is verified. Each policy repays in its own debt
asset (no FX).

```bash
npm install          # OpenZeppelin + forge-std (no git submodules)
forge build
forge test           # 109 passed, 3 skipped (fork tests)
FORK_TESTS=true forge test --match-path 'test/fork/*'   # needs network access to public RPCs
```

Deployment (Arc Testnet only): `script/deploy-testnet.mjs` (`DEPLOYER_KEY` from the environment, `ADMIN_ADDRESS` optional;
without it the deployer stays the owner (testnet decision)), then `script/handover.mjs` hands the mock feeds to the keeper and starts
`transferOwnership(ADMIN_ADDRESS)`; the admin finishes with `acceptOwnership()` from their own wallet. The admin's key is
never needed by the scripts. `script/cctp-topup.mjs` moves testnet USDC to Arc with CCTP V2. Keys only in env vars or a
Foundry keystore, never in files.
