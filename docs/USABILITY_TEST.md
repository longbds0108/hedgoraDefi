# Usability test: protecting a loan

Scripted runs of the Protect flow, measured on 2026-12-10 (Asia/Ho_Chi_Minh). Sections 1 and 2 ran on contracts v3 (ProtectionManager `0xd21bc27Fce74BEc374F9454e4e79af1D522b2642`, web app at commit `cbba2de`); the v4 contracts take the same calls, so the prompt counts carry over. Sections 3 and 4 are on contracts v4 (ProtectionManager `0x477f454357B245A74FBae66b62D9d4CC671F65b2`).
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
- `apps/web/tests/presets.test.ts` also checks the v4 repayment floor: the smallest budget that still repays 2.00 once the fee is taken out is 2.01 with the default fee (2.02 at the 50 bps maximum, 2.00 with no fee), and the default limits never go under it.
- `npm run test:onchain` compares the local preview with `previewPolicy` for all three presets on real loans. On Arc Testnet with contracts v4: 48 of 48 previews matched exactly, on 8 loans (both wallets of the B1 proof, on the cirBTC and mock BTC markets, in USDC and EURC) at block 76552548. Earlier, on the fork with 3 EURC loans: 18 of 18.

## 4. Heuristic review of /protect (Nielsen's 10), contracts v4

One reviewer (the agent that built the page) went through `/protect` against [Nielsen's 10 usability heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/), in three states: no loan, a loan that the presets can protect, and a small loan. The small-loan state was rendered at 1440×900 and 390×844 with the proof "unprotected" wallet (a 3.00 USDC loan at health factor 1.09 on the cirBTC market). The injected wallet refused every signature and transaction, so the check sent nothing. Severity: **High** means a user can end up with protection that never acts, or lose funds; **Medium** means the page says something wrong or hides something needed to decide; **Low** means friction.

| # | Heuristic | Issue found | Severity | Status |
|---|---|---|---|---|
| 1 | Error prevention | At a level where the first repayment would be under 2.00, v4 skips the repayment (`RepayTooSmall`) unless it clears the loan. The page still showed a new liquidation price, a 0.00 repayment in "What you are signing", and an active **Protect** button, so a user could fund a policy that would never act. | High | **Fixed.** The preset card says "Too small for this loan: the first repayment would be under 2.00 USDC"; a warning replaces the summary; **Protect** is disabled with the reason. Checked on the 3.00 loan: all three presets warn and the button is disabled. |
| 2 | Error prevention | The contract takes the fee out of the same limit (repayment + fee ≤ "Most per repayment"). Suggested funds and the default "Most per repayment" stopped at exactly 2.00, so a small loan got a policy that could repay at most 1.99, which v4 refuses. The form also accepted 2.00 typed by hand. | High | **Fixed.** The floor is now 2.01 with the default fee (`minRepayBudget` in `lib/presets.ts`): suggested funds, the default and minimum "Most per repayment", the funds check and the low-funds warning all use it. Checked on the 3.00 loan with "Repay up to health factor" at 5.00: 2.01 of funds, about 2.00 repaid, **Protect** enabled. Before the fix the same terms gave 1.99 and could not act. |
| 3 | Help users recognise, diagnose and recover from errors | The `RepayTooSmall` warning said only "choose a level that acts later". On a loan where every preset is too small, that advice leads nowhere. | Medium | **Fixed.** When every preset is too small, the warning says to raise "Repay up to health factor" under Advanced or to borrow more. Once Advanced levels are edited, the warning follows the edited terms instead of the preset's. |
| 4 | Visibility of system status | `/protect` did not say when the price feed was older than the contract's 60-minute limit. Home said so, but `/protect` did not, and no repayment can be sent with an old price. | Medium | **Fixed.** A notice under the loan card shows when the price was last updated and that no repayment can be sent until it is updated. |
| 5 | Match between system and the real world | For a loan already under a preset's level, the card still said "Acts if BTC falls below $58,253" while BTC was at $48,726. | Medium | **Fixed.** The card says "Acts now: BTC is already below $58,253", and the summary says the repayment comes right after protecting. |
| 6 | Help users recognise, diagnose and recover from errors | The low-funds notice (on Home and the policy panel) said only "under 2.00", but 2.00 left still repays 1.99 once the fee is taken out. | Medium | **Fixed.** The notice appears below 2.01 with the policy's own fee terms, and explains that the fee comes out first. |
| 7 | Flexibility and efficiency of use | The form always takes new funds from the wallet, even when the user has free funds in the Hedgora reserve (for example after stopping a protection). | Medium | Open: see "Reserve first" below. |
| 8 | User control and freedom | Choosing another preset silently discards edits made under Advanced (levels, limits, fee cap). | Low | Open. The preset sets those fields, so the reset is intended, but the page does not say so. |
| 9 | Match between system and the real world | Advanced shows the fee rate in basis points. | Low | Mitigated: the field hint says "10 bps = 0.1 %". It is inside the collapsed Advanced section. |
| 10 | Help and documentation | The health factor is explained in a `title` tooltip, which touch screens and keyboards cannot open. | Low | Open. The line is secondary (prices come first) and `/docs` explains it. |

No issue found for: **consistency and standards** (plain labels everywhere in the normal UI; no allocation, cooldown, tip, keeperOnly, executor or WAD; checked by a text scan), **recognition rather than recall** (the summary repeats price, funds and limits next to the button), **aesthetic and minimalist design** (one decision, "How early should it act?", with the raw limits folded under Advanced), and **visibility of status during signing** (each step shows waiting, confirm in wallet, confirmed or failed, with the transaction link). Both sizes: no horizontal overflow and no console errors.

## Found and fixed during these runs

- **Gas.** On the fork, a wallet's own gas estimate (542,369) left too little for `createPolicyWithDepositPermit` (used 540,905), and the reentrancy guard ran out of gas. Every transaction from the app now carries its own limit: the estimate plus 20 %.
- **Two repayments.** The suggested funds first covered two repayments without their fees, so Home said "1 repayment covered". The suggestion now includes the fee.
- **v4 repayment floor (section 4).** A policy at exactly the 2.00 floor could never act, and a level whose first repayment is under 2.00 could still be signed. Both are now caught on the page.
- **Test loan market.** A wallet holding Circle cirBTC was sent to the cirBTC market even when that market had nothing to lend. The test loan now picks a market that can lend, and offers free test BTC for it.

## Still open

- **Liquidity.** The test markets run dry when nobody supplies them; then "Open test loan" says so and stops. Someone has to top them up.
- **Reserve first.** Stopping protection returns the funds to the Hedgora reserve, not to the wallet, and the Protect form always takes new funds from the wallet. It could use the free reserve first (one transaction, no permit).
- **Preset switch.** Choosing another preset resets Advanced without saying so (section 4, #8).
- **Health factor help.** The explanation is a tooltip that touch screens cannot open (section 4, #10).
- **EIP-5792.** The one-prompt test loan (`wallet_sendCalls`) is built but was not exercised with a wallet that supports it.
- **People.** No session with real users yet.
