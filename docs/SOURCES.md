# Sources for every external address and endpoint

Hedgora uses no Arc-specific contract, token, oracle or API that is not listed here. Each entry gives where the value came from and how it was checked. Mocks are listed at the end, labelled as mocks.

On-chain reads were made against `https://rpc.testnet.arc.io` on 2026-12-05 (block 75,759,547), unless noted otherwise. Phase 2 additions (CCTP, Stork details, Morpho, Aave V4) were read the same day.

## Network

| Item | Value | Source | Check |
|---|---|---|---|
| Arc Testnet chain id | `5042002` (`0x4cef52`) | docs.arc.io/arc/references/connect-to-arc | `eth_chainId` returned 5042002 |
| RPC | `https://rpc.testnet.arc.io` | docs.arc.io/arc/references/rpc-endpoints | Used for every read and transaction in this repo |
| Explorer | `https://explorer.testnet.arc.io` (Blockscout) | docs.arc.io/arc/references/connect-to-arc | Transactions in docs/TESTNET_EVIDENCE.md open there |
| Gas token | Native USDC, 18 decimals; the same balance is exposed as an ERC-20 at `0x3600…0000` with 6 decimals | docs.arc.io/arc/concepts/stablecoin-native-model, docs.arc.io/arc/references/evm-differences | `decimals()` = 6 on the ERC-20 interface |
| Faucet | `https://faucet.circle.com` | docs.arc.io/integrate/connect-to-arc | Used to fund the testnet wallets |

## Tokens (official, Circle)

| Token | Address | Source | On-chain read |
|---|---|---|---|
| USDC (ERC-20 interface) | `0x3600000000000000000000000000000000000000` | docs.arc.io/arc/references/contract-addresses | `symbol()` USDC, `decimals()` 6 |
| EURC | `0x89B50855Aa3bE2F677cD6303Cec089B5F319D72a` | docs.arc.io/arc/references/contract-addresses | `symbol()` EURC, `decimals()` 6 |
| cirBTC | `0xf0C4a4CE82A5746AbAAd9425360Ab04fbBA432BF` | docs.arc.io/arc/references/contract-addresses | `symbol()` cirBTC, `decimals()` 8 |

**EIP-2612 permit on Arc Testnet USDC and EURC: supported** (checked 2026-12-09 by `eth_call` on `https://rpc.testnet.arc.io`, chain 5042002). Both expose `DOMAIN_SEPARATOR()`, `nonces(address)` and `PERMIT_TYPEHASH()` = `0x6e71edae…6126c9` (the standard EIP-2612 typehash). `name()` is `USDC` / `EURC` and `version()` is `2`. The domain separator equals `keccak256(EIP712Domain("USDC" or "EURC", "2", 5042002, token))`. A `permit(owner, vault, 1 USDC, deadline, v, r, s)` signed with a public test key succeeds as an `eth_call` on both tokens, and the same signature with a different value reverts. `ProtectionManager.createPolicyWithDepositPermit` and `topUpPolicyWithPermit` (contract v3) rely on this. Arc Mainnet tokens were not checked; the app is read-only there.

Hedgora's reserve and repayments use USDC and EURC. Since v2, the two main test markets (`cirbtc-usdc`, `cirbtc-eurc`) take this official Circle cirBTC as collateral (obtained from faucet.circle.com; on-chain `totalSupply()` 1,780 cirBTC on 2026-12-05). The test markets themselves are Hedgora mocks (below), because no lending protocol is deployed on Arc Testnet. Two fallback markets take the mintable mcirBTC.

## Infrastructure (official)

| Contract | Address | Source | Check |
|---|---|---|---|
| Multicall3 | `0xcA11bde05977b3631167028862bE2a173976CA11` | docs.arc.io/arc/references/contract-addresses | 3,808 bytes of code |
| Permit2 | `0x000000000022D473030F116dDEE9F6B43aC78BA3` | docs.arc.io/arc/references/contract-addresses | 9,152 bytes of code |
| CCTP TokenMessengerV2 | `0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA` | docs.arc.io/arc/references/contract-addresses | Code present (checked 2026-12-04) |
| CCTP MessageTransmitterV2 | `0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275` | docs.arc.io/arc/references/contract-addresses | Code present (checked 2026-12-04) |
| Gateway Wallet | `0x0077777d7EBA4688BDeF3E311b846F25870A19B9` | docs.arc.io/arc/references/contract-addresses | Code present (checked 2026-12-04) |
| Gateway Minter | `0x0022222ABE238Cc2C7Bb1f21003F0a260052475B` | docs.arc.io/arc/references/contract-addresses | Code present (checked 2026-12-04) |
| StableFX FxEscrow | `0xd68256f4D69C6BbEcB873D8588AE0Dc6B8E22E10` | docs.arc.io/arc/references/contract-addresses | Code present (checked 2026-12-04) |

Multicall3 is used for batched reads. CCTP V2 is used by the app's Top up page and `contracts/script/cctp-topup.mjs` (below). Gateway and StableFX are only listed on the app's network page. Hedgora's contracts call none of them.

## CCTP V2 (testnet top-up)

