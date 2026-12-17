# Arc Testnet acceptance evidence

Every transaction below can be opened on `https://explorer.testnet.arc.io/tx/<hash>` (Base Sepolia ones on
`https://sepolia.basescan.org/tx/<hash>`). "Local" means a test that ran on this machine; "Arc Testnet" means a transaction
that is on chain. Nothing here is estimated: where something did not run, it says "Not run" and why.

# v4 deployment (current), 2026-12-10

Manifest: `contracts/deployments/arc-testnet.json` (version 4), deploy block 76,541,139. Deployed with
`contracts/script/deploy-core-v4.mjs` by the deployer `0xB154F7928c3C38b2e44AaED02b63ee47952228Be`: a new ReserveVault,
ProtectionManager and RepayExecutor; the v3 adapters, markets, feeds and mcirBTC are reused and registered in the
ProtectionManager constructor. The three new contracts are source-verified on the explorer (Blockscout, full match,
checked 2026-12-10 via `/api/v2/smart-contracts/<address>`). v3 is kept in `contracts/deployments/arc-testnet-v3.json`.

| Step | Transaction | Block |
|---|---|---:|
| deploy ReserveVault `0xfBf76f90a15229e6c1De55286067c7E5BA85C1db` | `0xb7ae2fb8da10772770386746d8437eb914ad41c46c9e9da181d16cd2bb0193cb` | 76541139 |
| deploy ProtectionManager `0x477f454357B245A74FBae66b62D9d4CC671F65b2` | `0xe359bd740b1c84425469a64b16e429f81a0a23d475d8e2dbb0bfdecbef985cf7` | 76541145 |
| deploy RepayExecutor `0x8c82333fa9ACbC88131a1fa09E89ac7A50e2508d` | `0xb54012e52ef8662d734316eb1f3438db1032c324ecdbc18ca4c43a30bddffaae` | 76541149 |
| `bindExecutor` | `0xc1d702c079317b23e9d0c678da8e7198fc60ed8b09617650b1ab2f427c7db42c` | 76541151 |
| `vault.bind` | `0xb1d7cf4e83d3cf2f8cd2669b7911bc22734ae0bfee7c40aa92b8bc728c47f92b` | 76541153 |
| `setKeeper(0xeB547BF08F04bcF8911dCCD0989175513a9E0089, true)` | `0xa2882d012fe14bbfe1d04a2a530ee5f81b5b87bbdf13c89cfbd322021d18a4ef` | 76541155 |

## Roles and constants (read on chain by `eth_call` at block 76,550,549)

| Check | Value |
|---|---|
| `ProtectionManager.owner()` / `pendingOwner()` | `0xB154F7928c3C38b2e44AaED02b63ee47952228Be` / none |
| `vault()` / `executor()` | `0xfBf76f90a15229e6c1De55286067c7E5BA85C1db` / `0x8c82333fa9ACbC88131a1fa09E89ac7A50e2508d` |
| `ReserveVault.manager()` / `executor()`; `RepayExecutor.manager()` | the manager and executor above; the manager above |
| `isKeeper` keeper `0xeB54…0089` | true |
| `isAdapter` for the four v3 adapters (cirbtc-usdc, cirbtc-eurc, mock-usdc, mock-eurc) | true ×4 |
| `ReserveVault.supportedToken` USDC / EURC | true / true |
| `maxOracleAge` / `paused()` / `MIN_TIP` / `ADMIN_DELAY` | 3600 s / false / 10,000 (0.01) / 86,400 s |
| `PAUSE_DURATION` / `PAUSE_COOLDOWN` / `nextPauseAt()` | 604,800 s / 604,800 s / 0 (never paused) |
| `MIN_REPAY_UNITS` / `minRepay(USDC)` / `minRepay(EURC)` | 2 / 2,000,000 (2.00) / 2,000,000 (2.00) |

## Hosted keeper switched to v4 (2026-12-10)

Railway variable `PROTECTION_MANAGER` set to `0x477f454357B245A74FBae66b62D9d4CC671F65b2` (no other variable changed).
The first redeploy crashed (`ERR_MODULE_NOT_FOUND /app/rpc-urls.mjs`: the Dockerfile copied files one by one and missed
the new module); fixed in commit `113aa6f`, with `keeper/test/dockerfile.test.mjs` checking that every local import is
copied. Deployment `37f4f780…` log, 2026-12-10T05:17:51Z: "keeper started" with `manager="0x477f454357B245A74FBae66b62D9d4CC671F65b2"`,
`allowlisted=true`, then a "round" line every 2 s.

## v3 funds recovered before the v4 proof (2026-12-10)

`bench/recover-v3.mjs` stopped the two v3 bench policies of the protected wallet `0x42614A8782C36D94125d995f14BD12260e6E31D4`
and withdrew their funds from the v3 vault (`bench/results/2026-12-10/recover-v3.json`):

| Step | Transaction | Block | Amount |
|---|---|---:|---:|
| revoke v3 policy #5 | `0x6798c32b09d6928f6e81ebde95d8f861b450b0d4a90541bd188f2084afe3ce2a` | 76541612 | 9.506739 USDC to the reserve |
| revoke v3 policy #6 | `0x9a0a3eacdb506304aca91a310d17a2dceac17831d7509ba0bb45d32275498581` | 76541615 | 12.186891 EURC to the reserve |
| withdraw USDC from the v3 vault | `0xbd59a19e16768c771ebf33b135385b89ddab8b05f5560d42088152b34b1d71e5` | 76541619 | |
| withdraw EURC from the v3 vault | `0x315aa9aeb3b6e4ac167be06d82d938bd41c529cdf47a6ce288068e72931e0897` | 76541623 | |

## Feed refresher (2026-12-10)

`keeper/feed-refresher.mjs`, signed by the feed owner `0x0B9559b67F06F9e04F88423c6d67F3cA715DB4c4`, run on the project
owner's machine until 07:25:48 UTC, then on Railway (section "Feed refresher moved to Railway" below). Full local log:
`bench/results/2026-12-10/feed-refresher.log` (56 updates, all status 1; 13 sends refused by the public RPC with
"eth_sendRawTransaction does not exist", each feed updated on a later pass; paused from 07:18:25 UTC, last update 07:18:08). Paused from 05:19 to 06:01 UTC
for the proof and the benchmark: no update in that window; the proof scripts posted their own prices.

| Time (UTC) | Feed | From → to | Why | Block | Transaction |
|---|---|---|---|---:|---|
| 04:57:43 | cirBTC/USD | 38,146.99 → 48,842.79 | age | 76541992 | `0xf3b49de5616ef035d0b4a92d4b39c835a7d4cfe28aa7b511511b1fdb1f141721` |
| 04:57:45 | cirBTC/EUR | 45,166.03 → 44,900.08 | age | 76541995 | `0x55ad2b3f863f5421706981f03b9f64ece382aff6843d70c842be1bd7ffda0284` |
| 04:59:58 | cirBTC/USD | 48,842.79 → 48,777.20 | move | 76542262 | `0xa42e83a4a47416c58859da6053609a87b2204b2b82942ab63fd80e2996ae7ca1` |
| 05:00:00 | cirBTC/EUR | 44,900.08 → 44,844.41 | move | 76542265 | `0x7fa3f1214637e2c72711f86f52de4208fdb22d0fd3959b485ed9d9dc1fcaa054` |
| 05:10:21 | cirBTC/USD | 48,777.20 → 48,731.90 | age | 76543508 | `0x024834f0c78184ccd60213cafe95882be809f115238e20ddb1e02225b44e9dd9` |
| 05:10:54 | cirBTC/EUR | 44,844.41 → 44,796.75 | age | 76543573 | `0xa0ced945fd5a328704c1a63bfc5ce7b17c956b83ae2c19c1c6746ac3367fbc36` |
| 05:16:06 | cirBTC/USD | 48,731.90 → 48,783.42 | move | 76544197 | `0x7d7c4c473ee3d0b95931bb1f367605da36341975b0f81fff7031e8b8747d4c05` |
| 05:18:43 | cirBTC/EUR | 44,796.75 → 44,854.60 | move | 76544511 | `0xdd2edfab0909b604d82d72b40d2a095e65cac946df7e5e56b17ed1e5e64b529a` |
| 06:01:24 | cirBTC/USD | 48,619.78 → 48,764.70 | move | 76549633 | `0xf196dbfb5d0a4e6e3f107eed9ee189636115b0b84841726be4846a279f1b472f` |
| 06:01:25 | cirBTC/EUR | 44,687.70 → 44,820.35 | move | 76549636 | `0x544ac79340949129518d90b14f3fe3a660ba48f29ceb0bfd54d81fd842886906` |
| 06:02:59 | cirBTC/USD | 48,764.70 → 48,818.52 | move | 76549825 | `0xb5b212ee3c663e4c30944fe8884d04cd400910332a9f4e8843cf99377ac22c1c` |
| 06:05:36 | cirBTC/USD | 48,818.52 → 48,746.41 | move | 76550138 | `0x013bbf2f3909fb125907b047f7d6512814ed1152d1b3bf1b195109a3dc1d03f7` |

Later local updates are in the same log.

## Feed refresher moved to Railway (2026-12-10)

