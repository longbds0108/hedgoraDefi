# Attempt 1 (v4 keeper phase): 10 of 12, stopped by the v4 minimum repayment

Contract v4 (`ProtectionManager` `0x477f454357B245A74FBae66b62D9d4CC671F65b2`), hosted keeper, policies #4 (USDC,
mock-usdc) and #5 (EURC, mock-eurc), each on a 32.00 loan with 25.00 of funds, max 5.00 per repayment, no cooldown.

Runs 1 to 10 executed (`runs.csv`, `summary.md`). Runs 11 and 12 did not start a measurement: at the price-drop block
`quote()` returned `RepayTooSmall` for both policies, so the driver recorded a failure without waiting
("Price drop did not make policy 4 executable: RepayTooSmall"). v4 refuses a repayment under 2.00 that does not clear
the loan, which is what happened; nothing was sent.

Why the loans were too small by run 11: the cap-binding case drops the price to HF 1.05. One repayment of 4.99 (the
5.00 cap less the 0.01 tip) only brings the HF to 1.244, still under the 1.30 trigger, and with no cooldown the keeper
repaid again a few blocks later (1.244 → 1.526). ProtectionExecuted events of policy #4: blocks 76546050 (4.99,
HF 1.050 → 1.244), 76546059 (4.99, 1.244 → 1.526), 76546117 (4.816926), 76546195 (3.763224), 76546329 (2.940018),
76546462 (2.296890); policy #5 the same at 76546092, 76546096, 76546154, 76546260, 76546397, 76546531. Seven
repayments per policy instead of six left 8.2 of debt, and a fall to HF 1.25 then asks for 1.79.

After this attempt: policies #4 and #5 revoked (`0x38b9fc45804f142472a30cb97c8b3499c8c57aea3a4d0a8f5c565014139f5de8`
block 76546794, 1.142942 USDC back to the owner's reserve; `0x394a960a613cf861f6659d1df6747c487fbfc8bb4d6b41013efd2fc1063f93ef`
block 76546797, 1.142973 EURC), so the next attempt starts on new policies with a fresh daily limit. The cap-binding
case now drops to HF 1.20: it still asks for 8.00 against the 5.00 cap, and one repayment lifts the HF to 1.42, so
each run is one repayment.