| Item | Value | Source | Check |
|---|---|---|---|
| TokenMessengerV2 | `0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA` (same address on every CCTP V2 testnet) | docs.arc.io/arc/references/contract-addresses, developers.circle.com/cctp/references/contract-addresses | 2,175 bytes of code on each of the five source chains below (2026-12-05) |
| MessageTransmitterV2 | `0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275` | same | `usedNonces()` answers on Arc Testnet; minted in the recorded transfer |
| Arc domain | `26` | docs.arc.io (CCTP bridging), developers.circle.com/cctp/references/supported-domains | The recorded transfer to domain 26 minted on Arc |
| Source domains | Ethereum Sepolia 0, Avalanche Fuji 1, OP Sepolia 2, Arbitrum Sepolia 3, Base Sepolia 6 | developers.circle.com/cctp/references/supported-domains | Base Sepolia used in the recorded transfer |
| Source USDC | Eth Sepolia `0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238`, Fuji `0x5425890298aed601595a70AB815c96711a31Bc65`, OP Sepolia `0x5fd84259d66Cd46123540766Be93DFE6D43130D7`, Arb Sepolia `0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d`, Base Sepolia `0x036CbD53842c5426634e7929541eC2318f3dCF7e` | developers.circle.com/stablecoins/usdc-contract-addresses | `symbol()` USDC, `decimals()` 6 on each chain's public RPC |
| Attestation API | `https://iris-api-sandbox.circle.com` (`/v2/messages/{domain}?transactionHash=`, `/v2/burn/USDC/fees/{src}/{dst}`) | developers.circle.com/cctp/references/cctp-api | Answers without a key and with CORS `*`. Fast-transfer minimum fee to Arc: 0.25 bps from Ethereum Sepolia, 0.325 bps from Base Sepolia; standard 0 |

The transfer itself is recorded in docs/TESTNET_EVIDENCE.md.

## Chronicle feeds on Arc Testnet (2026-12-22)

Source: https://docs.chroniclelabs.org/Developers/testnet, "Testnet Addresses", Arc Testnet section. Checked on `https://rpc.testnet.arc.io`, chain 5042002, at block 78,628,180 (timestamp 1,797,922,014 = 2026-12-22T06:46:54Z). `decimals()` and `latestRoundData()` were read with `cast call`; `description()` reverts on every one of them, so the adapter supplies its own description.

| Feed | Address | Decimals | Price read | `updatedAt` | Age at check | Status |
|---|---|---|---|---|---|---|
| Chronicle_CIRBTC_USD_1 | `0x791CdfE4251B55D89081a45A1cbBEA521767097d` | 18 | 46,585.90 | 1,796,996,901 | about 925,113 s (10.7 days) | stale |
| Chronicle_CIRBTC_USDC_1 | `0xAd1C417C4bc9f037Fc61DC3fbDc999e501155960` | 18 | 46,686.675232… | 1,796,994,808 | about 927,206 s (10.7 days) | stale |
| Chronicle_CIRBTC_EUR_1 | `0xA86aa49C9533F87Da825A37635afcA2e53F6DF28` | 18 | 43,076.59 | 1,796,994,328 | about 927,686 s (10.7 days) | stale |
| Chronicle_EURC_USD_1 (not used) | `0x4640b2AF58f6Efc32b524C61e59C99d3845aD7C1` | 18 | 1.081619847927364817 | 1,796,996,421 | about 925,593 s (10.7 days) | stale; not used, see the EUR pair below |

Each feed has 8,645 bytes of code. Reads are whitelisted per caller: `latestRoundData()` from an address not on the feed's whitelist reverts `NotTolled(address)`. `tolled(0x…dEaD)` is `false` on all four. An unwhitelisted caller is refused.

**Whitelisting.** The Chronicle SelfKisser on Arc Testnet is `0xDecd203Ef38DEce4553Fc9fD5C570c26bD34B07F` (SelfKisser_1). `selfKiss(address oracle, address who)` whitelists `who` on that feed. Hedgora calls it itself, with no API key and no Chronicle step. Sent on 2026-12-22: `selfKiss` CIRBTC/USD `0x1658ea1c0684215c68aabaf6c5ea9e8ce443365186bbc4920b0dbf7cc318a143` (block 78647132) for the USD adapter `0x2E4E1017699EecE3251503D4081FC8C52f63B9A9`, and `selfKiss` CIRBTC/EUR `0xa2c514a3f927e86c91c8325bfd53cb7c1028b23785bc606d9ca5ce1a12472753` (block 78647135) for the EUR adapter `0x3b639b5824F9aDD76B5Cbe52d150F4825f3E6Ff7`. Read back on chain at the 10:14 UTC re-check: `tolled(adapter)` is `true` on both feeds, and `false` for `0x…dEaD` (a control address). The fork tests whitelist the adapter with `vm.prank` on a local fork only.

**maxOracleAge on the current testnet.** `ProtectionManager` v4 (`0x477f454357B245A74FBae66b62D9d4CC671F65b2`), read with `maxOracleAge()` on 2026-12-22: `3600` seconds, which is the 1-hour cap and not above it. The v5 redeploy sets 900 seconds and it is not changed; a stale price is refused, not accepted with a longer window.

**Adapters after the v5 redeploy.** The two Chronicle adapters are the same build as the first v5 deploy, so they were reused and not redeployed. Their bytecode matches the artifact (immutables masked), and `source()`, `decimals()` and `description()` were read back. The `selfKiss` hashes above stay valid, and no new whitelisting was sent.

**Keeper reads go through the adapter.** `ORACLE_PAIRS` (keeper) takes adapter addresses, not raw Chronicle feeds. A raw Chronicle feed reverts `NotTolled` for any caller that is not whitelisted, and the keeper's wallet is not whitelisted, so a raw feed address would show as unreadable.

