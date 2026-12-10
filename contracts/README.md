# Hedgora contracts

Foundry project for Hedgora's on-chain core. **Not audited.** The current version, v4, is deployed on Arc Testnet
(`deployments/arc-testnet.json`); v3 in `deployments/arc-testnet-v3.json` and v2 in `deployments/arc-testnet-v2.json`,
replaced; v1 in `deployments/arc-testnet-v1.json`, deprecated. Mocks are testnet-only.

| Arc Testnet (v4, 2026-12-10) | Address |
|---|---|
| ProtectionManager | [`0x477f454357B245A74FBae66b62D9d4CC671F65b2`](https://explorer.testnet.arc.io/address/0x477f454357B245A74FBae66b62D9d4CC671F65b2) |
| ReserveVault | [`0xfBf76f90a15229e6c1De55286067c7E5BA85C1db`](https://explorer.testnet.arc.io/address/0xfBf76f90a15229e6c1De55286067c7E5BA85C1db) |
| RepayExecutor | [`0x8c82333fa9ACbC88131a1fa09E89ac7A50e2508d`](https://explorer.testnet.arc.io/address/0x8c82333fa9ACbC88131a1fa09E89ac7A50e2508d) |

The three v4 contracts are **verified** on the Arc Testnet explorer (Blockscout, full match). They reuse the v3 mock
collateral, feeds, test markets and adapters (verified with v3), registered in the v4 constructor. Transactions:
`docs/TESTNET_EVIDENCE.md`.

| Contract | Role |
|---|---|
| `ReserveVault` | Per-owner, per-token (USDC, EURC) reserve: free + per-policy allocation. No admin path to funds. |
| `ProtectionManager` | Policy lifecycle and limits. **Anyone** may call `executeProtection(id, expectedVersion)` (or `executeProtectionWithPrice(id, expectedVersion, update)` to push a signed oracle update first) unless the policy set `keeperOnly`; the contract computes the amount and the optional tip. Owners can fund a policy from their wallet in one transaction (`createPolicyWithDeposit`, `topUpPolicy`, with permit variants) and preview terms with `previewPolicy`. Adapter and oracle-window changes wait 24 hours; the admin pause blocks only new exposure. Each pause lasts at most 7 days, and the next one waits 7 days after it ends (v4). A repayment under 2 units of the debt token is skipped (`RepayTooSmall`) unless it clears the loan, and `maxPerExecution` must be at least 2 units (v4). |
| `RepayExecutor` | Atomic repayment through an adapter, verified on the market (debt must fall by the amount, up to 2 base units of protocol rounding). Holds no funds. |
| `ILendingAdapter` | One adapter per lending market. Enabled at deployment, or later by the admin with `queueSetAdapter` then `executeSetAdapter` 24 hours later. |
| `adapters/MorphoBlueAdapter` | Morpho Blue market (accrued debt, oracle at 1e36, LLTV). Unit- and fork-tested. **Not deployed**: Morpho Blue is not on Arc Testnet. |
| `adapters/AaveV4Adapter` | Aave V4 Spoke reserve (needs Hedgora's executor approved as a position manager). Unit- and fork-tested. **Not deployed**: Aave V4 is on Arc Mainnet only (Main Spoke `0xB843…134d`, fork-tested in `test/fork/AaveV4ArcMainnetFork.t.sol`), not on Arc Testnet, and Hedgora's mainnet is read-only. |
| `oracles/StorkPriceAdapter` | Chainlink-style feed over Stork; `updatePrice` verifies a signed Stork update in the same transaction. Tested with a local harness and on an Arc Testnet fork. **Not deployed**: no fresh Stork feed and no API key. |
| `oracles/PythProFeedRelay` | Owns a settable feed and writes into it only prices that the Pyth Pro verifier on Arc accepts (USD feed: BTC/USD; EUR feed: BTC/USD ÷ EUR/USD). **Deployed on Arc Testnet** 2026-12-10 for both mock feeds, source-verified (`deployments/arc-testnet.json`, `pythProRelays`); managed with `script/pyth-relays.mjs`. |
| `mocks/*` | Mock cirBTC (fallback collateral), owner-controlled price feeds, test lending market + adapter (Arc Testnet only). |

Repayment: `budget = min(allocation, maxPerExecution, dailyLimit − spentToday)`,
`amount = min(desired, debt, budget)` with `desired = debt − collateralValue × LT / target`; from v4 the policy is
skipped with `RepayTooSmall` when `amount < 2 units` and `amount < debt`.
Tip: `min(max(amount × tipBps / 10000, 0.01), tipMax, amount)`, `tipBps ≤ 50`, `tipMax ≥ 0.01` when a tip is offered; if `amount + tip` would exceed the budget, the amount is reduced
so that both fit. The tip is paid to the caller only after the repayment is verified. Each policy repays in its own debt
asset (no FX).

```bash
npm install          # OpenZeppelin + forge-std (no git submodules)
forge build
forge test           # 230 passed, 4 skipped (fork tests) on Foundry, which counts the 6 invariants as 1; script/test-summary.sh [all] prints 235/0/4, 239 in total
FORK_TESTS=true forge test --match-path 'test/fork/*'   # needs network access to public RPCs
```

Deployment (Arc Testnet only): `script/deploy-core-v4.mjs` deployed v4: a new ReserveVault, ProtectionManager and
RepayExecutor on the adapters of the v3 manifest, then `bindExecutor`, `vault.bind` and `setKeeper`; it checks the
result on chain and writes both manifests. The full system (with mocks) is deployed by `script/deploy-testnet.mjs`, which reads `DEPLOYER_PRIVATE_KEY` from the git-ignored
`contracts/.env` and the feed owner's address from `FEED_OWNER_PRIVATE_KEY` in `keeper/.env` (only the address is used).
It refuses a feed owner equal to the keeper or the deployer, checks code at every address and `owner()` on both feeds,
and writes the manifest. Without `ADMIN_ADDRESS` the deployer stays the owner (testnet decision); with it, ownership is
offered with `transferOwnership` and the admin finishes with `acceptOwnership()` from their own wallet. The admin's key is
never needed by the scripts. `script/cctp-topup.mjs` moves testnet USDC to Arc with CCTP V2. Keys only in env vars or a
Foundry keystore, never in files.
