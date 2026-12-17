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
| 7 | Flexibility and efficiency of use | The form always takes new funds from the wallet, even when the user has free funds in the Hedgora reserve (for example after stopping a protection). | Medium | **Fixed** (2026-12-10). See section 5. |
| 8 | User control and freedom | Choosing another preset silently discards edits made under Advanced (levels, limits, fee cap). | Low | **Fixed** (2026-12-10). With Advanced edits, a preset click asks first: "Switching to Safe resets your Advanced changes", with **Keep my changes** and **Use preset values**. Each edited field is marked with the preset's value, Advanced shows how many fields changed, and **Reset to preset** clears them. |
| 9 | Match between system and the real world | Advanced shows the fee rate in basis points. | Low | Mitigated: the field hint says "10 bps = 0.1 %". It is inside the collapsed Advanced section. |
| 10 | Help and documentation | The health factor is explained in a `title` tooltip, which touch screens and keyboards cannot open. | Low | **Fixed** (2026-12-10). An info button (44 × 44 px hit area, `aria-expanded`, `aria-controls`) opens a popover by tap, click or keyboard; an outside tap or Esc closes it, and Esc returns focus to the button. Used for every term explanation on /protect, Home and the policy card; the hover-only `title` tooltips are gone. |

No issue found for: **consistency and standards** (plain labels everywhere in the normal UI; no allocation, cooldown, tip, keeperOnly, executor or WAD; checked by a text scan), **recognition rather than recall** (the summary repeats price, funds and limits next to the button), **aesthetic and minimalist design** (one decision, "How early should it act?", with the raw limits folded under Advanced), and **visibility of status during signing** (each step shows waiting, confirm in wallet, confirmed or failed, with the transaction link). Both sizes: no horizontal overflow and no console errors.

## 5. Reserve first, preset switch and term help (2026-12-10)

**Reserve first.** When the wallet has a free balance in the Hedgora reserve (for example after stopping a protection), the form offers "Use X already in your reserve", on by default. The reserve pays first; only the rest comes from the wallet. Max is the usable wallet balance plus the free reserve. "What you are signing" says how much comes from each, and the page shows the number of wallet prompts before the button is pressed.

Contract v4 funds a new protection either from the reserve (`createPolicy` with an allocation) or from the wallet (`createPolicyWithDeposit`, with an approval or a permit), never both in one call. So the prompts are:

| Funds come from | Prompts |
|---|---|
| reserve only | 1: `createPolicy` |
| wallet only (unchanged) | 2: permit signature + `createPolicyWithDepositPermit` (or approve + `createPolicyWithDeposit`); 1 when the allowance already covers it |
| reserve and wallet | the wallet-only prompts for the wallet part, then `increaseAllocation` for the reserve part: one more |

With an empty reserve, or the option off, the steps are exactly the ones before. A mix takes one prompt more than the wallet-only flow; the page says why. A single call that takes both is listed for the next contract version ([NEXT_CONTRACT_VERSION.md](NEXT_CONTRACT_VERSION.md)). Unit tests: `apps/web/tests/funding.test.ts`.

**Arc Testnet run** (`apps/web/e2e/protect-reserve-testnet.cjs`, through the UI with real prompts). Wallet: the proof "protected" wallet `0x4261…31D4`, mock BTC / USDC loan (17.20 owed, health factor 2.96), 19.245978 USDC free in the reserve after stopping policy #8. Funds typed: 22.25 USDC.