**Freshness.** On 2026-12-22 all four feeds were about 10.7 days old at 06:46 UTC. A re-check at 10:14 UTC (chain block `0x4b026bf`, timestamp 1,797,934,484) gives the ages below. Each feed's answer is unchanged since its last update; only the age grows. The `ChroniclePriceAdapter` in front of them returns the same stale answers, and ProtectionManager skips them as `StalePrice`. This is a current constraint of the testnet, not a bug in the adapter.

| Feed | `updatedAt` | Age at 10:14 UTC |
|---|---|---|
| CIRBTC/USD | 1,796,996,901 | 937,583 s (260.4 h, 10.9 days) |
| CIRBTC/USDC | 1,796,994,808 | 939,676 s (261.0 h, 10.9 days) |
| CIRBTC/EUR | 1,796,994,328 | 940,156 s (261.2 h, 10.9 days) |
| EURC/USD | 1,796,996,421 | 938,063 s (260.6 h, 10.9 days) |

The maximum age the protection accepts is `maxOracleAge` = 900 s on v5. All four are about 260 times over it. Until Chronicle updates them, the Chronicle path refuses.

**EUR pair (decision 2026-12-22, owner).** The EUR market uses **CIRBTC/EUR** (`Chronicle_CIRBTC_EUR_1`, `0xA86aa49C9533F87Da825A37635afcA2e53F6DF28`). EURC/USD is not used. Reasons: (1) the market's debt is EURC, so its health factor is in EUR, and the collateral is valued directly in EUR; (2) its current price feed is already `MockFeedCirBtcEur` (`0x629B6C38b64Edf89b67A1AD23E4054Ca318028D5`), a cirBTC/EUR price, so the Chronicle pair replaces a feed of the same pair; (3) EURC/USD would need a cross rate (BTC/USD divided by EURC/USD), which adds a second conversion and a second source of error. The Chronicle feed for the EUR market is CIRBTC/EUR, and its Pyth relay reference is the same `0x629B…` feed.

## v5 redeploy from the current source (2026-12-22)

**Why.** The first v5 deploy (`0x7Bd6DA958c0b0479b1Eac0BCeBA386B0E6eD0109`) was built from an earlier source with the pair API, `queuePriceSources(adapter, primary, refFeed)`. The branch source uses the list API, `queuePriceSources(adapter, address[])`, and the keeper and web ABIs follow the branch source. The two did not match, so the owner chose to redeploy v5 from the current source and to accept a new 24 h timelock. Nothing from the old v5 is executed.

**Current v5 (Arc Testnet, chain 5042002).** Manifest: `contracts/deployments/arc-testnet-v5.json`. Deploy block 78,693,478.

| Contract | Address |
|---|---|
| ProtectionManager | `0xD9414Dabe1fFB447cB60449d8D7CeF820e1732a5` |
| ReserveVault | `0xE10DF4859f00E308BfE9eE27A799791A6EC740bC` |
| RepayExecutor | `0xbe87EfC1FD3F778Cf2D9f2E4671FbB272656eCfc` |
| PriceSourcePicker (library, linked) | `0x856b6b5ccbd989e16d1211bf42bf360fc861f666` |
| Chronicle adapter CIRBTC/USD (reused) | `0x2E4E1017699EecE3251503D4081FC8C52f63B9A9` |
| Chronicle adapter CIRBTC/EUR (reused) | `0x3b639b5824F9aDD76B5Cbe52d150F4825f3E6Ff7` |

Transactions (explorer `https://explorer.testnet.arc.io/tx/<hash>`; the same hashes are in the manifest `transactions`):

- deploy ReserveVault `0xb3b6b1ebd65a6d7d963e8f9c4dfa1733b4904f6be036b2d0cd296c8125fe4783`
- deploy PriceSourcePicker `0x926a2bbbaea65c4cddca06a961b403f5d4ee7f58d7da1de7c5173434a9c10146`
- deploy ProtectionManager `0xa7e810f1d3f8628622cf16f4426c1aea01d84243cbb6e3cf5ff11c614f63538f`
- deploy RepayExecutor `0x0c2a892349e23707ec199e8df952d89b6317692c41d0c873f786006741a53f5a`
- bindExecutor `0x7245eee89aec2131d123b3454f300cba6676dfaa49bee05829fa2beb38b95270`
- vault.bind `0x9cdc669a53403c079967369879acc74fdcaf1725c650dd3a967dd76c1e794934`
- queueSetKeeper `0x4bc0402850b56c9f2bbe2bead43a963f05b340ba5569aedfc5797446d8c994b5`
- queuePriceSources cirbtc-usdc `0x11e157dbf4cd46b92fb83397f3ba3ca801034afa69d366a0b90b727994ddc5e3`
- queuePriceSources cirbtc-eurc `0xea5150415924560a2d6fd0024c50f2de1816e4771bf4ef687d5da5b8ed6d6867`
- queuePriceSources mock-usdc `0xac4d67897adb082cc3a1daaaca7b5b7fab01f8793e12a8c7ccadf6fbb3b63b9b`
- queuePriceSources mock-eurc `0xbad28f9429946d27e50a2a84d99f6c0b19151af642b4edc9e0c7abb7496c943d`

**Timelock state at queue time** (24 h, all `readyAt` read back on chain and matched to the manifest):

