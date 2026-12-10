# Browser checks (Playwright)

Scripts that drive the built app (`npm run build && npx next start -p 3400`) with an injected wallet.
They use `playwright-core` and a local Chrome: set `PLAYWRIGHT_CORE` (path to playwright-core) and `CHROME_PATH` if they are not on the default paths. Screenshots go to `e2e/out/`, which git ignores.

| Script | Chain | What it checks |
|---|---|---|
| `protect-fork.cjs` | Arc Testnet fork (anvil on :8547; run `fork-prep.sh` first) | Empty wallet → mint → test loan → Protect → Home → Top up, counting wallet prompts. Pages at 1440×900 and 390×844: no horizontal overflow, no console error, none of the words allocation / cooldown / tip / keeperOnly / executor / WAD / demo, and every old route answers (`/dashboard` and `/protection` redirect). |
| `acted.cjs` | the same fork, after a repayment | Home shows "Repaid … liquidation price moved B → C" with the transaction link. |
| `ux-testnet.cjs` | Arc Testnet | The real prompt count for two scenarios (empty wallet, wallet with a loan). Signs with `PROOF_UNPROTECTED_PRIVATE_KEY` from the untracked `.env` (never printed) and stops the protection after each scenario. |

Start the fork with `anvil --fork-url https://rpc.testnet.arc.io --port 8547 --chain-id 5042002`. On a fork, native USDC transfers cannot be emulated, so the fork checks use the EURC test market.