Since 07:25 UTC the feed refresher runs as its own Railway service, `feed-refresher`, in the keeper's project. It uses the same
image as the keeper, with `HEDGORA_ROLE=feed-refresher`, and signs with the same feed owner
`0x0B9559b67F06F9e04F88423c6d67F3cA715DB4c4`. Setup: [keeper/README.md](../keeper/README.md#feed-refresher-on-railway).

Switch-over, with no window where two copies could send:
- 07:18:25: local copy paused (pause file); it logged "due but paused; nothing sent" from then on;
- 07:18:27: Railway deployment `0178351d` started; start line at 07:18:52 (feed owner, both feeds, Coinbase, 0.1 %, 10 min);
- 07:25:27: first update sent by Railway (nonce 271, block 76559684, tx `0x4244b2f54e91f1c8ab135a1531acfafc30d09935d1fa852e49209d2d7c7d3756`);
- 07:25:48: local copy stopped; no `feed-refresher.mjs` process left on the machine.

Every `PriceSet` on both feeds from block 76559600 to 76561566, read on chain with `eth_getLogs`:

| Time (UTC) | Feed | Nonce | Price | Block | Transaction |
|---|---|---:|---:|---:|---|
| 07:25:27 | cirBTC/USD | 271 | 48,528.83 | 76559684 | `0x4244b2f54e91f1c8ab135a1531acfafc30d09935d1fa852e49209d2d7c7d3756` |
| 07:25:31 | cirBTC/EUR | 272 | 44,635.67 | 76559692 | `0xf69767aed18529d785eb0adb02eaa35b416345d58bbfc0d57ca59674717e684f` |
| 07:26:02 | cirBTC/USD | 273 | 48,615.64 | 76559754 | `0xabf82e5d44d0bd521749fda0ca8d3e204edcd0d3e9640bd0b89de0bcca6d93fe` |
| 07:26:06 | cirBTC/EUR | 274 | 44,714.20 | 76559762 | `0xba5801c3502ec94ecd156454ff342a14b2c3f7eaf6f24b9a61766777546fc744` |
| 07:27:07 | cirBTC/USD | 275 | 48,552.38 | 76559884 | `0x8ab7bcbc4c4fbd3c1d0670d252157c0332024b12a8740538ab6735117c441c57` |
| 07:27:11 | cirBTC/EUR | 276 | 44,659.30 | 76559893 | `0x4f37bbe0560fc92a166b916d816b9770e55c52a06f57a84d2865ea8560275e7c` |
| 07:30:47 | cirBTC/EUR | 277 | 44,613.90 | 76560324 | `0xfa4da56f917c58848c310e18d8d4c31e1621678d9f7a61430fdaa115edbf17f2` |
| 07:31:21 | cirBTC/USD | 278 | 48,472.36 | 76560393 | `0x3b6a35469ce58c40482e76d200dbd06a3797bc10a79ff2edd2721f09e227a762` |
| 07:32:56 | cirBTC/EUR | 279 | 44,565.27 | 76560583 | `0xbbffcec15a9b94a78ef3f4ed0093dc5b2ba5e5227391a6915f981f9748e81eaf` |
| 07:34:28 | cirBTC/EUR | 280 | 44,618.36 | 76560766 | `0xce79c42fece0eef4ba67c785ac2a49fab66155b9d22236b4d4f0401953451a5e` |
| 07:35:59 | cirBTC/USD | 281 | 48,540.62 | 76560949 | `0x31b5fa0f21f58e1a75d6f440cbb016ca503497934371df9e9470d9584dd11c98` |
| 07:37:31 | cirBTC/USD | 282 | 48,481.36 | 76561132 | `0x57a4169d1746d7cecd3dbd6e253f3871e8750397a9eeac20dafc3c9f224ba499` |
| 07:39:36 | cirBTC/EUR | 283 | 44,565.07 | 76561383 | `0xfff1281af9026adbb0afd086c3b77b0abb50b8ec83982e11bcf4220a5bfe5c5e` |

All 13 were sent by the feed owner. Nonces 271–283 are contiguous with no repeats, and the account's next nonce was 284, so
the feed owner sent nothing else. Each update used 40,453 gas at 25 gwei (0.00101 USDC). The service log for those
13 transactions shows no failed send; each send also logged "feed owner low on gas", because the balance was under
1 USDC (0.7250574 USDC at block 76559879, 0.715955475 USDC at block 76561566).

Keeper check, 07:25:48–07:40:48 UTC (15 minutes after the local copy stopped): 450 keeper rounds on Railway
(deployment `b5e122de`, started through `start.mjs` with the same keeper address and `allowlisted=true`). There was no
`StalePrice` and no warning or error; every round read `NotActive` for policies #1–#7 and `AboveTrigger` for the live
policies #8 and #9. `quote()` at block 76561566 gave the same, and the feeds were 222 s (USD) and 97 s (EUR) old.

## Feed refresher threshold 0.5 % (2026-12-10)

`FEED_DEVIATION_BPS=50` set on the Railway `feed-refresher` service at 08:19:42 UTC (commit 6a3f342). Start line of
deployment `3b6663fb` at 08:20:03: `minMove="0.5 % (FEED_DEVIATION_BPS=50)"`, `maxAge="10 min"`. The keeper service
(deployment `72897041`, same commit) started at 08:19:49 and logged no `StalePrice` and no error afterwards.

Window: block 76566369 (08:21:09 UTC) to block 76570099 (about 08:52 UTC), 31 minutes, read by `eth_getLogs` on
`PriceSet` of both feeds:

| Feed | Time (UTC) | Nonce | Price | Why | Transaction |
|---|---|---|---|---|---|
| USD | 08:28:37 | 317 | 48,238.36 | age | [`0x967620ab…`](https://explorer.testnet.arc.io/tx/0x967620ab6c939dc04cc45a8c84d0038e7ffdd78e6aebd46d1efaeb0d5c702d6a) |
| EUR | 08:29:42 | 318 | 44,456.27 | age | [`0xdef38d9a…`](https://explorer.testnet.arc.io/tx/0xdef38d9a6d838d04db957d2ff050b3c6b24e5807e9a365f515f7fbc1c8613f76) |
| USD | 08:38:48 | 319 | 48,122.33 | age | [`0x95980788…`](https://explorer.testnet.arc.io/tx/0x95980788d5466b9e4f703acbe9540a9f42f05385649efab6f2749e3087470b96) |
| EUR | 08:39:53 | 320 | 44,349.51 | age | [`0x92472153…`](https://explorer.testnet.arc.io/tx/0x924721538032fdc6134695b68010613b1cacf0652741a0cb069a476e42e402db) |
| USD | 08:48:01 | 321 | 47,876.33 | move (−0.51 % after 9 min 13 s) | [`0x31323954…`](https://explorer.testnet.arc.io/tx/0x31323954a2e118d5091781f9e9bb79bb32c08027681657b436c8d3b3f8995460) |
| EUR | 08:48:35 | 322 | 44,105.79 | age | [`0xa73e398b…`](https://explorer.testnet.arc.io/tx/0xa73e398b0c0c6da0835f4c3a2173840de982a52f428b793363cc7a4a9624e05c) |

6 updates in 31 minutes, all from the feed owner, nonces 317–322 with no gap: about 12 an hour, against 37 an hour
(local) and 55 an hour (Railway) at 0.1 %. In a quiet market the 10-minute age rule sets the floor (2 feeds × 6 an
hour); a move above 0.5 % adds updates only when it happens before the feed is 10 minutes old.

Cost: the feed owner's balance went from 40.678537 to 40.676515 USDC over the last two updates, 0.00101 USDC each
(40,453 gas at 25 gwei, as measured before). At 12 an hour that is about 0.29 USDC a day, so the 40.68 USDC balance
lasts about 140 days if the market stays quiet; at the 0.1 % rates above it would have lasted 31–46 days.

## Cleanup 2026-12-10: proof policies stopped, funds back to their owner

Policies #8 (USDC) and #9 (EURC) of the B1 proof on v4 belong to the proof "protected" wallet
`0x42614A8782C36D94125d995f14BD12260e6E31D4` (not the bench wallet: `policy(id).owner` on chain). A scan of every
policy on v3 (ids 1–6) and v4 (ids 1–10), and of the reserve of every owner, found money only there. Each step was
signed by that wallet; every withdrawal went to that wallet. No transfer between wallets.

| Step | Policy / token | Amount | Block | Transaction |
|---|---|---|---|---|
| `revokePolicy` | v4 #8, USDC | 10.173105 to the reserve | 76564816 | [`0x1e4098ba…`](https://explorer.testnet.arc.io/tx/0x1e4098bac822bec70929204a4b7b6ada8b80a3decc6bc43a9d3f8efce8cf4a22) |
| `createPolicyWithDepositPermit` (UI, reserve-first run, below) | v4 #10, USDC | 3.004022 from the wallet | 76565234 | [`0x4668a587…`](https://explorer.testnet.arc.io/tx/0x4668a58792cf3ec9b2ba329ba79a1224e59fc611f024e74694a4a438ccd734df) |
| `increaseAllocation` (UI) | v4 #10, USDC | 19.245978 from the reserve | 76565238 | [`0x711f199b…`](https://explorer.testnet.arc.io/tx/0x711f199b408162bc419c3c84c8b343c113244ec42f49f4e526039972b0fc3d40) |
| `revokePolicy` | v4 #9, EURC | 15.000000 to the reserve | 76565264 | [`0x7baf4043…`](https://explorer.testnet.arc.io/tx/0x7baf404380aca41c2da1206f11504a90d27bbd7a6c8a8fc751ee509299ba9430) |
| `revokePolicy` | v4 #10, USDC | 22.250000 to the reserve | 76565267 | [`0x18bb75f0…`](https://explorer.testnet.arc.io/tx/0x18bb75f0b1629048b9fe7636f6c39b6fc6cbc3f18a0f11070145a7d01e3c8fba) |
| `withdraw` to `0x4261…31D4` | USDC | 22.250000 | 76565270 | [`0x8e844350…`](https://explorer.testnet.arc.io/tx/0x8e844350e0ddb4d21baf11a1dd2a5aee2e746093b58a3ae020edc1a38c5cb3f7) |
| `withdraw` to `0x4261…31D4` | EURC | 31.172973 | 76565273 | [`0x1f957c70…`](https://explorer.testnet.arc.io/tx/0x1f957c70124b356a3884e3167b28bbb2a91e9966b8311f89aae9a11a9d299e1a) |

After: `quote(8)`, `quote(9)` and `quote(10)` return skip 1 (`NotActive`); a new scan shows no live policy and a
zero reserve for every owner on v3 and v4. Record: `bench/results/2026-12-10/recover-v4.json`
(`node bench/recover-funds.mjs run v4`; `status v3` and `status v4` read the state without sending).

**Reserve-first run.** Between the two cleanup steps, policy #10 was made through the UI from the reserve freed by
#8 plus 3.004022 USDC from the wallet: 3 wallet prompts, as the page showed (permit signature, create, add from the
reserve). Details: [USABILITY_TEST.md](USABILITY_TEST.md#5-reserve-first-preset-switch-and-term-help-2026-12-10).

**Keeper key.** The `KEEPER_PRIVATE_KEY` line was removed from `keeper/.env` on the project owner's machine; the key
stays in the Railway keeper service only. `bench/keeper-gas.mjs drain` and a local keeper in `bench/price-drop.mjs`
now stop with a plain message ("Nothing was sent.") when it is not given in the shell.

## Transfers between project wallets (2026-12-10, v4 work)

Only the two kinds agreed with the project owner: market liquidity for the proof from the bench wallet, and the keeper's
gas taken away and given back for the permissionless phase. Read back with `eth_getLogs` (ERC-20 `Transfer` between
the project wallets since block 76,541,000) and from `keeper-gas.json`.

| What | From → to | Amount | Transaction | Block |
|---|---|---:|---|---:|
| Market liquidity, B1 proof (mock-usdc) | bench `0xe562…63d9` → deployer `0xB154…28Be` | 4.154950 USDC | `0xc6d42399669f9acdb1fb529ddf2fdbfeb44ff3710c06f0581fc2299b20d14ec1` | 76544820 |
| Market liquidity, benchmark (mock-usdc) | bench → deployer | 14.003344 USDC | `0x5835423649ea8e3d0c7da9e783b5f539f983599a8a036a676da50db46658cfc6` | 76545858 |
| Keeper gas taken (benchmark attempt 3) | keeper `0xeB54…0089` → bench | 76.385474937344309338 USDC | `0xbf928f14a1d2471ee127ca3721c890885770933ad03baa7d3954a9764bc695ca` | 76547760 |
| Keeper gas given back (same amount) | bench → keeper | 76.385474937344309338 USDC | `0x52a7ec2e5466cc02d1391219654597b41f107c78c0fbf18d5c81d0404526a95e` | 76548002 |
| Keeper gas taken (permissionless phase) | keeper → bench | 76.356514212344309338 USDC | `0xec7cae8f9ae0718259ba28a98329715f68aa41bf473b2c593b4827fc28727b9b` | 76549305 |
| Keeper gas given back (same amount) | bench → keeper | 76.356514212344309338 USDC | `0x3d2c368e47a68514330fbb97c2ab6011fb904de7119f07c37072738450a95871` | 76549560 |

The EURC liquidity was supplied by the protected wallet from its own EURC (market deposits, not transfers between
wallets): 4.206717 EURC `0x8b94d06d8a3409b4fa1690be59e62eafdefd52cf4f98e7830acd4e0a5d894fcb` (block 76544886) and
15.618019 EURC `0xd4078372175b2a73519c8ca645f0d2e58c495fc7788ecbda017fcdad3c21ae52` (block 76545978). The bench wallet
kept its 4.17 EURC for the B1 liquidation.

## Test market liquidity (2026-12-17)

The four test markets could no longer lend the default test loan (about 9.99). The project owner funded the deployer
`0xB154F7928c3C38b2e44AaED02b63ee47952228Be` from the Circle faucet, and it supplied the markets. `supply` has no
withdrawal: the amounts stay in the markets and leave only as loans.

| Market | Before | Supplied | After | `supply` transaction | Block |
|---|---:|---:|---:|---|---:|
| cirbtc-usdc | 7.97 | 19.74 USDC | 27.71 | `0xbb89c90b78d4e1f28ee498a560b91c9f5ae62ed5ed38222cbb5ae9e85417b96a` | 77793359 |
| mock-usdc | 5.56 | 19.74 USDC | 25.30 | `0x7cb5fc7479f3143c5dd0f8649ab08a9ccb61fad342ddd8244d41f517f4454016` | 77793366 |
| cirbtc-eurc | 7.74 | 20.00 EURC | 27.74 | `0xe45f9afa1798881279afad27e61cbf3f9a75231e23a2e7ddb5707d069ec5186f` | 77793374 |
| mock-eurc | 0.99 | 20.00 EURC | 20.99 | `0x5a8134d045dd7fcf6da4bb858d2a14bda2c7882b370484f768b7d6ea8f34d604` | 77793382 |

## B1 proof on v4: protected loan survives, unprotected loan is liquidated (2026-12-10)

`bench/proof-v4.mjs` on the mcirBTC markets (`mock-usdc`, `mock-eurc`), base price = the feed's live price at setup
(48,783.42 USD, 44,854.60 EUR). Feed refresher paused; no other v4 policy was live (the hosted keeper's rounds showed
`policies=0`). Full record: `bench/results/2026-12-10/proof-v4.md` (generated from `proof-v4.json`); summary in
[JUDGE.md](../JUDGE.md#60-second-proof). All 22 transactions re-read with `eth_getTransactionReceipt` (status 1,
right contract, expected event).

| | USDC (policy #1) | EURC (policy #2) |
|---|---|---|
| Create with permit (funds 4.55, max 2.26) | `0x7f1d5aae553bd4679d4234c13715c88e5a0d8bd349f48321a992cbc93230a813` | `0x1ccf74d0197e89ddc6c42a86d48a082f15399e5f066664e8b6c9f51ab88afea4` |
| Price step 1 (both HF 1.15) | `0x727ffd8cc1b8cdd081507f88e450fa42bd788d53b4941c095a3f13eabea96d6e` (block 76544945) | `0x06a73bc14fda42014649420965c9c1eda3cff0278c4f4a582f430aa66cd73f54` (block 76545208) |
| Keeper execution | `0x046f73512d80013bf40ccf0168b77b18954807788ce57714a35d527cf88df51f` (block 76544951, 3 s), 2.25, HF 1.15 → 1.4154 | `0x0e5b9710212a9f54e997aa912654d54c288e0c22a55a1578adc5d3d4ca865ed2` (block 76545212, 2 s), 2.25, HF 1.15 → 1.4154 |
| Price step 2 (unprotected HF 0.95) | `0x508b8743ba534b1843d81b9a7c6d88c908bfa9e947670135f39f9e983ba402dd` | `0xbf3f16cf59d5755e99e765947b59b993bb716e0a923130b15f7d44a22c79e226` |
| Second execution (2 s after the cooldown) | `0xcd9f57d0e4f6632d2a7d22f013eff071b7baaac234094c49de535df7e06a8252`, HF 1.1692 → 1.52 | `0x57aa4265dd049d950cee46243dd7e7d9c78bc0c4b3c4cbf42d0fcdc7c85617a5`, HF 1.1692 → 1.52 |
| Liquidate protected (simulated) | reverts `NotLiquidatable` at block 76545081 | reverts `NotLiquidatable` at block 76545339 |
| Liquidate unprotected | `0x1b67ec4f7e305c4807cc723f908cbac78329c290fcf2800d0e4b4cd50dba069e`, 6.000002 USDC | `0x36b0f88332c480bdbce5e8d71d7f0209865df9cafb61df4dfd69e2599bcf6012`, 4.174649 EURC |
| Restore base price | `0xc5b9292b996bed57b156bfd28a8c22dc52c123d3bc0e3413e4e78b0df667a1a9` | `0x6e2f0d0c5dc5d7385180fbb3826cf46e5a4190de2370c96edfad5ffbb736ac74` |
| Revoke policy | `0x2542fc8b05d8021488fc59bf44ba2f36209bbcaca4ad682411fba15c2994c347` | `0x67173e137103ebd83a29d5bce279b1b7cc05c1d9b002d55a26209ae507f58760` |

The script's first version stopped watching 60 s after price step 2, before the policy cooldown ended, so the USDC
second execution was filled from chain logs afterwards (`proof-v4.mjs second USDC`); the EURC run already waited
through the cooldown.

## Minimum repayment on chain: `RepayTooSmall` (2026-12-10)

Policy #3 on the protected wallet's mock-usdc loan (debt 7.500009), funded with 1.50, max 5.00 per repayment
(`0x29804ff9a2ade939f0c23fcf2c6e1e35ce7227307947efb0507cad2efa97db13`). Price step
`0xb9e63de170bd2db4d911c717ad91d8e6e7b6980f0ece21c58ce7a479bc7b1819` at block 76545400 → HF 1.15. `quote(3)` at that
block: skip `RepayTooSmall` (11), desired 2.109378, amount 1.49, tip 0.01. A third-party `executeProtection` simulated
at that block reverts `NotExecutable(11)`. No `ProtectionExecuted` for policy #3 from block 76545400 to 76545524 (64 s);
the hosted keeper's log lists the policy in 33 rounds, 31 with skip `RepayTooSmall`
(`bench/results/2026-12-10/keeper-log-repaytoosmall.log`). Price restored
`0x482796076fbdc3adfeb345793f0256e5a1bed994b18c621616ffec6983d8f26c`, policy revoked
`0x31cf002caa4dcd80cfea86572f1d681875991ed522cfb48dbd8fa8dc012309fa`.

## Latency benchmark on v4 (2026-12-10)

`bench/results/2026-12-10-v4/` ([README](../bench/results/2026-12-10-v4/README.md)): policies #8 (USDC) and #9 (EURC)
on the protected wallet, 32.00 loans at HF 1.60 at the live Coinbase price, max 5.00 per repayment, no cooldown.
Hosted keeper: 12 of 12, p50 2 s, p95 3 s. Permissionless, keeper wallet at 0 gas from block 76549305 to 76549560,
executor `0xe56215b0b64bca8Bb0ee456314C0a8b32beC63d9`: 5 of 5, p50 1 s, p95 2 s; keeper nonce 498 and balance 0
before and after every run (`keeper-guard.json`). All 34 transactions re-read by `bench/verify-runs.mjs`.

Earlier attempts the same day, kept with a README each:
- `attempt-1/`: 10 of 12 on policies #4 and #5. The cap-binding drop to HF 1.05 made the keeper repay twice in one run
  (no cooldown), so by run 11 the loans asked for less than 2.00 and v4 refused them (`RepayTooSmall`). Policies #4 and
  #5 revoked (`0x38b9fc45804f142472a30cb97c8b3499c8c57aea3a4d0a8f5c565014139f5de8`,
  `0x394a960a613cf861f6659d1df6747c487fbfc8bb4d6b41013efd2fc1063f93ef`).
- `attempt-2/`: the keeper-gas drain was refused by the RPC and the chained command went on; permissionless run 1 was
  executed by the bench wallet while the keeper's own transaction reverted in the same block
  (`0x276083c02f49ec86038e9814ed4bac26d5d0e99aebff68dae36c684855b91733`); the guard marked it failed and stopped.
- `attempt-3/`: 17 of 17 on policies #6 and #7, superseded: the base price was a drop price left by attempt 1
  (2,504–7,327 USD), not the live price. Policies #6 and #7 revoked
  (`0x5633d03498c6bd34f6067a8fa7af558d46e419ca8b47a31d1a9c3565111e6ffa`,
  `0x71b4dadbdd609e76c8bdd381e44a4e5f9e3ab5f7bf7b62db1a41f18af93d0655`).

Policies #8 and #9 stay live after the benchmark (the hosted keeper watches them at the live price).

# v3 deployment (replaced by v4 on 2026-12-10), 2026-12-09

Manifest: `contracts/deployments/arc-testnet.json`, deploy block 76,443,788. Deployed with
`contracts/script/deploy-testnet.mjs` by a new deployer, `0xB154F7928c3C38b2e44AaED02b63ee47952228Be` (the v2 deployer's key is not
available). All 14 contracts are source-verified on the Arc Testnet explorer (Blockscout, full match), checked on
2026-12-09 via `/api/v2/smart-contracts/<address>`. v2 is kept in `contracts/deployments/arc-testnet-v2.json`.

## Roles (read on chain by `eth_call`, 2026-12-09)

| Check | Value |
|---|---|
| `ProtectionManager.owner()` / `pendingOwner()` | `0xB154F7928c3C38b2e44AaED02b63ee47952228Be` (the v3 deployer, by decision on testnet) / none |
| `vault()` / `executor()` | `0xfFE873cDaAF1755268FC130E8d61fc7d79c9B903` / `0xebF155711b2668e533fbb45130961550b3e44183` |
| `ReserveVault.manager()` / `executor()` | the manager and executor above |
| `RepayExecutor.manager()` | the manager above |
| `isKeeper` keeper `0xeB54…0089` | true |
| `isAdapter` for the four adapters (cirbtc-usdc, cirbtc-eurc, mock-usdc, mock-eurc) | true ×4 |
| `supportedToken` USDC / EURC | true / true |
| `maxOracleAge` / `paused()` / `MIN_TIP` / `ADMIN_DELAY` | 3600 s / false / 10,000 (0.01) / 86,400 s |
| Mock feed owners (cirBTC/USD `0x5B234eFa8e6A9A2De78C123B4db39c147711263C`, cirBTC/EUR `0x629B6C38b64Edf89b67A1AD23E4054Ca318028D5`) | feed-owner wallet `0x0B9559b67F06F9e04F88423c6d67F3cA715DB4c4`, not the keeper |

The deployer and the feed owner were funded from the bench wallet `0xe562…63d9`: 5 USDC
(`0x8755e919b6a7e0fa88fd2ba08c7feecc31d7cd277cd0cb9e76ce441b0f268e22`) and 1 USDC
(`0xcc1bd04a3bb6dda9fd55509fe6af6f6040f194a72f570293e0352e98ed59bd19`). Keys live only in the git-ignored `.env` files.

## Transactions

| Step | Transaction | Block |
|---|---|---|
| deploy ReserveVault | `0x77dd4afda396a455c4fc4eecaf6965d8c15e46cebb34a4b828a18504693db47d` | 76443788 |
| deploy MockCirBTC | `0x2d09f5ffec71e70bb0b036d236d990fa08793031c2f8424cfacc0d5385d8529c` | 76443791 |
| deploy MockFeed cirBTC/USD | `0x6af3fe29162b858ef7718f369a37eaba8265168dc6da79aacf162f489b369bee` | 76443795 |
| deploy MockFeed cirBTC/EUR | `0xff4bc68d6b87d43f5e878befb07eab768a86a58b78dc278460a0eb720d8dfbf2` | 76443798 |
| deploy MockMarket cirBTC (Circle) / USDC | `0xe604db8377d2a1453e48c3f5be224f02f3498930cd936b81cb98e49b8b847424` | 76443800 |
| setBorrowRate cirBTC (Circle) / USDC | `0x7ff65eea4ee45a6da93688c34825bce2c6dd7fa1781fa5047957918e5a59943a` | 76443803 |
| deploy Adapter cirBTC (Circle) / USDC | `0x4e61a0db59267232a03d53dcf630542d44e095723b83afc2191440180e3bf1e2` | 76443806 |
| deploy MockMarket cirBTC (Circle) / EURC | `0x530dec2e460a52f3e08206d7c1161f60f4da88b8933015f732884d3fec03da5e` | 76443809 |
| setBorrowRate cirBTC (Circle) / EURC | `0x7a29011e8c06488903868b59cfac219ab06a73397bc5e74282eae381b70d091a` | 76443811 |
| deploy Adapter cirBTC (Circle) / EURC | `0x9970333f75f50af536d46aae193678ae4b9c1ab84540c1df4ac5b2e103857e01` | 76443813 |
| deploy MockMarket mcirBTC (fallback) / USDC | `0xa42c204b9eb9ac5fc8dee3af96916697a7510324b0bff4ace01c5234341e1f36` | 76443816 |
| setBorrowRate mcirBTC (fallback) / USDC | `0xdec4c43124beec89e0b1bba40cca89f7b7df1d5cac7d21e692716f18c588da5f` | 76443850 |
| deploy Adapter mcirBTC (fallback) / USDC | `0x9e765995da6220c60150a35420d787090d07f23621e9dcc984f36fff6537c3f5` | 76443853 |
| deploy MockMarket mcirBTC (fallback) / EURC | `0x40950356561d689a97679b5dd8d41878dbdfb97759affd6724857276248a0070` | 76443856 |
| setBorrowRate mcirBTC (fallback) / EURC | `0x64f61ca4956502aaa411204c1ab94e81427273febcbfaee6840989d3f45c1da4` | 76443859 |
| deploy Adapter mcirBTC (fallback) / EURC | `0x6f7068bb5bc293ac33ee39065bce4f224b1153946558b6de251f5c8625b6687c` | 76443861 |
| deploy ProtectionManager | `0xcec7113fbdd82a926a9bf80e7f3ddf08ff0cb583f5519589fe58f3c8b329f9f0` | 76443864 |
| deploy RepayExecutor | `0x96658ed31ab21bbc68489b002285fa3993810f2abe72bb479be3cf14b5287f77` | 76443867 |
| bindExecutor | `0x258b1df1af78204516a69fc6724cb374e3c35cc0168921a867c23b0b0d794412` | 76443869 |
| vault.bind | `0x9489d61b873c0729cf657dcb379ee8fd305c4402f5f9d674e9b2e93f4358d21a` | 76443871 |
| setKeeper (keeperOnly policies) | `0x8e557cd68715c29b94a7ad63e26f97f7e6b8743aac34f0b1a8943aa5726626bf` | 76443874 |
| feed cirBTC/USD owner -> feed owner | `0xaf4f27fc7c6ef161d75a5fab48d879323212a1c15f03814600ba0d4e79bc4d67` | 76443877 |
| feed cirBTC/EUR owner -> feed owner | `0x78374013bb4ead56879613f684dcc60bc0d5473d65bf204cb368a513a92ee05c` | 76443879 |

## Abandoned first attempt

A first run on the same day stopped at the first `setBorrowRate` (`0xdce7b9610bc56610136aacb00f34b89c7c16ae3496c1e2fc34b51df972b71b24`): out of gas,
because the gas estimate ran in the same second as the market deployment, before `accrue()` had storage to write. The
script now adds 50 % to every estimate. These contracts were never wired to anything and are not used:

| Contract | Address | Deploy tx |
|---|---|---|
| deploy ReserveVault | `0x4179b9c5a47e120fe8d603985e97fa4efcb2408e` | `0xd6dc80ab184bad0f49c91295c493683fd910fc5cec13c94837681c8fb6b6653a` |
| deploy MockCirBTC | `0x1175b232a9a965d6a2c2a7c9168f4e0108e8cd54` | `0x02a5531bd8e20b84c4791b651ab8b588e4a7150f25946759e8e094206e754372` |
| deploy MockFeed cirBTC/USD | `0xf8855d2d3a41707411d309212a6f46029956c463` | `0xc1bdb1573b76628556e7e569bd83254c65104d81b09f8e3acf153487cc5af685` |
| deploy MockFeed cirBTC/EUR | `0xb96cc268f8a7c1cb0e88c17ce3b6060282371aeb` | `0xec6c07c8a293fec04412c8c8a11e140b3d0881d6bf26eeb93c77706204fcdaed` |
| deploy MockMarket cirBTC (Circle) / USDC | `0xdaea1fc5722b73707fcc01958ea4ad7af493c257` | `0x99b1201e7a639e64f81ac0c7d828e309f0a69e5996633ed66612808ef3558cc1` |

## Usability test and wallet cleanup (2026-12-10)

The usability test (`docs/USABILITY_TEST.md`) used the proof "unprotected" wallet `0x098Ca371DB842c725DE34a184BFF9aac743Ca9b1` and left a test loan on
mock-usdc, two revoked policies (#1, #2) and 7.55 USDC in its Hedgora reserve. Before the proof, the wallet was cleared with
`node bench/clean-wallet.mjs PROOF_UNPROTECTED_PRIVATE_KEY`. Every receipt has status 1.

| Step | Transaction | Block |
|---|---|---|
| liquidity: bench wallet approves 12.00 USDC to mock-usdc | `0x145cca6ae289605dc20e581e96cde31985f1bd88dea94cdb5f7f3561d8052cec` | 76511616 |
| liquidity: bench wallet supplies 12.00 USDC to mock-usdc | `0x94a23e8bd57aeb9b895ffacc013ec313fc3878b08610ea57834a58174390412c` | 76511619 |
| usability test: stop protection, policy #1 (revoke) | `0x6e86b615aab1405543e63be6d4ab6669270ca6b990a611d5f05c09600900eed6` | 76511824 |
| usability test: stop protection, policy #2 (revoke) | `0x8c350b976b02c5f0100b08320d8d4c90505f8ca4f827c298c13de4da920ea67b` | 76511868 |
| cleanup: approve USDC to mock-usdc | `0x84b0f445fe0dbe11a9a0c213d287756ebc9f81a45bf8c8688ac179017dcf8b96` | 76515016 |
| cleanup: repay the whole loan, 10.000051 USDC | `0x50bd7876a10ffd3d09fd494041fa87a0e496e303cfa48ec410a312de7ad28099` | 76515019 |
| cleanup: withdraw all collateral, 0.00025 mcirBTC | `0x393a7335591e8ec9b163ec607b285681fe0bca906505871482fdf7a2a6a92efd` | 76515060 |
| cleanup: withdraw the whole reserve, 7.55 USDC | `0x6f6266347513762531b94b07c0d67f7b8bfdf6f4a23b4206f7f309ce61c1701f` | 76515064 |

Read on chain by `eth_call` after the cleanup (block 76515093): `livePolicyOf` is 0 on all four adapters; `debtOf` and
`collateralOf` are 0 on all four markets; `freeBalance` and `allocatedBalance` are 0 for USDC and EURC; `allocation` of
policies #1 and #2 is 0 and both are `Revoked`. `policiesOf` still lists #1 and #2: a revoked policy stays in the contract's
history and cannot be removed.

## Permissionless execution on v3 with the keeper unable to send (2026-12-10)

Two attempts with the keeper "stopped" failed because a keeper instance was still running (below). The owner then agreed
to take the keeper wallet's gas for the phase (`bench/keeper-gas.mjs`):

| Step | Transaction | Block | Amount |
|---|---|---|---:|
| keeper `0xeB547BF08F04bcF8911dCCD0989175513a9E0089` → bench wallet, whole balance (fee 21,000 × 25 gwei paid by the keeper) | `0x5d98486a20e3d9663567ecb93849db4a38ba973715821b5d1e86c8d4c94972a4` | 76532367 | 76.455534162344309338 USDC |
| bench wallet → keeper, the same amount | `0x38cb3ca37882a4e25bede0f2d0c3f0fcd9965e5f8da462208a5eb890445e1d49` | 76532678 | 76.455534162344309338 USDC |

Read on chain with `eth_getBalance` and `eth_getTransactionCount`: the keeper had 0 wei and nonce 455 at block 76532367
and at block 76532677, and before and after each of the 5 runs (`bench/results/2026-12-10/keeper-guard.json`; the
ERC-20 view of USDC at `0x3600…0000` also read 0). With no gas it could send nothing; every execution in that range is
from the bench wallet `0xe56215b0b64bca8Bb0ee456314C0a8b32beC63d9` (`isKeeper` false):

| Run | Token | Policy | Price update block | Execution block | Repaid | Tip | Latency | Execution |
|---|---|---|---:|---:|---:|---:|---|---|
| 1 | USDC | #5 | 76532462 | 76532465 | 4.375001 | 0.01 | 1 s / 3 blocks | `0x1f52cae3b0835b9f24e2857de310e97f6fe8bc0eaafb13bd65fcd565122cfba4` |
| 2 | EURC | #6 | 76532494 | 76532497 | 4.375078 | 0.01 | 1 s / 3 blocks | `0x701b0af4d7dbd24c9e46a15f52e50a2195aa9fec31c65d95f3aa1260acf71292` |
| 3 | USDC | #5 | 76532533 | 76532536 | 3.41797 | 0.01 | 2 s / 3 blocks | `0xb2226d3d2bd4abc987f19e2f5712a88e9da8c29d3ba8edd73a42639c75eea3f3` |
| 4 | EURC | #6 | 76532598 | 76532600 | 3.418031 | 0.01 | 1 s / 2 blocks | `0x6a09995ab668967520dcbe8d62156d06e77ddf98beb32af7db9d0dd84ebb9ac1` |
| 5 | USDC | #5 | 76532649 | 76532652 | 2.67029 | 0.01 | 2 s / 3 blocks | `0xf1e5cc8f593c8e5478ce7d93d3e5e2d45cfb1d74d894b8ed842e544851fb95f7` |

5 of 5, p50 1 s, p95 2 s, 2–3 blocks; tip / gas 1.3999–1.4016; receipts re-read by `bench/verify-runs.mjs` (34 of 34 for
the day, `verify-runs.json`). Summary: `bench/results/2026-12-10/summary.md`, mode `permissionless`.

## Proof and latency benchmark on v3 (2026-12-10)

**Proof** (`bench/proof-v3.mjs`): protected and unprotected loans on cirBTC/USDC and cirBTC/EURC. The keeper repaid the
protected loans 6 blocks (3 s) and 4 blocks (2 s) after the first price step; the unprotected loans were liquidated after
the second step, and a liquidation of the protected loans reverts `NotLiquidatable`. Every transaction, block, price, HF
and gas figure: `bench/results/2026-12-10/proof-v3.md` (summary table in `JUDGE.md`, "60-second proof").

**Latency** (`bench/prepare-bench.mjs auto`, then `bench/price-drop.mjs` with `BENCH_START_KEEPER=no` against the hosted
keeper): 12 of 12 executed, p50 5 s, p95 9 s, p50 10 blocks, p95 19 blocks; policies #5 (mock-usdc) and #6 (mock-eurc),
owner `0x42614A8782C36D94125d995f14BD12260e6E31D4`. `bench/results/2026-12-10/summary.md`; all 24 transactions re-read by
`bench/verify-runs.mjs` (`verify-runs.json`). A first attempt (7 of 12, driver-side failures only) is kept in `attempt-1/`.

Funding, all from the bench wallet `0xe56215b0b64bca8Bb0ee456314C0a8b32beC63d9` as agreed with the owner, every receipt
status 1:

| Step | Transaction | Block |
|---|---|---|
| 0.0002 cirBTC to the protected wallet | `0x7b2003d6ef1b5367fa17037b69f622dd87d55bc613e1ec05324bf7791a260cd4` | 76523272 |
| USDC to the deployer for cirbtc-usdc liquidity | `0xbd91952a8782075cb2e535471043c55c2bf1b1a86b28a9eef8febd23af3a24fd` | 76523277 |
| deployer supplies 13.00 USDC to cirbtc-usdc | `0x13925673fe04f137b0d0f494eaefb30192bd019699737b622c48b40d64c90116` | 76523284 |
| deployer supplies 12.10 EURC to cirbtc-eurc | `0x02d258404c28c598d54a31ca7bb51cc74adf430cd046e38d2c1712fcd0ebc4da` | 76523425 |
| USDC to the deployer for mock-usdc liquidity | `0xeccc2903e3fc2d2d23d9d959f5cdb74c75cf6b82f13de40c7ed055be99f9ed60` | 76523739 |
| USDC to the deployer, 0.001386 (gas spent on a retried approve) | `0xb3665bd526689795df6ab83bb1fc427b89b80dd9755591a41e4f49810997ef19` | 76523776 |
| deployer supplies 9.00 USDC to mock-usdc | `0xd0447ac0b6161196a2b650c208e536885dfb5ed2749fa4cccd257cb86db56d2e` | 76523791 |
| EURC to the deployer for mock-eurc liquidity | `0x8a315b4454d88b63d256426fdc0967db2a29b334006c718de8586edb85a46cb8` | 76523888 |
| deployer supplies 21.00 EURC to mock-eurc | `0xbb1026ffb96abd1f20eb5f9a4d2dc10dd249700c1bb03c37a020e89e64e4deda` | 76523894 |

The bench wallet also paid the two liquidations (3.000001 USDC and 2.775001 EURC, see the proof). One setup borrow
(`0x2512ed602ca703104a7d6c333aeff5b558505bd065f8839a391312c207b3ecd4`, block 76523298) ran out of gas at the wallet's
estimate (121,588 of 121,873) and reverted; the bench scripts now send with estimate + 20 %, as the web app does.

**Side effect on the proof policies.** The mock markets share their price feeds with the cirBTC markets (USD feed for
cirbtc-usdc and mock-usdc, EUR feed for cirbtc-eurc and mock-eurc). Each benchmark run drops the price further than the
last one (the benchmark loan starts each run at a higher HF), so the later drops also brought the proof loans under their
1.30 trigger, and the keeper protected them. Read from `ProtectionExecuted` logs; all by the keeper `0xeB547BF08F04bcF8911dCCD0989175513a9E0089`:

| Policy | Transaction | Block | Repaid | Tip | Tip / repay | HF |
|---|---|---|---:|---:|---:|---|
| #4 (EURC) | `0xf4b321c7fada954b0a835f8007afd0221b998cf94920e911496bb22ecd262d6b` | 76524118 | 1.446770 | 0.01 | 0.691 % | 1.0197 → 1.6000 |
| #4 (EURC) | `0x125183b2da62ff33fe455fc0930b9a97ea9917ada051c8d9a2c758a74225c3d0` | 76524352 | 0.556127 | 0.01 | 1.798 % | 1.2500 → 1.6000 |
| #4 (EURC) | `0x0e75275f361368f744ed17796023d25d73d4f647a0273efb23cea3250ee87040` | 76524502 | 0.396164 | 0.01 | 2.524 % | 1.2500 → 1.5614 |
| #3 (USDC) | `0x66107922e4717c962287a4ad23be223b86a4afb39d414efafae73e4eaae4c642` | 76524840 | 1.564097 | 0.01 | 0.639 % | 1.0197 → 1.6000 |
| #3 (USDC) | `0x347468c4171d37d54a5683ffd9fbe774215828048c6dfdfb26bd43e8350d05c4` | 76524997 | 0.601216 | 0.01 | 1.663 % | 1.2500 → 1.6000 |
| #3 (USDC) | `0x2fd6ce6188e4f3a93255db447ddbb0a3bc12c8b23c3ede650f32748ecfcd9dce` | 76525140 | 0.107186 | 0.01 | 9.330 % | 1.2500 → 1.3157 |

The last execution of each policy used up its funds (allocation 0 afterwards, read on chain), so it repaid less than the
target needed. These small repayments show the known limit on tips (THREAT_MODEL T17): the 0.01 minimum tip is up to 9.3 %
of a 0.107 repayment. The app refuses "Max per repayment" under 2.00 and warns when funds fall under 2.00, but a policy
whose funds run low still pays the floor tip on the remainder; v4 refuses such repayments (`RepayTooSmall`, see the v4
section above). Since the v4 heuristic review the app's floor is 2.01 with the default tip: a 2.00 repayment plus its fee.

## Permissionless phase on v3 (2026-12-10): keeper not fully stopped

Before the phase, proof policies #3 and #4 were revoked (`0x91a923a12d4c85c22abb3daca0283046be2748e46e712e394fb061a1e6ecaea2`,
block 76526933; `0x4018e5907e10b4f21225a4ae0849974381b231be0b79a98edbe605a608ea283d`, block 76526956). Then 5 runs on
policies #5 and #6 with `BENCH_MODE=permissionless`, after the owner reported the Railway keeper stopped. All 5 were
executed by the bench wallet `0xe56215b0b64bca8Bb0ee456314C0a8b32beC63d9` (`isKeeper` false, read on chain), tip 0.01
each (= `MIN_TIP`), 1–2 s and 3 blocks after the price update; receipts re-read by `bench/verify-runs.mjs`
(`bench/results/2026-12-10/summary.md`, mode `permissionless`).

The keeper was **not** stopped for the whole phase. In runs 3, 4 and 5 the keeper wallet also sent `executeProtection`,
one block after the bench wallet, and each reverted `NotExecutable(AboveTrigger)` because the loan was already repaid:

| Keeper transaction | Block | Policy | gasUsed |
|---|---|---|---:|
| `0xd691370a604defbdc5cf143ea81dc70718b5bc994ca8f2e027b86c554f4206e6` | 76527122 | #5 | 86,593 |
| `0x93126ac349bdac18e70317f5b03ac76790239215d206b144ac836c2be819d731` | 76527159 | #6 | 83,953 |
| `0xfb5863762e8d7c94e9222918d3249b3e2faf69ce8efe61d11c1d380611bbe8cd` | 76527204 | #5 | 86,593 |

Runs 1 and 2 (02:53:17 and 02:53:29 UTC) saw no keeper transaction, so a keeper instance started between 02:53:31 and
02:53:45 UTC. The phase therefore shows execution by a wallet with no role, but only runs 1 and 2 show it with no keeper
running. The driver now reads the keeper's nonce around every permissionless run, fails the run and stops if it moved.
The phase was repeated with the keeper's gas taken away (above).

**Second attempt (same day, after the owner removed the Railway keeper deployment).** Runs 1 and 2 were executed by the
bench wallet. In run 3 the keeper wallet executed policy #5 itself, 3 blocks after the price update:
`0xd6ec320e18ecf1d504f9917fe21ebedcc685c3cb5893c3a734e48edfa7ae2c2f` (block 76528033, 03:01:23 UTC, status 1). A keeper
instance was still running. The driver then hung on the losing executor and was stopped by hand; details in
`bench/results/2026-12-10/attempt-2/README.md`. Note: a keeper simulates before sending, so when it loses a race by more
than a block it sends nothing; the absence of keeper transactions in a run does not prove the keeper was stopped.

# v2 deployment (replaced by v3 on 2026-12-09), 2026-12-05

Manifest: `contracts/deployments/arc-testnet.json`, deploy block 75,762,973. All 14 contracts are source-verified on the
Arc Testnet explorer (Blockscout, full match). v1 is kept in `contracts/deployments/arc-testnet-v1.json`, marked deprecated.

## Roles (read on chain at block 75,765,307)

| Check | Value |
|---|---|
| `ProtectionManager.owner()` | `0x6908c98155284A07b44a53e796592e602F7b446B`: the deployer. Testnet: the deployer 0x6908…446B remains owner by decision; a mainnet deployment would use a new multisig. |
| `pendingOwner()` | none yet |
| `isKeeper` keeper `0xeB54…0089` / stranger `0xE48b…bfc6` / v1 deployer `0xF964…6a57` | true / false / false |
| `isAdapter` for the four adapters (cirbtc-usdc, cirbtc-eurc, mock-usdc, mock-eurc) | true ×4 |
| `executor()` / `vault()` | `0x18E337…42B8` / `0x4b3260…999C`, matching the manifest, the app and the keeper |
| Mock feed owners (cirBTC/USD, cirBTC/EUR) | keeper wallet `0xeB54…0089`: handover txs `0xa5f61b09083ca4692210442be89b70467110aac96e1eef8f46a210824f1a7dda`, `0xab60bbd644d9b296cfa9b8fdd25050b5d2bd418bc92f531fa1eba468e13fe61b` |
| `maxOracleAge` / `paused` | 3600 s / false |

The deployer was funded from the demo wallet (`0xedd5a899dc297ec54d6bdeb2173d552767610119e1e4201e545163f5bc792ab3`). Its key
lives only on the operator's machine, outside the repository.

## Permissionless execution with a tip: Pass (Arc Testnet)

Position on the **Circle cirBTC** market (`cirbtc-usdc`): 0.00014991 Circle testnet cirBTC (`0xf0C4…32BF`) as collateral,
4 USDC borrowed. Policy #1: trigger 2.20, target 2.60, max 1 USDC per run, 3 per day, tip 50 bps capped at 0.01 USDC,
open to anyone (`keeperOnly = false`).

| Step | Transaction | Block |
|---|---|---|
| Circle cirBTC to the demo wallet | `0xc109a9b81bfdf1dc53da0bc13f508c69ca80b01f4aeade0f245383f2a7859fb9` | 75763897 |
| Approve cirBTC to the market | `0x922092f55e7508b7c369d0be16c7480adcee7669ba2da1019f89f67498a929db` | 75763900 |
| Deposit 0.00014991 cirBTC | `0xdb1cd2239afb779a214d7618fbb0a211487a9c9b661df75d12bf8c5fbdb7db2c` | 75763904 |
| Borrow 4 USDC | `0xe2603422674a7baeba783727586f2ac8ff1fc29610ac5fd8f5b2751b53e41725` | 75763908 |
| Create policy #1 | `0xaec33a53200e8fe02ae6ee5e2e876860b28095943809796aad4158a4b7602377` | 75763912 |
| Mock feed cirBTC/USD 80,000 → 70,000 (testnet mock, by the feed owner) | `0x0e01605ea0307a356918e8b5daa9a40a59a42270281e6ebb166694b3ca80ed78` | 75763915 |
| Gas (0.2 USDC) to a fresh wallet with no role | `0xae225038ac63b541addde494a981d35b7d17236235168b7e821fb9714d8dd08c` | 75763920 |
| **That wallet (`isKeeper` false) calls `executeProtection(1)`** | `0x56d817e41d4f21f20bb8d87e111608ee3d2705fda3d50a337e5a4c6acb12a364` | 75763924 |
| Mock feed back to 80,000 | `0x02afae2303429b69f8b3bd35a86ad9db81bcd6a3c8fdddeab0d6a5077eb8050c` | 75763928 |

`ProtectionExecuted(1)`: executor `0xE48b17663253dD6Fb43D4865CA0Ee001a57Bfbc6`, repaid 0.77117 USDC, tip 0.003855 USDC
(50 bps of the repayment, under the 0.01 cap), debt 4 → 3.22883, HF 2.09874 → 2.6000006.

Caveat: at this size the tip did not cover gas. The executing wallet's USDC changed by −0.003414 overall (tip received
minus gas paid). Tips are meant for larger positions; the cap protects the borrower, not the executor's margin.

After the run the Railway keeper watches policy #1 every 15 s on v2 (`railway logs`, 16:17–16:23 UTC: `policies=1
skips={"AboveTrigger":1}`, HF 2.9714 at 80,000, debt 3.22883).

## Circle cirBTC as collateral: Pass (Arc Testnet)

The two main markets take Circle's testnet cirBTC (`0xf0C4a4CE82A5746AbAAd9425360Ab04fbBA432BF`, 8 dp, from
faucet.circle.com). The deposit above (`0xdb1cd223…db2c`) moved real Circle cirBTC into the Hedgora test market. The mcirBTC
markets stay as a labelled fallback for wallets without cirBTC.

## CCTP V2 top-up, Base Sepolia → Arc → reserve: Pass (testnets)

Run with `contracts/script/cctp-topup.mjs` (the same calls as the app's Top up page), fast transfer of 5 USDC to the demo wallet:

| Step | Chain | Transaction | Block |
|---|---|---|---|
| Approve USDC to TokenMessengerV2 | Base Sepolia | `0xfabf221522976e409a9b76a0ec1a5010addfaff301878018fe90700b6fc756dc` | 67826501 |
| `depositForBurn` (domain 6 → 26, maxFee 0.000164) | Base Sepolia | `0x636c674ca54575db281b7ed9641d62888405a73d6828eb583bfb2882858f4547` | 67826510 |
| Circle attestation (Iris sandbox) | off-chain | complete 6 s after the burn | |
| `receiveMessage` on MessageTransmitterV2 | Arc Testnet | `0xd4c9cee867d0cc763a3100fb4ef5aef5caad8b002bf5ff87d31c6e53c44dbde9` | 75763817 |
| Approve USDC to ReserveVault | Arc Testnet | `0x9800ecd93bc252377cf1a7d0a5f0020870afb8093325eb3b7dbd62b4242b5bb3` | 75763820 |
| `ReserveVault.deposit` 4.999838 USDC | Arc Testnet | `0x48d5bc303027fc13ff80e2963e0e1536568ed456042263ac542366a7790c9ac7` | 75763823 |

Minted on Arc: 4.999838 USDC, fee 0.000162 USDC (`MintAndWithdraw`). The browser flow on `/topup` was built and
typechecked and its page loads. It uses the same contracts, arguments and Iris endpoints as the script run above.

### From the app's Top up page: Pass (2026-12-17)

Signed in the browser on `https://www.hedgora.xyz/topup` by the test wallet `0x08041Fd8Add1DB5a21C38322D5F0249197b77b95`,
fast transfer of 5 USDC:

| Step | Chain | Transaction |
|---|---|---|
| Approve USDC to TokenMessengerV2 | Base Sepolia | `0x8420171304a5e7af6709d27060cad38f3f110d2e1268ca40390b814784072914` |
| `depositForBurn` | Base Sepolia | `0xed803bc19590b2d1061aa92a04a3327d636027ae713b347170c1548c0e3eb771` |
| `receiveMessage` | Arc Testnet | `0x67cf8beb15ac70988c71289918026c5717dd4cc510f077a6c430c0dad28f9176` |
| Approve USDC to ReserveVault | Arc Testnet | `0x566a0e18de8e3ab48511bae13c97cee583175f76bc742b525298965e27049e9d` |
| `ReserveVault.deposit` | Arc Testnet | `0x235d58423d76d59d5d11ccbd42d03288ac4fa18022aba418c283b2479c96cd2b` |

The page promised at least 4.999836 USDC; 4.999838 was minted.

Standard transfer of 2 USDC the same day, also from the page: burn
`0x7b368eac2ad5f7f439b1edef2b95502486a1e5f86c9f7e6e1b529478100b0e53`, attested about 20 minutes later, mint
`0x188733096b7d30dc098f87f2e19232ac3f228e8a2a34f17ecf020f9aab20965b`: 2.000000 USDC, no fee.

## Gas and tip economics: measured (2026-12-06)

Read-only, from real receipts on `https://rpc.testnet.arc.io` (no key used).

| Execution | Tx | Block | gasUsed | effectiveGasPrice | Cost in USDC (gas is native USDC, 18 dp) |
|---|---|---|---|---|---|
| v2, permissionless (no role) | `0x56d817e41d4f21f20bb8d87e111608ee3d2705fda3d50a337e5a4c6acb12a364` | 75763924 | 290,752 | 25 gwei | 0.0072688 |
| v1, keeper (deprecated) | `0xa35c6abed7994f1c768df8c046fc9ce0ba8a046a4dee1ce1b955ef5a4d8181a1` | 75751175 | 269,785 | 25 gwei | 0.006744625 |

- The v2 permissionless run paid a tip of 0.003855 USDC, below its gas cost of 0.0072688 USDC.
- `apps/web/lib/tip.ts` holds the measured value. The policy form defaults the tip cap to 0.01 USDC (at least the cost, rounded up to 0.007269 USDC) and warns when a cap is set below the measured cost. Test: `apps/web/tests/tip.test.ts`.
- Two samples only. Re-measure when the gas price changes.

## Oracle: Stork pull adapter: built, Not run on Arc Testnet

`StorkPriceAdapter` verifies a signed Stork update inside `executeProtectionWithPrice` (14 Foundry tests with a local Stork
harness; 3 fork tests against the real Stork contract on Arc Testnet; keeper tests 12/12b against a local REST stand-in).
**Not deployed and not run live:** Stork's REST API needs an API key (it answers 401 without one) and Stork's on-chain
BTCUSD on Arc Testnet is 166.7 days old, so there is no fresh signed price to verify. Markets keep the labelled mock feeds.

## Pyth Pro relays (2026-12-10)

Decision of the project owner: Pyth Pro replaces Stork as the testnet price source. Deployed with
`node --env-file=../keeper/.env contracts/script/pyth-relays.mjs deploy --send`, signed by the feed-owner wallet
`0x0B9559b67F06F9e04F88423c6d67F3cA715DB4c4`, after `check` verified a live update with the Pyth Pro contract
`0xACeA761c27A909d4D3895128EBe6370FDE2dF481` (signer `0x26FB61A864c758AE9fBA027a96010480658385B9`, fee 0).

| Relay | Address | Feed |
|---|---|---|
| cirBTC/USD (BTC/USD, maxDelay 120 s) | `0x468998a279834cfe5c60133e471c29c4663001a9` | `0x5B234eFa8e6A9A2De78C123B4db39c147711263C` |
| cirBTC/EUR (BTC/USD ÷ EUR/USD, maxDelay 120 s, maxQuoteAge 3 days) | `0xd4c2dca97f4ee6363783fbc201b79d7a7dae46d2` | `0x629B6C38b64Edf89b67A1AD23E4054Ca318028D5` |

| Step | Transaction | Block |
|---|---|---|
| deploy PythProFeedRelay cirBTC/USD | `0xfd75b0d01cc6b886ddbe1e566a38960f7c69469b509beb830a36f40f5724fd0d` | 76617616 |
| deploy PythProFeedRelay cirBTC/EUR | `0x310e36140b2612d9939c579ebf371e7816cc6f643b17b5b7ea44a46206a9e453` | 76617619 |
| feed cirBTC/USD owner -> relay | `0x18e56e8ee60a370a8c64d7bd99132ba2a27014cdab3898ef762e3973029a71bf` | 76617629 |
| feed cirBTC/EUR owner -> relay | `0x2329644c82e1165a292f2acfd8a2094b1f9de66d448424ebe3ed3fd8a6eba715` | 76617632 |
| first relayed price cirBTC/USD | `0xc72341328b0b7a76f7f90309da828362d83ec101763cbcf4293c8807e7805323` | 76617635 |
| first relayed price cirBTC/EUR | `0xdaa9f729ad819080c838b6f519bdbda05e77d9816c5bb9a7931c875599aba9af` | 76617637 |

Result read on chain right after: cirBTC/USD 47,613.10430727 and cirBTC/EUR 44,076.004913, each feed's `owner()` is its
relay. Both relays are source-verified on explorer.testnet.arc.io (full match). From here on a price lands in these
feeds only through `relay(update)` with a Pyth Pro signature, or by the owner after `releaseFeed` (proof runs).

## Morpho Blue and Aave V4 adapters: ready, not deployed

| Adapter | Tests | Why not deployed |
|---|---|---|
| `MorphoBlueAdapter` | 6 unit tests (mock Morpho with real share maths) + 1 Ethereum-mainnet fork test against Morpho Blue `0xBBBB…FFCb`: repaid 999 USDC, tip 0.999 | Morpho Blue is deployed on Arc Mainnet (`0x34CD…7fCD`) only; no code on Arc Testnet |
| `AaveV4Adapter` | 7 unit tests + Ethereum-mainnet fork tests against the Aave V4 Main Spoke `0x94e7…c485` + 4 Arc-Mainnet fork tests against the Arc Main Spoke `0xB843…134d` (repaid 4,995 USDC through `executeProtection`) | Aave V4 is on Arc Mainnet only, not on Arc Testnet; Hedgora's mainnet is read-only |

Fork tests are opt-in (`FORK_TESTS=true`); last run 6/6 passed.

## Test suites (local)

| Suite | Result |
|---|---|
| Foundry (`forge test`) | 109 passed, 3 skipped (fork tests without `FORK_TESTS`), 0 failed |
| Foundry fork tests (`FORK_TESTS=true`) | 6 passed |
| Keeper (`node test/e2e.mjs`, anvil) | 21 / 21 passed (2026-12-05, after the alert and WebSocket checks were added) |
| Web (`npm test`) | 15 / 15 passed |

# v1 deployment (deprecated), 2026-12-05

Kept for the record. These transactions ran against the v1 contracts in `contracts/deployments/arc-testnet-v1.json`,
which only allowlisted keepers could execute.

### Who did what

| Role | Address | Notes |
|---|---|---|
| Keeper (Railway, rounds at most every 2 s, block subscription) | `0xeB547BF08F04bcF8911dCCD0989175513a9E0089` | Dedicated keeper wallet, registered with `isKeeper`. Also owns the two mock price feeds. Key only in Railway variables. |
| Demo borrower | `0xd3cC8602718285d51C82D62c7D73c0143F69Eab7` | Throwaway testnet wallet created for this run. Policies #3 and #4. |
| Admin (v1 ProtectionManager owner) | `0xF9642B695D4DDf58599c953a791F94c2e96b6a57` | v1 deployer, retired (see "Admin key"). Funded the demo wallet and market liquidity. |

### A. Automatic repayment by the Railway keeper: Pass (Arc Testnet)

Demo position: 0.0005 mcirBTC at 80,000 USD (value 40 USDC), LT 0.80. Policy #3: trigger 1.70, target 1.90, max 1 USDC per
run, 1.5 USDC per UTC day, cooldown 60 s, allocation 3 USDC.

The trigger was crossed by borrowing 3 more USDC (HF 1.7778 → 1.5238), not by moving the price: the mock feeds belong to the
keeper wallet, whose key is held only by the operator (see "Blocked" below). The contract path is identical; `quote()` only
looks at the health factor.

| Step | Transaction | Block · time (UTC) | Result |
|---|---|---|---|
| Policy #3 created | `0x09416b285efb055776195c8953b7b09ca990d9df47551c3de6d687c0f0f16881` | 75751104 | debt 18, HF 1.7778, quote `AboveTrigger` |
| Trigger: demo borrows 3 USDC | `0x019506d5b30b4eb8bf3a41df336159893957ad55e7b1b5ecae2fd068bb5328eb` | 75751166 · 14:26:29 | debt 21, HF 1.5238, quote `None` (1 USDC) |
| **Keeper repays (Railway)** | `0xa35c6abed7994f1c768df8c046fc9ce0ba8a046a4dee1ce1b955ef5a4d8181a1` | 75751175 · 14:26:33 | sender `0xeB54…0089`, `ProtectionExecuted(3)`: 1 USDC, debt 21 → 20, HF 1.5238 → 1.6000. **4 s after the trigger block.** |
| Keeper repays again after cooldown | `0x4d01bd0a78f4b1dd490f1f798e70671b72bc0f030fc099317f2515c43b659658` | 75751307 · 14:27:40 | 0.5 USDC, debt 20 → 19.5, HF 1.6000 → 1.6410 (67 s after the first: cooldown 60 s) |

Railway log lines for the two executions (`railway logs`):

```
14:26:33 [INFO] execution sent id="3" tx="0xa35c6abe…81a1" nonce=30 quotedAmount="1 USDC"
14:26:37 [INFO] executed id="3" block="75751175" sender="0xeB547BF08F04bcF8911dCCD0989175513a9E0089" gasUsed="269785" repaid="1 USDC" debtBefore="21 USDC" debtAfter="20 USDC" hfBefore="1.5238" hfAfter="1.6000"
14:27:39 [INFO] execution sent id="3" tx="0x4d01bd0a…9658" nonce=31 quotedAmount="0.5 USDC"
14:27:40 [INFO] executed id="3" block="75751307" … repaid="0.5 USDC" debtBefore="20 USDC" debtAfter="19.5 USDC" hfBefore="1.6000" hfAfter="1.6410"
```

The earlier policy #2 repayment (`0x4335b382…3ad8`, 9 EURC, 46 → 37) was sent with `keeper.mjs --once` from a workstation.
It proves the contract path; the rows above are the proof for the Railway loop.

### B. Budget limits: Pass (Arc Testnet and local)

| Limit | Evidence | Numbers |
|---|---|---|
| maxPerExecution | `0xa35c6abe…81a1` | target needed 4.157895 USDC (`quote().desired`), paid exactly 1 (the cap). HF after 1.60 stays below target 1.90, and the UI simulator gives the same 1.600000 (web test `tests/risk.test.ts`). |
| Daily limit | `0x4d01bd0a…9658` | 1.5 per day, 1 spent: paid 0.5 although max per run is 1 and target needed 3.16. |
| Allocation | update `0x35c7b3c9…e982` raised limits to 5 / 10, then `0x45e4b637d0daae02774d7ecf4906d1461643fe1a7a0a1de1a91eda7469ce48a3` | allocation left 1.5: paid 1.5 although target needed 2.657895. Debt 19.5 → 18, HF 1.6410 → 1.7778. Allocation now 0. |
| Allocation empty | quote after borrow `0xa08f5e07…cdd7` | HF 1.5238 in the trigger zone, quote `NothingToRepay`; Railway log skip count `{"NothingToRepay":1}` from 14:29:48. |

Local: Foundry `test_ClampedByMaxPerExecution`, `test_ClampedByAllocation`, `test_DailyLimitAndUtcDayReset`,
`test_Amount_MaxPerExecutionBindsAndHfStaysBelowTarget`, `testFuzz_AmountWithinEveryBound`,
`testFuzz_Amount_RoundingNeverUndershootsTarget`; keeper anvil test steps 3 and 6.

### C. Pause and revoke: Pass (Arc Testnet)

| Step | Transaction | Observation |
|---|---|---|
| Pause #3 while HF 1.5238 ≤ trigger | `0x0a29908ae20d4652b7e43772331e31c5907963585c642aeaff7da62596ce9dc2` | quote `NotActive` |
| Add 2 USDC allocation while paused | `0x9e58648fb8b14d2fabf7955974471865ce0c194b5723fd69c22ac11ed6f6a731` | allocation 2, free 1 |
| Observe 91 s | no `ProtectionExecuted(3)` in blocks 75751558–75751786 | debt stays 21, allocation stays 2; Railway rounds report `{"NotActive":1}` |
| Revoke #3 | `0xc6ccac941a8397b77d952137b4300c23ce2c867af22b4a9a9f094db5c4cd6d9d` | allocation 2 → 0, free 1 → 3 (`AllocationChanged(3, 0)`) |
| Withdraw free reserve | `0x38165f2cc046987cdeb0ccbd170e492d7a4cf203386b79ca5740beb3bff9c452` | 3 USDC back to the wallet, free 0 |

### Full policy lifecycle through the UI: Pass (Arc Testnet, local build, demo wallet)

Browser (Playwright) against the local build, signing with the demo wallet. Policy #4 on the USDC mock market:

| Action | Transaction |
|---|---|
| Approve exactly 1 USDC | `0x41012262a92e8b7c8f26acd843fa5c2346ad9f87d062a22c2ff32b1fd7c93959` |
| Deposit 1 USDC | `0xa9a899657f58339822bdba2faafc8c39d83d32ee314bd6dd9e55a0fc0082da78` |
| Create #4 (1.30 → 1.60, 0.5 / 1, 60 min, 30 days, allocation 0.6), after the "You are signing" summary | `0x30a5cf8f265a7482dfafb84be54d2ddf10a362b49a0e20291cfe97f1368870c7` |
| Edit trigger to 1.35 (version 2) | `0xc3ea64997d2fd22d97206ea4d5a6d40bf01244c8611c56e18b309fde7e06f03f` |
| Pause | `0x178396510cd3a9ccd3b790439a12f11d57d717b5294f5bf83d4f9a2f37afdd03` |
| Resume | `0x7b5737733f22c95a3d57903650c8bee1ec4aeb5e72cc9122e869f6fccd5fcbbe` |
| Add 0.2 (allocation 0.8) | `0x1584b0840c900a0b79235f3acf389f63ce8d905bd93f093db4770a25bd2840c8` |
| Release 0.3 (allocation 0.5) | `0xc5d91d3149b3afb0fa2ad8907e8e7f5762d4ec424a9350bdc57bfac58f920162` |
| Revoke (allocation 0, free 1) | `0x78391888e42eb5602131dc0d204b61f4d42ba6ad63713cc409adb37b1cf54a14` |
| Withdraw 1 USDC | `0xa28b488926932806e92f62712e875fd8d3c99ae8053cea2370e8e252086980a0` |

After each step the test read the policy from chain (status, version, trigger, allocation) and it matched.

### D. Recoverable errors

| Case | Where | Result | Evidence |
|---|---|---|---|
| Wallet on the wrong chain when connecting | Local build | Pass | "Wrong network" screen, no data; "Switch wallet" then loads live data |
| Wallet silently on another chain at signing | Arc Testnet | Pass | refused before the wallet opens ("Nothing was sent"), nonce unchanged; retry on Arc confirmed once: `0x0958867e40bd0e811d322878446f815ce35bfe52ec94da74a9d068eb174e3bcf` |
| Missing allowance, approval rejected | Arc Testnet | Pass | rejection explained, nonce unchanged; retry sent exactly approve + deposit (nonce +2): `0x2b60c2df…46ac`, `0x0c5ee101…fa74` |
| Reserve too small | Local build | Pass | withdraw above free and allocation above free are blocked with a reason; button disabled |
| RPC unreachable from the browser | Local build | Pass | last good block kept and marked "Latest read failed", no substitute numbers; Refresh recovers |
| RPC down for the keeper | Local (anvil + failing proxy) | Pass | rounds fail and are logged with `consecutiveFailures`, `recovered` logged, then exactly one execution |
| Send answer lost (504) after the node accepted the tx | Local (anvil) | Pass | the same signed bytes are re-sent: same hash, nonce +1 only |
| Two keepers in the same block | Local (anvil) | Pass | debt repaid once; the second transaction reverts on-chain (cooldown) |
| Oracle stale | Local (Foundry, keeper log, UI) | Pass local, Not Run on Arc Testnet | `test_Oracle_AgeExactlyAtMaxIsFresh_OneSecondMoreIsStale`, `test_StalePriceReverts`. On testnet the keeper refreshes the mock feeds, so a stale price was not produced on purpose. |

### Wallet and page checks: Pass (local build)

30 browser checks: every page opened from the sidebar with no wallet (connect prompts, no page errors), wrong network,
account switch (previous wallet's data cleared at once, header shows the new account), wallet-side disconnect, reload,
in-app disconnect followed by a wallet account switch (does not reconnect), activity rows with policy, token, amount, debt and HF
before/after and no duplicates between explorer and RPC, simulator starting from the live position, reserve free and
allocated shown separately, assistant status.

### Assistant: Pass

| Case | Result |
|---|---|
| No `DEEPSEEK_API_KEY` | GET `{"configured":false}`, POST 503 with a clear message; page shows "Not configured" |
| Demo wallet shared | header `x-hedgora-snapshot: ok`; answer: debt 21.00 USDC, HF 1.524, no active policy, free reserve 0, matching chain at block 75753659 |
| Fresh wallet shared | `x-hedgora-snapshot: empty`; answer says there is no position and points to the first steps, no invented numbers |
| Snapshot read fails | the model is told not to guess; the page labels the answer "could not be read" |

### Roles read on chain (block 75750848)

| Check | Value |
|---|---|
| `ProtectionManager.owner()` | `0xF9642B…6a57` (old deployer), `pendingOwner()` none |
| `isKeeper(0xeB54…0089)` / `isKeeper(0xF964…6a57)` | true / false |
| `isAdapter` USDC and EURC mock adapters | true / true |
| `executor()` / `vault()` | `0xdB553c…A501` / `0x1fD0a4…1B16`, both match the manifest, the app and the keeper |
| `ReserveVault.manager()` / `executor()` | the manager and executor above (bind is one-time) |
| Mock feed owners | both `0xeB54…0089` (keeper wallet) |
| `maxOracleAge` / `paused` | 3600 s / false |

#### Admin key

The v1 owner key was exposed, so the whole system was redeployed as v2 with a fresh deployer and a separate admin (see v2 above). v1 is deprecated; its contracts are left on chain untouched.

### Blocked or not done

| Item | What is missing |
|---|---|
| Price-drop variant of scenario A | A signature from the feed owner (the keeper wallet). The Price lab on Positions already does it: connect `0xeB54…0089` in a browser wallet, press −10 %, and the Railway keeper responds on its next round. |
| Real oracle on Arc Testnet | None usable: Stork BTCUSD on testnet last updated 166.7 days ago (read on chain); Chainlink, Pyth, RedStone, Chronicle publish no Arc Testnet BTC feed address in their or Arc's documentation. |
| Real lending market on Arc Testnet | No official Aave, Morpho or Circle lending deployment with addresses in Arc's documentation. Circle's testnet cirBTC (`0xf0C4a4CE82A5746AbAAd9425360Ab04fbBA432BF`) exists, but nothing to borrow against it with verifiable addresses. |

### Two-minute demo (from a prepared position)

Preparation (before the audience): a wallet with a mock position and a policy whose trigger sits just under the current HF,
for example HF 1.78 with trigger 1.70, target 1.90, allocation 3, max 1 per run. The Railway keeper must be running
(`railway logs` shows a `round` line about every 2 s).

1. **0:00 Dashboard.** Show the position (debt, HF), the policy (trigger, target, allocation) and the reserve. Everything
   is read from chain at the block shown in the header.
2. **0:20 Trigger.** Either the keeper-wallet operator opens Positions → Testnet price lab and presses −10 %, or the borrower
   opens Positions → Manage → Borrow and borrows enough to bring HF under the trigger. Sign. HF now shows below the trigger
   and Protection says "Executable now".
3. **0:40 Keeper.** Wait one round (up to 15 s). Optionally show `railway logs`: `execution sent`, then `executed` with
   the tx hash.
4. **1:00 Result.** The page refreshes by itself: debt down by the capped amount, HF up (e.g. 1.52 → 1.60), allocation down.
   Activity shows "Keeper repayment · Policy #N · repaid 1 USDC · debt 21 → 20 · HF 1.524 → 1.600".
5. **1:30 Explorer.** Click the tx link: sender is the keeper wallet, the `ProtectionExecuted` log carries amount, HF and
   debt before and after. The keeper never chose the amount: it is the minimum of target need, allocation, per-run and
   daily limits, computed on-chain.