| Change | readyAt (UTC) | readyAt (Vietnam, ICT) | opId |
|---|---|---|---|
| executeSetKeeper(`0xeB547BF08F04bcF8911dCCD0989175513a9E0089`, true) | 2026-12-23 15:51:14 | 2026-12-23 22:51:14 | `0x0ecbfc31…702d` (the same as the first v5 deploy, see below) |
| executePriceSources cirbtc-usdc `[Pyth CIRBTC/USD, Chronicle USD]` | 2026-12-23 15:51:17 | 2026-12-23 22:51:17 | `0x310e1429…baaf` |
| executePriceSources cirbtc-eurc `[Pyth CIRBTC/EUR, Chronicle EUR]` | 2026-12-23 15:51:18 | 2026-12-23 22:51:18 | `0x337fa4ad…3993` |
| executePriceSources mock-usdc `[Pyth CIRBTC/USD, Chronicle USD]` | 2026-12-23 15:51:20 | 2026-12-23 22:51:20 | `0x041bac64…8730` |
| executePriceSources mock-eurc `[Pyth CIRBTC/EUR, Chronicle EUR]` | 2026-12-23 15:51:22 | 2026-12-23 22:51:22 | `0x942ea6dd…c81ac` |

The run `contracts/script/execute-all-timelocks-testnet.mjs --execute` is ready at 22:51:22 ICT on 2026-12-23. The earliest it can send anything is 22:51:14 ICT. Until then, `isKeeper` is `false` and each market has no source list.

**The source list has two entries, not three.** The list is `[primary, reference]`. The Chainlink slot is empty: the contract refuses address 0 in the list (`PriceSourcePicker.checkSources`), and no third-party source is put in that position (owner decision 2026-12-22). `MAX_PRICE_SOURCES` stays 3.

**Price state at the check (2026-12-22, 15:53 UTC).** The two Chronicle reads had `updatedAt` about 957,795 s (USD) and 960,368 s (EUR) old, about 11.1 days; both stale. The Pyth Pro relays are stale as well, and Pyth Pro answered HTTP 429 at 10:25 UTC (no check was made after that, by decision). After execution, a quote with both sources stale returns `StalePrice`. That is the designed behaviour: `maxOracleAge` (900 s) is not raised to make a quote pass.

**Verification.** `contracts/script/verify-testnet-v5.mjs` (read-only): 29 of 29 checks pass (code at each contract, the bindings, the owner, the four adapters enabled, the keeper queued, `maxOracleAge` 900, `maxDeviationBps` 200, both Chronicle adapters with 8 decimals and tolled, the four source lists queued, not paused, `PAUSE_COOLDOWN` 30 days, `minRepay(USDC)` 2.00). Explorer verification commands are printed by the script and not run here.

**Superseded v5 (`0x7Bd6DA958c0b0479b1Eac0BCeBA386B0E6eD0109`).** Kept in `contracts/deployments/arc-testnet-v5-deprecated.json`, marked `deprecated`. Its owner is the same deployer. Its policy counter was 1 when superseded, so no user policies were created on it. Its queued keeper change (opId `0x0ecbfc31…702d`, readyAt 1,798,017,885 = 2026-12-23 09:24:45 UTC) and its four source changes (readyAt 09:24:54 to 09:25:10 UTC) are not executed and must not be. The keeper refuses it (`keeper/deployment.mjs`), and the web app no longer lists it.

## Price feed on Arc Testnet

Question (re-checked 2026-12-10): is there a live BTC/USD and EUR/USD feed on Arc Testnet that anyone can read without a key, so the test markets could use it instead of a mock? **No.** Arc's oracle page (docs.arc.io/arc/tools/oracles) names Chainlink, Chronicle, Pyth, RedStone and Stork and gives no testnet feed address. Each provider:

| Provider | What was found (2026-12-10) | Source | Live keyless BTC/USD or EUR/USD on testnet? |
|---|---|---|---|
| Chainlink | The feed directory for Arc lists 36 feeds, all on Arc Mainnet, including BTC/USD `0xa109B535C70C8Be9995be64Bb6751AcDB27e03De` and EUR/USD `0xDd5B15443cd733D3966a50a3E48cB7DF9Fb5DE0D`. Neither address has code on Arc Testnet (`eth_getCode` = `0x`). No testnet directory exists for Arc. | reference-data-directory.vercel.app/feeds-arc-mainnet.json; dev.chain.link/changelog/data-feeds-expands-to-arc-mainnet; on-chain read | No: mainnet only. |
| Pyth | Arc Testnet lists only Pyth Pro `0xACeA761c27A909d4D3895128EBe6370FDE2dF481`, which stores no price and needs an access token for updates; the Pyth Core column is empty for Arc Testnet. The Arc mainnet Core contract `0x8250f4aF4B972684F7b336503E2D6dFeDeB1487a` has no code on testnet. | docs.pyth.network/price-feeds/core/contract-addresses/evm; on-chain read | No: no stored price on testnet; Pro needs a token. |
| Stork | Contract `0xacC0a0cF13571d30B4b8637996F5D6D774d4fd62` on both Arc networks (`version()` 1.0.6 on testnet). `getTemporalNumericValueUnsafeV1(keccak256("BTCUSD"))` returns 63,598.47, last updated 171.3 days before 2026-12-10; EURUSD reverts. Stork is a pull oracle: a fresh value needs a signed update from Stork's API, which requires a key. | docs.stork.network/resources/contract-addresses/evm#arc; on-chain read | No: stale, and updates need an API key. |
| RedStone | No Arc Testnet feed found in RedStone's push-feed list or docs. | app.redstone.finance/push-feeds | No feed found. |
| Chronicle | Four feeds on Arc Testnet, found 2026-12-22 (section below). Not used by any market yet. | chronicle docs (Testnet Addresses), see below | Found, all four read on chain; all four stale on 2026-12-22 |

