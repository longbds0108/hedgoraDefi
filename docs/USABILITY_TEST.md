# Usability test: protecting a loan

Scripted runs of the Protect flow, measured on 2026-12-10 (Asia/Ho_Chi_Minh). Contracts v3 on Arc Testnet (ProtectionManager `0xd21bc27Fce74BEc374F9454e4e79af1D522b2642`), web app at commit `cbba2de`.
No human participants yet: these runs count what a user must sign and check what the pages show. They do not measure how well people understand the pages.

## Goals

| Goal | Result |
|---|---|
| At most 2 wallet prompts to protect a loan (approve + create); 1 transaction with a permit | **Met.** 1 permit signature (no gas) + 1 transaction. If the wallet already allows the amount, 1 transaction. |
| An empty wallet reaches "Protected" without a second page | **Met.** Faucet, mint, test loan and Protect all happen on `/protect`. |
| Normal UI never shows allocation, cooldown, tip, keeperOnly, executor or WAD | **Met** on `/protect` (before and after protecting) and `/home`, at both sizes (text scan of the rendered page). The raw limits are inside the collapsed **Advanced** section, under plain labels. |
| Prices first, health factor second | Every card leads with "Acts if BTC falls below $X", the liquidation price and the protection funds; the health factor is a small line under them. |

## 1. Wallet prompts on Arc Testnet

The wallet was the proof "unprotected" wallet (`0x098Ca371DB842c725DE34a184BFF9aac743Ca9b1`), which had no loan before the run. The page ran in Chrome through `apps/web/e2e/ux-testnet.cjs`; the injected wallet reported `wallet_sendCalls` as unsupported, so these counts are for the one-by-one path. A wallet that supports EIP-5792 atomic batches signs the test loan in one prompt instead of three.

