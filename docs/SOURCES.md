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

## Oracles: none usable on Arc Testnet (yet)

Arc's oracle page (docs.arc.io/arc/tools/oracles) names Chainlink, Chronicle, Pyth, RedStone and Stork. It gives no testnet feed address. Each provider was checked:

| Provider | What was found | Source | Usable for a BTC/USD or BTC/EUR feed on testnet? |
|---|---|---|---|
| Stork | Contract `0xacC0a0cF13571d30B4b8637996F5D6D774d4fd62` on both Arc networks. On testnet, `version()` = 1.0.6. `getTemporalNumericValueUnsafeV1(keccak256("BTCUSD"))` returned 63,598.47, last updated 14,403,310 s (166.7 days) earlier. EURUSD reverts. | docs.stork.network/resources/contract-addresses/evm#arc, plus an on-chain read | No. The value is 166.7 days old, and Stork is a pull oracle: fresh prices need a Stork API key to push. |
| Pyth | Arc Testnet lists only Pyth Pro `0xACeA761c27A909d4D3895128EBe6370FDE2dF481`, which "stores no price". Pyth Core has no testnet entry. | docs.pyth.network/price-feeds/core/contract-addresses/evm | No stored-price contract on testnet. |
| Chainlink | The changelog says Data Feeds are available on Arc Mainnet. No testnet mention, and the address page returned 404. | dev.chain.link/changelog/data-feeds-expands-to-arc-mainnet | No testnet address found. |
| RedStone | The push-feeds list has 780 rows. The 25 rows read include no Arc entry. The rest were not read. | app.redstone.finance/push-feeds | Not confirmed. |
| Chronicle | The dashboard returned HTTP 429. Arc's page gives no address. | chroniclelabs.org/dashboard/oracles | Unknown. Not used. |

Result: Hedgora uses mock price feeds on testnet (below), labelled as mocks in the app, the manifest and the README. The adapter interface (`ILendingAdapter.positionState` returns `priceUpdatedAt`) lets a real feed replace a mock without changing ProtectionManager.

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

To go live: get a Stork API key, deploy `StorkPriceAdapter` for BTCUSD, deploy a market and adapter that read it, register the adapter, and set `STORK_API_KEY` and `STORK_ADAPTERS` for the keeper. Until then, "Stork" in Hedgora means built and tested, not live.

## Lending markets: none on Arc Testnet

docs.arc.io/build/borrow-and-lend lists no testnet deployment with addresses for Aave, Morpho or Circle. Hedgora therefore protects positions in its own test market. No real protocol is claimed.

Adapters for two real protocols are written and tested, but not deployed:

| Protocol | What was found | Source | Used for |
|---|---|---|---|
| Morpho Blue | Arc **Mainnet** `0x34CD04070dD72b14E241112F6d83812Df5Af7fCD`; no code at that address on Arc Testnet. Ethereum mainnet `0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb`, AdaptiveCurveIrm `0x870aC11D48B15DB9a138Cf899d20F13F79Ba00BC` | docs.morpho.org/developers/contracts/addresses; on-chain `getCode` on both Arc networks | `MorphoBlueAdapter`, tested against Ethereum mainnet on a fork (`test/fork/MorphoMainnetFork.t.sol`) |
| Aave V4 | Ethereum Main Spoke `0x94e7A5dCbE816e498b89aB752661904E2F56c485` (reserve 3 WBTC, 7 USDC). No Arc deployment found | Aave's official address reference lists the Main Spoke only in truncated form (`0x94e7…c485`); the full address comes from secondary sources and was confirmed on chain (it answers the Spoke interface, and the fork test repays through it) | `AaveV4Adapter`, fork-tested (`test/fork/AaveV4MainnetFork.t.sol`) |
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
| MockPriceFeed cirBTC/USD and cirBTC/EUR (8 dp, Chainlink-style `latestRoundData`) | No fresh oracle on testnet (see above). The owner is the keeper wallet, which re-posts the current price before it goes stale. The keeper never changes the price. |
| MockLendingMarket ×4: cirBTC/USDC, cirBTC/EURC (Circle cirBTC collateral), mcirBTC/USDC, mcirBTC/EURC (fallback) | No lending protocol on testnet. No interest and no liquidations. |
| MockLendingAdapter ×4 | Connects ProtectionManager to the test markets through `ILendingAdapter`. |