Result: no adapter for a real feed was deployed or queued through the timelock. Hedgora keeps its mock feeds on testnet (below), labelled as mocks in the app, the manifest and the README. The adapter interface (`ILendingAdapter.positionState` returns `priceUpdatedAt`) lets a real feed replace a mock without changing ProtectionManager; on Arc Mainnet the Chainlink BTC/USD feed above is the candidate.

### Feed refresher: the mock feeds follow the live BTC price

`keeper/feed-refresher.mjs`, paying gas from the feed-owner wallet `0x0B9559b67F06F9e04F88423c6d67F3cA715DB4c4`, keeps both mock feeds on a live price. Since 2026-12-10 it runs with `MOCK_PRICE_SOURCE=pyth-pro` and sends Pyth Pro–signed updates through the relays (next section); before that it wrote Coinbase prices itself as the feed owner. Coinbase stays available as `MOCK_PRICE_SOURCE=coinbase`.

| Feed | Address | Source |
|---|---|---|
| cirBTC/USD (8 dp) | `0x5B234eFa8e6A9A2De78C123B4db39c147711263C` | Pyth Pro BTC/USD (feed 1); before 2026-12-10 Coinbase `BTC-USD` spot, `https://api.coinbase.com/v2/prices/BTC-USD/spot` |
| cirBTC/EUR (8 dp) | `0x629B6C38b64Edf89b67A1AD23E4054Ca318028D5` | Pyth Pro BTC/USD ÷ EUR/USD (feeds 1 and 327); before 2026-12-10 Coinbase `BTC-USD` divided by `EUR-USD` |

It posts a new price when the live one has moved more than 0.5 % (`FEED_DEVIATION_BPS=50`; 0.1 % until 2026-12-10) or the feed is 10 minutes old, refuses a jump above 50 % in one update, refuses a reading more than 20 % from the last accepted one within 10 minutes, and sends nothing while paused (`FEED_REFRESHER_PAUSED=true` on Railway; the pause file locally). Proof runs and benchmarks pause it and move the price on purpose, then post the base price back. It runs 24/7 as its own Railway service, `feed-refresher`, since 2026-12-10 07:25 UTC, and ran from the project owner's machine before that (`bench/results/2026-12-10/feed-refresher.log`). Transactions: [TESTNET_EVIDENCE.md](TESTNET_EVIDENCE.md#feed-refresher-2026-12-10). Setup and operation: [keeper/README.md](../keeper/README.md#feed-refresher-on-railway). The testnet price therefore depends on Pyth Pro, this service and one key (the feed owner's, which owns the relays).

### Pyth Pro relay: signed prices into the same feeds (deployed 2026-12-10)

The project has a Pyth Pro access token since 2026-12-10, which removes the "Pro needs a token" blocker in the table above. Decision of the project owner (2026-12-10): Pyth Pro replaces Stork as the testnet price source.

| Relay (Arc Testnet, source-verified) | Address | Feed it owns |
|---|---|---|
| cirBTC/USD | `0x468998A279834cfE5c60133e471C29C4663001A9` | `0x5B234eFa8e6A9A2De78C123B4db39c147711263C` |
| cirBTC/EUR | `0xd4c2dCA97F4Ee6363783Fbc201B79D7a7Dae46D2` | `0x629B6C38b64Edf89b67A1AD23E4054Ca318028D5` |