Before the run, every test market had nothing to lend. 12.00 USDC of liquidity was supplied to the mock-usdc market from the bench wallet ([approve](https://explorer.testnet.arc.io/tx/0x145cca6ae289605dc20e581e96cde31985f1bd88dea94cdb5f7f3561d8052cec), [supply](https://explorer.testnet.arc.io/tx/0x94a23e8bd57aeb9b895ffacc013ec313fc3878b08610ea57834a58174390412c)).

### Scenario A: empty wallet → Protected (6 prompts, one page)

| # | Prompt | What it does | Transaction | Gas used |
|---|---|---|---|---|
| 1 | transaction | Mint 0.0005 test BTC (mcirBTC) | [0x9f08…212e](https://explorer.testnet.arc.io/tx/0x9f08463501457299d232a97c9683031ebf8b481a86d4a6e3991fd66ad8b1212e) | 68,367 |
| 2 | transaction | Test loan, step 1 of 3: approve mcirBTC | [0x6abc…711c](https://explorer.testnet.arc.io/tx/0x6abc455f0b976e9981af4cf24ecd2efcf6bf81dd6a99dd21431fd027f9f9711c) | 46,318 |
| 3 | transaction | Test loan, step 2 of 3: deposit collateral | [0xdbf4…d3b8](https://explorer.testnet.arc.io/tx/0xdbf4f6f5a0390ec5495c12e1ba7866f7978008a5164560113c32cb4e764ed3b8) | 94,377 |
| 4 | transaction | Test loan, step 3 of 3: borrow $10.00 (health factor 1.60) | [0x193a…1c29](https://explorer.testnet.arc.io/tx/0x193a923b08a41c7ada40788a64948a7747bb4f9f8f26703531f733b7980b1c29) | 146,723 |
| 5 | signature | Permit: allow Hedgora to take $3.77 (no gas) | n/a (off-chain) | n/a |
| 6 | transaction | Protect: `createPolicyWithDepositPermit` | [0x8215…d960](https://explorer.testnet.arc.io/tx/0x82150f44ab155b1532726d40353b8a3e050d28cc625a2531dd23e69147e4d960) | 502,301 |

The page showed, from on-chain `previewPolicy` at a USD price of $80,000: Safe acts below $75,000; Balanced below $65,000 (default); Minimal below $57,500. The suggested funds were $3.77, "two repayments, covers a fall to about $31,250".

### Scenario B: wallet with a loan → Protected (2 prompts)

The same loan, after protection was stopped ([0x6e86…eed6](https://explorer.testnet.arc.io/tx/0x6e86b615aab1405543e63be6d4ab6669270ca6b990a611d5f05c09600900eed6)).

| # | Prompt | What it does | Transaction | Gas used |
|---|---|---|---|---|
| 1 | signature | Permit: allow Hedgora to take $3.78 (no gas) | n/a (off-chain) | n/a |
| 2 | transaction | Protect: `createPolicyWithDepositPermit` | [0xcfc3…6d89](https://explorer.testnet.arc.io/tx/0xcfc3b2313ef791ddbcfcd37c58d85da269d22b8e01fc60ae5021580464516d89) | 468,057 |

Home then showed: acts if BTC falls below $65,000, liquidation price $50,000, protection funds $3.78, 2 repayments covered, and a "price is out of date" warning (the USD test price was last set 09 Dec, 22:17). Protection was stopped again afterwards ([0x8c35…a67b](https://explorer.testnet.arc.io/tx/0x8c350b976b02c5f0100b08320d8d4c90505f8ca4f827c298c13de4da920ea67b)), so the keeper has nothing to act on from this test. The test loan stays open on mock-usdc; the $7.55 of stopped protection funds sit in the wallet's free Hedgora reserve.

Every hash above was checked with `eth_getTransactionReceipt`: status 1.

## 2. Pages and layout (Arc Testnet fork)

`apps/web/e2e/protect-fork.cjs` and `acted.cjs` ran the same flow on an anvil fork of Arc Testnet with the EURC test market (the fork cannot move native USDC), at 1440×900 and 390×844:

- empty wallet → mint → test loan → Protect: 4 transactions, then 1 signature + 1 transaction; Top up from Home: 1 signature + 1 transaction;
- after a repayment sent from another wallet, Home shows "Repaid €1.99 on 10 Dec, 00:40. Liquidation price moved €46,203 → €37,000", with the transaction link;
- no horizontal overflow on `/protect` (empty, form, protected) or `/home`; no `console.error` from the app; none of the banned words; `/dashboard` → `/home` and `/protection` → `/protect` redirect, and every other old route answers 200.

The only console errors in those runs were HTTP 429 answers from the explorer's logs API, when the script loaded Home several times within seconds. The page retries once and then reads recent events from the RPC instead.

## 3. Price math

- `apps/web/tests/presets.test.ts`: the local preview reproduces an on-chain `previewPolicy` result exactly (trigger price 60,125.01, liquidation price 46,250.01 → 37,578.13, repayment 1.040626, fee 0.010000), plus the preset, default-limit and funds rules.
- `npm run test:onchain` compares the local preview with `previewPolicy` for all three presets on real loans. On the fork with 3 EURC loans: 18 of 18 previews matched exactly. On Arc Testnet it needs 3 loans with both USDC and EURC; it runs once the B1 proof and B2 bench loans exist.

## Found and fixed during these runs

- **Gas.** On the fork, a wallet's own gas estimate (542,369) left too little for `createPolicyWithDepositPermit` (used 540,905), and the reentrancy guard ran out of gas. Every transaction from the app now carries its own limit: the estimate plus 20 %.
- **Two repayments.** The suggested funds first covered two repayments without their fees, so Home said "1 repayment covered". The suggestion now includes the fee.
- **Test loan market.** A wallet holding Circle cirBTC was sent to the cirBTC market even when that market had nothing to lend. The test loan now picks a market that can lend, and offers free test BTC for it.

## Still open

- **Liquidity.** The test markets run dry when nobody supplies them; then "Open test loan" says so and stops. Someone has to top them up.
- **Reserve first.** Stopping protection returns the funds to the Hedgora reserve, not to the wallet, and the Protect form always takes new funds from the wallet. It could use the free reserve first (one transaction, no permit).
- **EIP-5792.** The one-prompt test loan (`wallet_sendCalls`) is built but was not exercised with a wallet that supports it.
- **People.** No session with real users yet.