- The page showed: "$22.25 is set aside for this loan only: $19.24 from your Hedgora reserve and $3.00 from your wallet", and "3 wallet prompts: a free signature, then protect, then add the reserve part".
- Prompts counted: 3, as shown: the permit signature, [`createPolicyWithDepositPermit`](https://explorer.testnet.arc.io/tx/0x4668a58792cf3ec9b2ba329ba79a1224e59fc611f024e74694a4a438ccd734df) (block 76565234, 472,060 gas) and [`increaseAllocation`](https://explorer.testnet.arc.io/tx/0x711f199b408162bc419c3c84c8b343c113244ec42f49f4e526039972b0fc3d40) (block 76565238, 52,378 gas).
- On chain: policy #10, allocation 22.250000 USDC, free reserve 0, quote `AboveTrigger` (so nothing was repaid).
- The first attempt stopped at step 2: the Arc RPC refused the transaction, after the permit was signed; nothing was sent, and the page said so. The second attempt went through.
- Then policy #10 was revoked and the reserve withdrawn to the same wallet (TESTNET_EVIDENCE.md, "Cleanup 2026-12-10").

**Phone checks** (`apps/web/e2e/protect-ui.cjs`, 390×844 with touch, read-only wallet): 28 of 28 checks passed. They cover the term help (opens by tap, outside tap and Esc close it, focus returns, 44 × 44 px, stays on screen, also on Home), reserve first (offered and on, the split in the summary, the prompt count, reserve-only and option off), and the preset switch (asks, keeps, resets, switches at once without edits, Reset to preset). No horizontal scroll and no page errors.

## Found and fixed during these runs

- **Gas.** On the fork, a wallet's own gas estimate (542,369) left too little for `createPolicyWithDepositPermit` (used 540,905), and the reentrancy guard ran out of gas. Every transaction from the app now carries its own limit: the estimate plus 20 %.
- **Two repayments.** The suggested funds first covered two repayments without their fees, so Home said "1 repayment covered". The suggestion now includes the fee.
- **v4 repayment floor (section 4).** A policy at exactly the 2.00 floor could never act, and a level whose first repayment is under 2.00 could still be signed. Both are now caught on the page.
- **Test loan market.** A wallet holding Circle cirBTC was sent to the cirBTC market even when that market had nothing to lend. The test loan now picks a market that can lend, and offers free test BTC for it.

## Still open

- **Liquidity.** The test markets run dry when nobody supplies them; then "Open test loan" says so and stops. Someone has to top them up.
- **Reserve and wallet together.** A mix of both takes one prompt more than either alone, until a contract call takes both (section 5).
- **EIP-5792.** The one-prompt test loan (`wallet_sendCalls`) is built but was not exercised with a wallet that supports it.
- **People.** No session with real users yet. The kit for it is below.

## Session kit (sessions with people)

For moderated sessions of about 30 minutes, one participant at a time, in person or by video with screen sharing. Five participants find most of the problems of a flow this size.

### Before each session (the moderator)

1. **Wallet.** A new browser profile with a wallet extension (MetaMask or Rabby), and a new account made for the session only; never a participant's own wallet. Write down its address.
2. **Network.** Add Arc Testnet: chain ID 5042002, RPC `https://rpc.testnet.arc.io`, currency USDC, explorer `https://explorer.testnet.arc.io`. Or let the participant add it from the network chip in Hedgora, and note whether they manage.
3. **Funds.** Get test USDC (and EURC for the euro market) for the account from the Circle faucet (`https://faucet.circle.com`, Arc Testnet). USDC also pays the network fees. About 20 USDC is enough.
4. **Loan.** Leave the account without a loan: the first task opens one from /protect ("Mint test BTC", then "Open test loan"). Check beforehand that the test market can still lend (section "Still open", Liquidity); top it up if it cannot.
5. **Price.** The BTC price comes from Pyth Pro, relayed by the feed refresher on Railway; check that /home shows a recent price. Do not move the price during a session.
6. **Recording.** Ask for consent to record the screen and voice (form below). Keep the recording and the notes under a participant number, never a name.
7. **Reset.** After the session: stop the protection, withdraw, and do not reuse the account.

### Tasks (read aloud, one at a time; do not show the page names)

1. "You have just borrowed against your bitcoin. Find out how close the loan is to being liquidated." (Home, health factor; does the participant open the help?)
2. "Protect the loan so it is repaid a little if bitcoin falls. Use the setting you think suits you." (/protect: preset, funds, prompts.)
3. "Before you confirm, tell me what will happen to your money." (Reads "What you are signing"?)
4. "Make the protection act a bit earlier than the preset, then go back to the preset." (Advanced, the preset confirm, Reset to preset.)
5. "Stop the protection and get your money back." (Stop, then withdraw from the reserve.)
6. "Protect the loan again." (Reserve first: does the participant notice that the money comes from the reserve, and the prompt count?)

### During the session

- Think-aloud: "Please say what you are looking for and what you expect to happen." Do not help unless the participant is stuck for 2 minutes; then note it as a failed task.
- For each task, record: success (yes / with help / no), time, wallet prompts, errors, and what the participant said they expected before each prompt.
- After each task: "How easy was that, from 1 (very hard) to 7 (very easy)?" (Single Ease Question).
- At the end: the 10 questions of the System Usability Scale, then "What would you change first?"

### Consent (read and ask before recording)

"This is a test of the website, not of you. We record the screen and your voice to review later; the recording is kept by the project team only and deleted after the analysis. You can stop at any time. Do you agree?"

### After all sessions

Add a section to this file: the number of participants, the success rate and median time per task, the SEQ and SUS scores, each problem with how many participants hit it and a severity (as in section 4), and what was changed.

## New wallet on the redesigned UI (2026-12-17)

A fresh wallet (`0x08041Fd8Add1DB5a21C38322D5F0249197b77b95`, 40 USDC, 40 EURC and 0.0002 cirBTC from the Circle faucet)
used the app at commit `04f02bd` on Arc Testnet, in headless Chrome at 1440 px and 390 px. Prompts were signed by a script
wallet, not a wallet extension. 28 transactions were confirmed; 3 sends were refused by the public RPC and worked on retry.

### What worked

- Loan, protect, top up, pause, resume, change, move funds back, stop, repay, remove collateral, reserve deposit and withdraw.
- Protecting from the reserve and the wallet together (1.00 + 3.34 EURC): one signature, two transactions.
- The hosted keeper: the loan was borrowed down to health factor 1.27 and repaid 2.15 EURC within 12 s, to 1.51
  (borrow `0x80725c4c974a008050723972c74475601c31b8277f9570933d90dd5c1e4363f7`).
- A rejected prompt is shown as "Nothing was sent". Amounts above the balance, the debt or the limit are refused.
- The AI assistant quoted the right figures for both loans.

### Findings (all fixed; see the retest below)

High

1. **A comma is dropped from amounts.** `1,5` became "Borrow 15.00 EURC", `0,001` became 1.0000 mcirBTC. `parseAmount`
   in `components/hedgora-ui.tsx` and the parser in `lib/risk.ts` deleted commas.
2. **Faucet cirBTC leads to a dead end.** The faucet gives 0.0002 cirBTC (about 9 USD). The test loan then says it
   deposits "about $25.00" but borrows 4.56; every preset is too small and Continue is disabled. Minting is not offered.
3. **Protection can be too small without a warning.** "Change protection" saved trigger 1.35 on an 11.50 debt, where the
   repayment at that price is under 2.00 and is skipped; it would act only at a lower price. The dashboard still says
   Active. A repayment shrinks the debt, so this can also happen without any change by the user.
4. **On a phone a failed "Stop protection" is not visible.** The dialog closes and the error panel is above the screen.

Medium

5. Borrow "Max" goes to health factor 1.00 with no warning, only a red figure.
6. Repay "Max" leaves 0.000002 of debt (interest accrues before the transaction lands). The loan stays "open" and
   removing all collateral leaves a remainder. A second repayment clears it.
7. Health factor 1.51 is "Watch" with a policy and "Safe" without one; "Your loan is safe" appears next to "Watch".
8. Activity showed "Recent blocks only" on every visit (the explorer answered 429). It never lists borrow, repay or
   collateral actions.
9. The result of the previous action stays visible inside the next dialog, marked Confirmed.
10. "Raise Repay up to health factor" gives no number: 2.40 had to be worked out by hand.

Low

11. "Fee at most €1.00" on a repayment of 2.16; the real fee was 0.01.
12. Jargon: "mcirBTC (fallback)", "bps", "Policy #15, version 3", a transaction hash as a field hint.
13. Borrowing with no collateral says the position "is at health factor 1.00".
14. The last tab of the position drawer is cut off at 1440 px, and the selected Repay tab at 390 px.
15. After protecting, the page stays scrolled, so the "Protected" message is partly under the header.
16. 37.5 % and 37.6 % for the same distance; 0.00049999 shown as 0.0004; the simulator says 2.16 where 2.15 is repaid.
17. The simulator opens on an example loan even when the wallet has loans.

### Fixes and retest (2026-12-17)

The same wallet repeated the affected paths on Arc Testnet with the fixes, mostly at 390 px.

| Finding | Now |
|---|---|
| 1 | `1,5` means 1.5 everywhere. `1,500` could mean two amounts, so it is refused with a hint. |
| 2 | Faucet cirBTC alone is called too little for a test loan and "Mint test BTC" is offered. The test loan borrowed 12.49 and was protected with the Balanced preset. |
| 3 | Change, Protect and the dashboard say when a repayment would be under 2.00, and from which price protection really acts. |
| 4 | A failed action whose panel is off the screen is shown in a card above the bottom bar. |
| 5 | Borrowing or removing collateral to the edge shows a warning and the button says "Borrow anyway". |
| 6 | Repay "Max" reads the debt right before sending and leaves 0. A retry after a refused send does too. |
| 7 | With a policy the same band is called "Near the trigger". |
| 8 | Activity lists borrow, repay and collateral actions. The history takes two explorer requests instead of one per contract and policy, is kept in the browser and then continued over the RPC (45 events, no explorer request on the second visit). |
| 9 | A dialog shows only transactions started in it. |
| 10 | A button offers the lowest target that works, for example "Repay up to 2.32 instead". |
| 11–17 | Real fee limit, plainer labels, "Add collateral first", wrapped tabs, the page returns to the top, one distance formula and exact token amounts, the simulator opens on the wallet's loan. |

The hosted keeper acted again: borrowing to health factor 1.28 was followed by a 2.34 USDC repayment, to 1.50.
The public RPC again refused some sends (`eth_sendRawTransaction` "does not exist"); a retry worked each time.

### Second pass (2026-12-17)

Every app page was read again at 390 px and 1440 px, and the flows below were run on Arc Testnet. Found and fixed:

- After adding collateral the borrow limit stayed at its old value and Borrow stayed disabled: the block number was cached.
- Repay "Max" in USDC could use the last USDC, which also pays the network fee. It now keeps 0.10.
- The simulator showed a repayment under 2.00 as sent and left out the fee. It now applies both, and cuts amounts like the app.
- A health factor was rounded up (0.999 read as 1.00). Prices differed by 1 between screens. The borrow rate was 9.99 % on
  Markets and 10.00 % on Positions.
- "Need attention" missed a loan whose protection funds are too low to act.
- The AI assistant said funds of 1.15 USDC could still repay. It now gets what each policy really does at its trigger.
- A burst of reads refused by the RPC (429) raised an unhandled error; reads now wait longer and try again.
- On phones: the simulator table was cut off, a price button wrapped, chart labels overlapped.

Run on chain: mint test BTC, a 4.20 EURC loan protected with the suggested target, reserve deposit and withdrawal,
change and top up of a protection. Also checked: a wallet with more than 1,000 events (simulated explorer answer).

### Not covered

CCTP top-up, and a real wallet extension or phone.