Owner of both relays: the feed-owner wallet `0x0B9559b67F06F9e04F88423c6d67F3cA715DB4c4`. Transactions: [TESTNET_EVIDENCE.md](TESTNET_EVIDENCE.md#pyth-pro-relays-2026-12-10). `contracts/src/oracles/PythProFeedRelay.sol` becomes the owner of a mock feed and writes into it only prices that the Pyth Pro verifier on Arc accepts. The markets keep reading the same feed addresses, so no market, adapter or timelock change is needed.

| Checked on 2026-12-10 | Result | Source |
|---|---|---|
| Verifier `0xACeA761c27A909d4D3895128EBe6370FDE2dF481` on Arc Testnet | `version()` 0.3.0, `verification_fee()` 0, one trusted signer `0x26FB61A864c758AE9fBA027a96010480658385B9` (expires 2034-11-18) | on-chain read |
| `verifyUpdate` with a live update for feeds 1 and 327 | accepted through `eth_call`, about 39,000 gas | `contracts/script/pyth-relays.mjs check`; `contracts/test/fork/ArcPythProFork.t.sol` |
| Feeds the token is entitled to | Crypto.BTC/USD (1, 24/7), FX.EUR/USD (327, closed from Friday 17:00 to Sunday 17:00 New York time, and on holidays), Crypto.USDC/USD (7). Crypto.EURC/USD (240) returns "Not entitled". | `POST https://pyth-lazer.dourolabs.app/v1/latest_price`; symbols at `https://pyth.dourolabs.app/v1/symbols` |
| Payload layout | Envelope: magic `0x2A22999A`, 65-byte signature, uint16 length. Payload: magic `0x93C7D375`, uint64 timestamp (µs), channel, feed count, then per feed an id and properties (price int64, exponent int16, feedUpdateTimestamp). | docs.pyth.network/pro/payload-reference; decoded byte by byte against the API's parsed reply |

Mapping: cirBTC/USD = BTC/USD (feed 1); cirBTC/EUR = BTC/USD ÷ EUR/USD (feeds 1 and 327), both 8 decimals, computed with the same integer maths on chain (`_convert`) and in the refresher (`pythProPrice`).

What the relay checks:
- the update is at most 120 s old and at most 60 s in the future, measured against block time;
- the base feed's own update time is also at most 120 s old;
- the EUR/USD quote is at most 3 days old, so the EUR feed keeps moving with BTC over an FX weekend at Friday's EUR/USD rate (a tradeoff; past 3 days it waits);
- an update that is not newer than the last one is skipped, not reverted.

The parser accepts only the three properties above and refuses any other layout. Anyone may relay; the owner (the feed-owner wallet) can `releaseFeed` for a proof run and give the feed back afterwards (`pyth-relays.mjs release` / `restore`).

The refresher relays with `MOCK_PRICE_SOURCE=pyth-pro` ([keeper/README.md](../keeper/README.md#pyth-pro-source)). It keeps the deviation threshold and maximum age, so the feed is not updated on every tick. With this source the testnet price no longer rests on one central API: each price carries Pyth's signature and is checked on chain. A token is still needed to fetch the updates.

### Aave V4 on Arc Mainnet (checked 2026-12-10)

Source: Aave's address book, `bgd-labs/aave-address-book`, file `src/AaveV4Arc.sol` (generated; Aave's own V4 docs at aave.com/docs/aave-v4 do not list addresses). Every address below was read on Arc Mainnet (`https://rpc.mainnet.arc.io`); none has code on Arc Testnet.

| Contract | Address | Read on chain |
|---|---|---|
| Core Hub | `0x17288dfc86205301064577b98B02b81017e6F79C` | proxy, answers the Hub interface |
| Main Spoke (Aave app: "Main Market") | `0xB843bdC3a87A05E77E07Df9FE48928b3A34b134d` | `getReserveCount()` 4: reserve 0 USDC `0x3600…0000`, 1 EURC `0xbEf5…21c1`, 2 cirBTC `0x171A…BAA0`, 3 WETH `0x128c…4EDB` |
| Main Spoke oracle | `0x6ffE98F3422041236c19923EDB949F18A69e8A09` | `ORACLE()` of the Main Spoke; 8 decimals |
| Forex Spoke | `0x4164EBCAF74670aa74C8D4F59de6157c0780F1bB` | 2 reserves: USDC, EURC |
| cirBTC price source | `0x7777547914e03BCbB04Ae034942765a0dbb26aE3` | Chainlink "BTC / USD", 8 decimals, updated within the minute |
| USDC price source | `0x729cFd10FC10A908aE9F9b35245cB6Ee14D44D6B` | "Capped USDC/USD": `latestAnswer` only, no `latestRoundData`. It reads Chainlink "USDC / USD" `0xBC88A5182848151AE1f7b4877021F828d8F4D735`, which the adapter uses for freshness |
| Position managers | Giver `0x01Da80Eef3004ebbF90b7637B1De7fF30fBc7cf1`, Taker `0xe9fae1C386c6f45B1fb3C3Ef01aDE424DAd4bCcF` | `isPositionManagerActive` true on the Main Spoke |

On-chain figures matched Aave's app on 2026-12-10. For example, the Main Spoke owed 4.04M USDC, and the Hub had 70.66M USDC available. `apps/web/lib/aave-v4.ts` reads this Spoke for the Aave V4 tab on /markets. `contracts/test/fork/AaveV4ArcMainnetFork.t.sol` runs Hedgora's `AaveV4Adapter` against it: same health factor as the Spoke (within the exact rounding bound), and a 4,995 USDC repayment through `executeProtection`. Activating the adapter as a position manager needs Aave governance, so the test simulates that step. Deploying the adapter is not planned: Hedgora's mainnet is read-only.

### Stork details (for `StorkPriceAdapter`, built but not deployed)

| Item | Value | Source / check |
|---|---|---|
| Contract on Arc Testnet and Mainnet | `0xacC0a0cF13571d30B4b8637996F5D6D774d4fd62` | docs.stork.network/resources/contract-addresses/evm; code present |
| Stork signer (`storkPublicKey()`) | `0x0bb53E0d5E89778DCD13C2720667D292368dD053` | read on Arc Testnet |
| Update fee (`singleUpdateFeeInWei()`) | 1 wei | read on Arc Testnet |
| `validTimePeriodSeconds()` | 3600 | read on Arc Testnet |
| Feed id | `keccak256("BTCUSD")` | docs.stork.network (EVM integration); the on-chain value read above uses it |
| REST API | `https://rest.jp.stork-oracle.network/v1/prices/latest?assets=BTCUSD`, header `Authorization: Basic <key>` | docs.stork.network (REST API); answers 401 without a key |
| Signed message | `keccak256(abi.encodePacked(signer, id, uint256 timestampNs, int256 value, publisherMerkleRoot, valueComputeAlgHash))`, signed as an Ethereum signed message | docs.stork.network and Stork's open-source contract; reproduced in `test/helpers/StorkHarness.sol` and checked against the real contract in `test/fork/ArcStorkFork.t.sol` |

To go live: get a Stork API key, deploy `StorkPriceAdapter` for BTCUSD, deploy a market and adapter that read it, register the adapter, and set `STORK_API_KEY` and `STORK_ADAPTERS` for the keeper. Until then, "Stork" in Hedgora means built and tested, not live. Since 2026-12-10 Pyth Pro has taken this role on testnet (above), so there is no plan to deploy the Stork adapter.

## Chainlink on Arc Testnet (checked 2026-12-22): no verified feed

Goal: a Chainlink data feed for BTC/USD (cirBTC/USD) or EUR/USD on Arc Testnet (chain 5042002), to use as the fallback
price source. Result: **no feed address could be verified**, so nothing was read on-chain and nothing was deployed. No
mainnet address was used, and no mock or feed from another chain stands in for it.

Checked, with what each showed:

| Source | Result |
|---|---|
| docs.arc.io, oracles page | No Chainlink data feed listed for Arc Testnet. |
| docs.arc.io, contract addresses | No Chainlink data feed address on Arc Testnet. |
| docs.chain.link, price feed addresses | The page is rendered by JavaScript: no Arc table in the HTML that could be fetched. `llms-full.txt` mentions Arc only for SVR. |
| Chainlink changelog | Data Feeds "expanded to Arc Mainnet". Nothing for Arc Testnet. |
| Arc and Chainlink blog post | CCIP addresses only (router `0xdE4E7FED43FAC37EB21aA0643d9852f75332eab8`, ARM proxy `0xD610B8f58689de7755947C05342A2DFaC30ebD57`). No data feed. |
| Web search | No feed address for Arc Testnet in the results. |
| docs.chain.link (home, `llms.txt`, Data Feeds, Price Feed Addresses) | Read on 2026-12-22. No Arc network in any Data Feeds page. The Price Feed Addresses page is a pointer to an official API, with no table. `llms-full.txt` is a 404. |
| docs.chain.link, Data Streams supported networks (`data-streams/supported-networks.md`) | Lists a Streams verifier proxy for Arc. See the Data Streams row below. |

**Data Streams verifier on Arc Testnet (not a price feed).** `0x72790f9eB82db492a7DDb6d2af22A270Dcc3Db64` (Testnet), listed as the verifier proxy for all report types. An `eth_getCode` read on `https://rpc.testnet.arc.io` (chain id 5042002, checked 2026-12-22) returns 7,009 bytes of code. This is a report verifier: it checks signed Streams reports, and it does not expose `latestRoundData()`. Using it needs a Data Streams feed ID for BTC/USD or EUR/USD and a signed report fetched with Chainlink's API credentials. Neither the feed ID nor the credentials were found for Arc, so this is not a fallback source yet. The mainnet verifier (`0xcE73c8ad08CBDEaCa6078BF0627C8fe0a9a536E7`) has no code on the testnet RPC, which is expected for a mainnet address.

Measured: none (price, `updatedAt`, age, heartbeat: not available, because there is no feed to read).

What is in the code now, so the integration is one address away:
- `contracts/src/oracles/ChainlinkPriceAdapter.sol`: read-only, no owner, no setter. Refuses a non-positive answer, a zero or future
  `updatedAt`, and an incomplete round (`answeredInRound < roundId`). Scales to 8 decimals.
- `ProtectionManager` takes up to three sources per adapter in order (Pyth Pro, Chainlink, Chronicle). Nothing is queued for
  Chainlink until the owner gives a verified address and a deploy command.

To close this: a Chainlink feed address for Arc Testnet from Chainlink's own feed list or from Circle's Arc documentation, then
`latestRoundData()` and `decimals()` read on chain and recorded here with the check date.

## Lending markets: none on Arc Testnet

docs.arc.io/build/borrow-and-lend lists no testnet deployment with addresses for Aave, Morpho or Circle. Hedgora therefore protects positions in its own test market. No real protocol is claimed.

Adapters for two real protocols are written and tested, but not deployed:

| Protocol | What was found | Source | Used for |
|---|---|---|---|
| Morpho Blue | Arc **Mainnet** `0x34CD04070dD72b14E241112F6d83812Df5Af7fCD`; no code at that address on Arc Testnet. Ethereum mainnet `0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb`, AdaptiveCurveIrm `0x870aC11D48B15DB9a138Cf899d20F13F79Ba00BC` | docs.morpho.org/developers/contracts/addresses; on-chain `getCode` on both Arc networks | `MorphoBlueAdapter`, tested against Ethereum mainnet on a fork (`test/fork/MorphoMainnetFork.t.sol`) |
| Aave V4 | Ethereum Main Spoke `0x94e7A5dCbE816e498b89aB752661904E2F56c485` (reserve 3 WBTC, 7 USDC). Arc Mainnet: see "Aave V4 on Arc Mainnet" below. An earlier search (before 2026-12-10) found no Arc deployment; that is no longer true | Aave's official address reference lists the Main Spoke only in truncated form (`0x94e7…c485`); the full address comes from secondary sources and was confirmed on chain (it answers the Spoke interface, and the fork test repays through it) | `AaveV4Adapter`, fork-tested (`test/fork/AaveV4MainnetFork.t.sol`) |
| Chainlink (Ethereum, used by the Aave fork test) | BTC/USD `0xF4030086522a5bEEa4988F8cA5B36dbC97BeE88c`, WBTC/BTC `0xfdFD9C85aD200c506Cf9e21F1FD8dd01932FBB23`, USDC/USD `0x8fFfFfd4AfB6115b954Bd326cbe7B4BA576818f6` | data.chain.link; `latestRoundData()` on a fork | Aave V4's own price sources expose only `latestAnswer()`, so the adapter takes explicit Chainlink feeds for its freshness check |

### Morpho cirBTC/USDC oracle on Arc Mainnet: which feed makes the price

Read with `eth_call` on `https://rpc.mainnet.arc.io` at block 35,437,328 (2026-12-09). Read-only; nothing was sent.

| Call | Result |
|---|---|
| Market `0xc2db905f…225815d` oracle (`idToMarketParams`) | `0x2AA87fF48933Ce6aBA240BEE916Fc2e6Ec1e51Ab` |
| `oracle.BASE_FEED_1()` | `0x7777547914e03BCbB04Ae034942765a0dbb26aE3` (`description()` "BTC / USD", 8 decimals) |
| `oracle.BASE_FEED_2()`, `QUOTE_FEED_1()`, `QUOTE_FEED_2()` | `0x0000000000000000000000000000000000000000` (unused) |
| Deployed adapter v1 `0x981EB9ea7662d07dDC190b5709CF23BDA76F2498` `priceSource()` | `0x7777547914e03BCbB04Ae034942765a0dbb26aE3`, the same feed |

So the deployed adapter already checks freshness on the one feed behind this market's price. The source version of
`MorphoBlueAdapter` now reads the four feed getters from the oracle at construction, uses the oldest `updatedAt` among
them, and refuses an oracle that does not expose its feeds or a `priceSource` that is not one of them
(`test/MorphoBlueAdapter.t.sol`, `test/fork/MorphoArcMainnetFork.t.sol`). The mainnet adapter v1 keeps its old code until a
new mainnet deployment.

### Aave V4 health factor: Hedgora versus the Spoke at one block

`AaveV4Adapter` reports `collateralValue = healthFactor × debt / lt` (rounded down), and Hedgora computes
`collateralValue × lt / debt` (rounded down). At the same block Hedgora's HF is therefore at most `ceil(lt / debt) + 1` WAD
units below the Spoke's, never above. Fork run on 2026-12-09 (20,000 USDC borrowed against 1 WBTC on the Main Spoke):
Spoke HF 2.050761397182244979, Hedgora HF 2.050761397144961930, difference 37,283,049 WAD units (about 3.7e-11), bound
42,500,001 (`test_HfMatchesTheSpokeAtTheSameBlock_ExactBound`). The difference cannot reach exactly zero through the
`PositionState` interface, and it is in the safe direction: Hedgora reaches a trigger at the same moment as Aave's HF or
a hair before.

Limit: the Aave adapter's freshness feeds are passed at registration and cannot be read from the Spoke's oracle (its
sources expose only `latestAnswer()`). The admin must pass the Chainlink feeds behind the Spoke's sources; this is a trust
assumption listed in `docs/ADMIN_AND_TRUST.md`.

### Safe contracts on Arc

Checked 2026-12-09 with `eth_getCode`: Arc Mainnet at block 35,438,786, Arc Testnet at block 76,404,426, and Ethereum
mainnet (public RPC). We hashed each contract's code with `cast keccak`. The canonical Safe v1.4.1 deployments are
present on both Arc chains, with the same code hash as on Ethereum:

| Contract | Address | keccak256(code), equal on all three chains |
|---|---|---|
| SafeProxyFactory 1.4.1 | `0x4e1DCf7AD4e460CfD30791CCC4F9c8a4f820ec67` | `0x50c3cdc4…0b3317` |
| Safe 1.4.1 (singleton) | `0x41675C099F32341bf84BFc5382aF534df5C7461a` | `0x1fe2df85…c5e1c4` |
| SafeL2 1.4.1 (singleton) | `0x29fcB43b46531BcA003ddC8FCB67FFE91900C762` | `0xb1f92697…4f81ff` |

`contracts/script/safe-handover.mjs` accepts a Safe only if its proxy's slot 0 points at one of the two singletons.
We did not check whether the hosted Safe web app lists Arc. The Transaction Builder batch can also be executed with
the Safe{Core} SDK or CLI. Handover steps: [ADMIN_AND_TRUST.md](ADMIN_AND_TRUST.md).

## Hedgora's own testnet mocks (not official, not real protocols)

These are deployed by `contracts/script/deploy-testnet.mjs` together with the core contracts. Their addresses are in `contracts/deployments/arc-testnet.json` under `testnetMocks`.

| Mock | Why |
|---|---|
| MockCirBTC (`mcirBTC`, 8 dp) | Fallback collateral that anyone can mint, for wallets without Circle cirBTC. The main markets use official cirBTC. |
| MockPriceFeed cirBTC/USD and cirBTC/EUR (8 dp, Chainlink-style `latestRoundData`) | No live keyless feed on testnet (see above). Since v3 the owner is a separate feed-owner wallet, not the keeper; since 2026-12-10 each feed is owned by a Pyth Pro relay, and the feed refresher relays Pyth-signed BTC prices into both. |
| MockLendingMarket ×4: cirBTC/USDC, cirBTC/EURC (Circle cirBTC collateral), mcirBTC/USDC, mcirBTC/EURC (fallback) | No lending protocol on testnet. Simple interest at an owner-set rate (at most 100 % a year). Liquidation under HF 1.00, up to half of the debt per call (close factor 0.5), 5 % bonus. |
| MockLendingAdapter ×4 | Connects ProtectionManager to the test markets through `ILendingAdapter`. |
