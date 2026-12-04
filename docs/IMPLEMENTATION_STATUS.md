# Implementation status

Last updated 2026-12-04. Nothing in this table has been audited. Arc protocol details below are based on the official Arc docs checked on this date; they do not imply a Hedgora integration.

| Area | Status | Notes |
|---|---|---|
| Design system (§8) | Implemented | Tokens from §8.2, dark and light themes, Space Grotesk / Inter / JetBrains Mono, running-light border only on the primary landing CTA, reduced-motion support |
| Landing page (§7.2) | Implemented | All sections. Links go only to real anchors, routes or official Arc/Circle URLs |
| App shell (§7.3) | Implemented | 248/72 px collapsible sidebar, breadcrumb, theme toggle, wallet menu, mobile drawer with focus trap |
| 10 routes (§7.4–7.12) | Implemented (UI) | Demo mode is labelled. Live mode shows disconnected, wrong-network and not-deployed states |
| Risk engine (§4) | Implemented (TS) | BigInt WAD maths. Matches the §4 example: HF 1.20 → repay 1,000 → 1.60; partial case 1.37; zero debt handled |
| Protection wizard (§3.4) | Implemented (UI) | 5 steps, validation (target > trigger > 1, daily ≥ per-exec, no over-allocation, future expiry), live preview |
| Transaction lifecycle (§6) | UI only | validate → simulate → sign → submit → confirm. Blocked at simulate while contracts are undeployed |
| Wallet / Arc Testnet | Implemented | Chain 5042002, RPC `https://rpc.testnet.arc.io`, explorer `https://explorer.testnet.arc.io`. Native gas USDC is 18 dp; ERC-20 USDC `0x3600…0000` is 6 dp and shares the native balance. |
| Arc Borrow Kit | Available in Arc docs; not integrated | Docs describe cirBTC collateral / USDC borrowing, loan health, paydown and monitoring. Hedgora has no Borrow Kit adapter and has not verified automated repay authorization. |
| Arc transaction/indexer semantics | Partly reflected in design | Arc docs describe sub-second deterministic finality, USDC native and ERC-20 event streams, and block-number ordering. Hedgora indexer is not built. |
| Contracts (§5) | **Not started** | ProtectionManager, ReserveVault, RepayExecutor, MockLendingAdapter, Arc Foundry tests T01–T22 |
| Keeper / indexer | **Not started** | Index by block number/log index; avoid double-counting Arc native 18 dp and ERC-20 6 dp USDC logs. Deterministic finality means no reorg rollback for new data. |
| AI assistant | Unavailable state | No backend. The UI does not fake answers |
| Aave V4 / Morpho / Chainlink on Arc | Unverified | Shown as Planned / Unverified everywhere |

## Checks run

- `npm run typecheck`: pass
- `npm run build`: pass (12 static routes)
- Playwright smoke check at 1440 px and 390 px for every route, demo on and off: no horizontal overflow, no console errors
- Interactive pass: wizard creates a demo policy, reserve deposit flow, typing keeps focus, mobile navigation drawer

Not run: WCAG contrast audit with tooling, viewports 1920/1280/1024/768/360, test cases T01–T28 (they need contracts).

## Next

1. Foundry contracts plus unit, fuzz and invariant tests (reserve solvency, owner isolation, caps).
2. Develop and test with Arc Foundry (`arc-anvil --network arc`), then deploy to Arc Testnet and fill `NEXT_PUBLIC_PROTECTION_MANAGER` / `NEXT_PUBLIC_RESERVE_VAULT` only after verifying addresses and bytecode.
3. Wire reads and writes (simulate → sign → receipt) in place of the not-deployed gates.
4. Constrained keeper, then an event indexer for Activity.
5. Evaluate Arc Borrow Kit as a real cirBTC/USDC market adapter; first confirm its loan state model and whether repayment can be safely authorized through Hedgora's bounded executor.
