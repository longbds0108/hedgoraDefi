# Hedgora: tài liệu bàn giao

Tài liệu này dành cho người hoặc AI agent làm tiếp dự án. Đọc hết trước khi sửa code.

Cập nhật lần cuối: 2026-12-10 (contract v4 trên Arc Testnet; xem mục 0.0). **Đọc mục 0 trước**: đó là việc đang làm dở. Các mục 1–11 là bối cảnh; chỗ nào mâu thuẫn với mục 0 thì mục 0 đúng.
- Repo: https://github.com/longbds0108/hedgoraDefi, nhánh `main` (xem `git log` để biết commit mới nhất).
- Dev server: `npm run dev` trong `apps/web`, chạy ở http://localhost:3000.
- Đặc tả gốc: [ArcShield_Master_Blueprint.md](ArcShield_Master_Blueprint.md), viết dưới tên cũ ArcShield; tên sản phẩm hiện tại là **Hedgora**.

---

## 0. Việc đang làm (2026-12-09): kế hoạch "FIX 1–8" + "UX-1..7"

Chủ dự án gửi hai prompt (một giám khảo kỹ thuật chấm 68 điểm; mục tiêu: lên top 3): "FIX 1–8" và phần bổ sung "ĐƠN GIẢN HÓA TRẢI NGHIỆM NGƯỜI DÙNG (UX)". Nội dung đầy đủ đã chép lại ở các mục 0.3–0.5 dưới đây, vì prompt gốc chỉ nằm trong lịch sử chat.

### Deploy v5 (testnet)

- Scripts: `contracts/script/deploy-testnet-v5.mjs` (dry-run by default; `--execute` sends) and `verify-testnet-v5.mjs` (read-only; prints the `forge verify-contract` commands).
- Deploys ReserveVault, ProtectionManager and RepayExecutor (v5). Reuses the v4 adapters, markets, feeds, tokens and keeper from `deployments/arc-testnet.json`.
- Writes `deployments/arc-testnet-v5.json`. Never overwrites an existing manifest. Refuses any source that is not version 4.
- Key: `DEPLOYER_PRIVATE_KEY` in `contracts/.env`, read only with `--execute`. Never printed or written.
- Rehearsed on a local anvil (chain id 5042002) with `script/anvil-fixture-v4.mjs`: deploy, then 17 of 17 wiring checks pass. Not run on Arc.
- Not deployed yet. Waiting for the owner to run `--execute` and send `arc-testnet-v5.json`.

### 0.00 Contract v5 (branch `v5/phase-1-policy-rules`, status 2026-12-21)

Not deployed; testnet users must recreate policies on v5. Items and tests are in `docs/NEXT_CONTRACT_VERSION.md`.
- Phase 1 (1.1–1.5): Morpho repay-all by shares, tip budget rule, expired policy renewal, 30-day pause cooldown, daily-limit window documented.
- 1.6 USDC duality (`docs/ARC_USDC_DUALITY.md`): Aave adapter surplus fixed by balance delta (repro failed before, passes after). No sweep function, by owner decision. Probes `bench/arc-usdc-duality.mjs` are dry-run only; the owner runs them with `BENCH_PRIVATE_KEY` and `--execute`.
- Not started: Part C (v5 testnet deploy scripts, needs owner's `deploy`), Part D (web/keeper on v5), Part E (docs after bench results).

### 0.0 Trạng thái mới nhất (2026-12-10): contract v4

Đợt "NÂNG ĐIỂM HEDGORA LÊN ~90": chủ dự án cho agent tự làm hết, không hỏi lại. Đã xong:
- **v4 trên Arc Testnet** (block 76541139, verify trên Blockscout): ProtectionManager `0x477f454357B245A74FBae66b62D9d4CC671F65b2`, ReserveVault `0xfBf76f90a15229e6c1De55286067c7E5BA85C1db`, RepayExecutor `0x8c82333fa9ACbC88131a1fa09E89ac7A50e2508d`. Thay đổi: `RepayTooSmall` (từ chối repay < 2 đơn vị nếu không trả hết nợ, `maxPerExecution >= 2.00`), pause có cooldown 7 ngày, version tăng cả khi giảm hạn mức. Danh sách đầy đủ: `docs/NEXT_CONTRACT_VERSION.md` mục "Shipped in v4". Owner = deployer 0xB154…28Be; `setKeeper` cho keeper 0xeB54…0089; feed vẫn là 2 feed cũ (owner 0x0B95…4c4).
- **Railway:** lần này chủ dự án cho phép đọc log/status và đặt đúng biến `PROTECTION_MANAGER` sang v4 (đã làm, log "keeper started … allowlisted=true"). Ngoài lần này, thoả thuận ở 0.2 vẫn áp dụng.
- **Proof trên v4:** B1 USDC và EURC (keeper execute sau 3 s / 2 s, lần hai sau cooldown, protected `NotLiquidatable`, unprotected bị thanh lý), case RepayTooSmall (policy #3, 0 execute trong 64 s), B2 12/12 (p50 2 s, p95 3 s), B3 5/5 không có keeper (rút gas ví keeper rồi trả đúng số). Kết quả: `bench/results/2026-12-10/proof-v4.*`, `bench/results/2026-12-10-v4/` (các lần thử hỏng nằm trong `attempt-*/` kèm README). Mọi tx chuyển tiền giữa các ví: `docs/TESTNET_EVIDENCE.md` mục v4.
- **Policy còn sống:** không còn. #8, #9 (thật ra thuộc ví protected 0x4261…31D4, không phải ví bench) và #10 (policy thử reserve-first) đã revoke, tiền đã rút về đúng ví đó ngày 2026-12-10 (`node bench/recover-funds.mjs run v4`; `docs/TESTNET_EVIDENCE.md` mục "Cleanup 2026-12-10"). v3 cũng sạch.
- **Feed refresher chạy 24/7 trên Railway** (từ 2026-12-10 07:25 UTC), service riêng **`feed-refresher`** cùng project với keeper (service keeper tên `hedgoraDefi`):
  - cùng image `keeper/`; `start.mjs` chọn chương trình theo `HEDGORA_ROLE` (không đặt hoặc `keeper` → keeper, `feed-refresher` → refresher), nên service keeper không cần đổi biến nào;
  - biến của service: `HEDGORA_ROLE=feed-refresher`, `FEED_OWNER_PRIVATE_KEY`, `ARC_RPC_URL`, `MOCK_PRICE_SOURCE=coinbase`, `FEED_DEVIATION_BPS=50` (ngưỡng 0,5 % từ 2026-12-10 08:20 UTC; trước đó 0,1 %; tuổi tối đa vẫn 10 phút); build: root `keeper`, Dockerfile `/keeper/Dockerfile`; tự deploy khi push `main`;
  - tạm dừng trước proof/bench: `railway variable set FEED_REFRESHER_PAUSED=true --service feed-refresher`, chờ log "due but paused", chạy proof với `FEED_REFRESHER_PAUSED_CONFIRMED=yes`; xong thì `railway variable delete FEED_REFRESHER_PAUSED --service feed-refresher`;
  - **gas:** ví feed owner tốn khoảng 0.001 USDC mỗi lần cập nhật. Với ngưỡng 0,5 %: khoảng 12 lần/giờ (sàn do tuổi 10 phút), khoảng 0.29 USDC/ngày; số dư 40.68 USDC lúc 08:52 UTC ngày 2026-12-10 đủ khoảng 140 ngày (`docs/TESTNET_EVIDENCE.md` mục "Feed refresher threshold 0.5 %"). Hết gas thì feed cũ sau 1 h và keeper bỏ qua mọi policy (`StalePrice`); log có "feed owner low on gas" (dưới 1 USDC) và "cannot pay" (không đủ cho một giao dịch);
  - bản chạy trên máy đã dừng; file `keeper/.feed-refresher-paused` được để lại để lần chạy local sau không gửi trùng với Railway. Chi tiết: `keeper/README.md` mục "Feed refresher on Railway".
- **Pyth Pro thay Stork (2026-12-10, chủ dự án quyết định; đã deploy relay trên Arc Testnet):** token Pyth Pro nằm trong `keeper/.env` là `PYTH_PRO_TOKEN` (không in ra, không commit).
  - `PythProFeedRelay` làm chủ 2 feed mock, chỉ ghi giá Pyth Pro đã được verifier `0xACeA…F481` trên Arc chấp nhận: USD relay `0x468998A279834cfE5c60133e471C29C4663001A9`, EUR relay `0xd4c2dCA97F4Ee6363783Fbc201B79D7a7Dae46D2` (verify trên explorer; owner relay = ví feed owner 0x0B95…4c4). EUR = BTC/USD ÷ EUR/USD FX (feed 327); EUR/USD được cũ tối đa 3 ngày vì FX đóng cửa cuối tuần. Tx: `docs/TESTNET_EVIDENCE.md` mục "Pyth Pro relays".
  - Từ đây ví feed owner **không** gọi `setPrice` trực tiếp được nữa. Proof/bench: `node --env-file=../keeper/.env contracts/script/pyth-relays.mjs release --send` trước, `restore --send` sau (chạy trong `contracts/`).
  - feed-refresher: `MOCK_PRICE_SOURCE=pyth-pro` + `PYTH_PRO_TOKEN` (địa chỉ relay có sẵn trong code); service Railway đã chạy với nguồn này.
  - **Feed dừng từ 2026-12-17 14:54:38 UTC** vì Pyth Pro trả HTTP 429 (bot cũ hỏi khoảng 2.880 lần/ngày). Sửa: xem giá Coinbase mỗi 30 s, chỉ hỏi Pyth Pro khi lệch hơn 0,5 % hoặc feed đủ 10 phút; bị từ chối thì chờ 1 → 15 phút (`keeper/README.md` mục "Pyth Pro source"). Nếu vẫn 429 sau khi deploy: kiểm tra hạn mức tài khoản Pyth Pro.
  - `StorkPriceAdapter` giữ trong code, không có kế hoạch deploy.
- **Keeper:** `KEEPER_RPC_URLS` (nhiều RPC, fallback cho đọc và gửi lại cùng tx đã ký).
- **Đợt "HOÀN THIỆN CUỐI" (2026-12-10, commit 6a3f342 trở đi):** `/protect` dùng reserve trước (`apps/web/lib/funding.ts`; reserve đủ → 1 prompt, trộn reserve + ví → thêm 1 prompt `increaseAllocation` vì v4 không có hàm gộp), hỏi lại khi đổi preset làm mất chỉnh sửa Advanced, `InfoTip` (nút 44 px + popover) thay tooltip hover ở /protect, Home, thẻ policy. Test: `apps/web/tests/funding.test.ts`, `apps/web/e2e/protect-ui.cjs` (390×844, chỉ đọc), `apps/web/e2e/protect-reserve-testnet.cjs` (ký thật). `KEEPER_PRIVATE_KEY` đã xoá khỏi `keeper/.env` trên máy chủ dự án: key chỉ còn trên Railway; `keeper-gas.mjs drain` cần truyền key qua shell cho đúng lần chạy đó. `docs/USABILITY_TEST.md` có mục "Session kit" cho buổi test với người thật.
- **Web:** dùng v4. `/protect` qua bài review theo 10 heuristic của Nielsen (`docs/USABILITY_TEST.md` mục 4). Đã sửa: cảnh báo RepayTooSmall và khoá nút Protect, sàn 2.01 (repay 2.00 + tip, `minRepayBudget`), giá cũ, "Acts now" khi giá đã dưới mức kích hoạt.
- **Còn mở:**
  - contract nên kiểm tra `maxPerExecution >= minRepay + tip` (`docs/NEXT_CONTRACT_VERSION.md`);
  - một hàm contract tạo policy từ reserve + ví trong một lần gọi (`docs/NEXT_CONTRACT_VERSION.md`);
  - chưa có buổi test với người thật (kit trong `docs/USABILITY_TEST.md`);
  - theo dõi số dư ví feed owner (xem mục gas ở trên).

Lệnh proof v4: `node bench/proof-v4.mjs run USDC|EURC`, `revoke …`, `second …`; bench: `bench/README.md` mục "Contract v4 flow". Tắt feed refresher (`node keeper/feed-refresher.mjs off`) trước khi proof/bench, bật lại sau.

### 0.1 Thứ tự (đã chốt với chủ dự án)

FIX 1 → 2 → 4 → 5 → 6 → 7 → UX-1 (phần contract, nằm trong bản v3) → **hỏi chủ dự án chữ "deploy"** → FIX 8 (deploy v3 + đồng bộ) → FIX 3 (proof + bench trên v3) → UX-2..7 (frontend trên địa chỉ v3).

| Việc | Trạng thái | Commit |
|---|---|---|
| FIX 1: lãi + thanh lý trên market mock (MockLendingMarket v3), UI Liquidate | xong, đã push | `ed40cd4` (Markets: `c81c7c6`) |
| FIX 2: Morpho adapter đọc freshness từ các feed của chính oracle | xong, đã push | `03dc837` |
| FIX 4: timelock 24 h cho adapter + maxOracleAge, pause chỉ chặn exposure mới và tự hết sau 7 ngày, `docs/ADMIN_AND_TRUST.md`, `contracts/script/safe-handover.mjs` | xong, đã push | `588ed8c` |
| FIX 5: `MIN_TIP` 0.01 làm sàn tip, form web mặc định 0.1 % / cap 1.00 | xong, đã push (proof receipt còn nợ, làm ở FIX 3) | `5eeccf4` |
| FIX 6: `executeProtection(id, expectedVersion)`, keeper + bench nhận v2/v3 | xong, đã push (nút UI chuyển ở FIX 8) | `c392eaf` |
| FIX 7: Slither, coverage, CI fork-test, THREAT_MODEL | xong, đã push | `ed96cf9` |
| UX-1: createPolicyWithDeposit, topUpPolicy, depositAndAllocate, previewPolicy, permit (đã xác minh EIP-2612 trên USDC/EURC testnet) | xong, đã push | `643ea85` |
| FIX 8: deploy v3 + đồng bộ web/keeper/bench/docs, tab "Hedgora test markets" trên /markets, `lib/integration-status.ts` | xong, đã push 2026-12-09 (Vercel + Railway chạy v3) | `aaf5413` |
| Đợt "PROOF TRÊN V3, SỬA LỖI NHỎ, LÀM UX" (2026-12-10), phần A: sàn 2.00 cho max per repayment, câu pause, known limits, số test do script đo | xong, đã push 2026-12-10 | `1d2e7b8` |
| Phần B (FIX 3): công cụ proof/bench v3 (B0 preflight, B1 proof, B2/B3 case), diễn tập trên fork | công cụ xong, đã push 2026-12-10 | `b6f616e` |
| B1 + B2 chạy thật trên Arc Testnet 2026-12-10: proof USDC/EURC (keeper execute sau 3 s / 2 s, unprotected bị thanh lý, protected `NotLiquidatable`), bench 12/12 p50 5 s p95 9 s; JUDGE.md "60-second proof"; `test-summary.sh` đếm mỗi invariant là 1 test (220/0/4, 224) | xong, đã push 2026-12-10 (`fbc7eda`) | commit "Bench: run the v3 proof (B1) and keeper benchmark (B2)" |
| B3 permissionless (2026-12-10): 5/5 execute bởi ví bench không role, tip 0.01; nhưng keeper Railway chạy lại giữa chừng do push fbc7eda tự deploy (run 3–5 keeper gửi tx revert `AboveTrigger`). Lần 2 (sau khi Remove deployment): run 3 chính keeper execute policy #5 (`0xd6ec…2c2f`, block 76528033) → vẫn còn một instance keeper ở đâu đó; driver treo vì executor bỏ qua SIGTERM (đã sửa). Lần 3 (đạt): chủ dự án đồng ý rút toàn bộ gas ví keeper (`bench/keeper-gas.mjs`, tx `0x5d98…72a4` block 76532367, trả lại `0x38cb…1d49` block 76532678); trong khoảng đó keeper có 0 USDC, nonce 455; 5/5 execute bởi ví bench không role, p50 1 s p95 2 s. Instance keeper lạ vẫn chưa tìm ra (chủ dự án tự tìm). `KEEPER_PRIVATE_KEY` nay có trong `keeper/.env` (chủ dự án thêm). Hai lần thử ở `bench/results/2026-12-10/attempt-1/`, `attempt-2/`. Driver kiểm tra nonce keeper quanh mỗi run (không bắt được keeper thua race mà không gửi tx). Policy proof #3, #4 đã revoke trước B3. Docs: tip 9.33 % vào Known limits + TODO ưu tiên 1 (Skip khi amount < 2 đơn vị và < nợ còn lại); bench/README: revoke/pause policy proof trước khi bench | chưa push (chủ dự án sẽ tự push) | `5e6b4c2`…`fcbca0a` |
| Sau push (2026-12-10): keeper xử lý nonce conflict khi nhiều instance cùng key (chờ nonce được mine, kiểm tra `ProtectionExecuted`/`quote()`, gửi lại tối đa 1 lần, log warn), thua race on-chain ghi warn; gas limit = ước lượng + 20 % (e2e từng revert hết gas đúng ở mức ước lượng); e2e kịch bản 18 (28 check). Docs: keeper/README "Running more than one keeper", JUDGE Known limits (instance keeper thứ hai, feed dùng chung), README bảng "What is proven where", IMPLEMENTATION_STATUS, landing status. Mục 1 (kiểm tra keeper on-chain sau deploy) chờ chủ dự án báo "xong". | chưa push | commit "Keeper: tolerate several instances on one key" |
| Phần C (UX-2..5): `/protect`, Home, nav 4 mục + thanh dưới trên mobile, onboarding khoản vay thử, câu chữ dễ hiểu | xong, đã push 2026-12-10 | `cbba2de` |
| Phần C (UX-6): `docs/USABILITY_TEST.md`, script Playwright trong `apps/web/e2e/` | xong, đã push 2026-12-10 | `fc3e7a6` |

Ghi chú đợt 2026-12-10:
- `/dashboard` → `/home`, `/protection` → `/protect` (redirect trong `next.config.mjs`). Quản lý policy (thẻ, sửa, top up) nằm ở `components/policy-manage.tsx`; onboarding ở `components/test-loan.tsx`; permit ở `lib/permit.ts`; `portfolio.send` nhận bước ký (`sign`) và `sendBatch` (EIP-5792, không có thì chạy lần lượt); mọi giao dịch tự đặt gas = estimate + 20 %.
- Test mạng: `cd apps/web && npm run test:onchain` so `previewLocal` với `previewPolicy` trên khoản vay thật; cần ≥ 3 khoản vay có cả USDC và EURC; sau B1/B2: 36/36 preview khớp trên 6 khoản vay thật (2026-12-10).
- Trên testnet, 4 market thử từng có thanh khoản 0; đã cấp 12 USDC vào mock-usdc từ ví bench (`0x94a2…412c`). Ví proof unprotected đã được dọn trước B1 (`bench/clean-wallet.mjs`, tx trong TESTNET_EVIDENCE); policy #1, #2 đã revoke, allocation 0, vẫn nằm trong `policiesOf` (lịch sử). Sau B1 ví còn khoản vay cirbtc đã bị thanh lý một phần. Feed USD dùng chung giữa cirbtc-usdc và mock-usdc (feed EUR cũng vậy): các lần hạ giá sâu dần của bench B2 đã kéo khoản vay proof xuống dưới trigger, keeper execute policy #3 và #4 thêm 3 lần mỗi policy tới khi hết quỹ (allocation 0); lần nhỏ nhất repay 0.107186 với tip 0.01 (9.33 %, T17). Danh sách tx trong TESTNET_EVIDENCE. Lần sau nên tách feed cho bench hoặc revoke policy proof trước khi bench.
- 2026-12-17: test bằng ví mới trên testnet ra 17 lỗi, đã sửa và test lại (`docs/USABILITY_TEST.md`, mục cuối). Ví test `0x0804…7b95`, khoá ở `apps/web/e2e/.env.test-wallet` (không track, biến `E2E_TEST_WALLET_PRIVATE_KEY`), còn một khoản vay mcirBTC/USDC đang được bảo vệ.
- 2026-12-17: ví deployer `0xB154…28Be` cấp thêm 19.74 USDC cho mỗi market USDC và 20 EURC cho mỗi market EURC (tx trong TESTNET_EVIDENCE, mục "Test market liquidity"). Mỗi market còn 20.99–27.74. Khoản vay thử mặc định nay nợ ~12.49 (thế chấp 25, `components/test-loan.tsx`) để cả 3 preset qua mức trả tối thiểu 2.00 (Safe cần nợ ≥ 12.06): đủ 2 khoản mỗi market, riêng mock-eurc 1 khoản. `supply` không rút lại được. Khi cạn: chủ dự án faucet vào ví này rồi cấp lại.

Chuẩn bị FIX 8 (2026-12-09): `deploy-testnet.mjs` tự đọc `DEPLOYER_PRIVATE_KEY` từ `contracts/.env` và địa chỉ (chỉ địa chỉ) của `FEED_OWNER_PRIVATE_KEY` trong `keeper/.env`; từ chối nếu feed owner trùng keeper hoặc deployer; sau deploy kiểm tra code ở mọi địa chỉ, `owner()` của 2 feed, `ADMIN_DELAY`; ghi manifest v3 và lưu bản v2 thành `arc-testnet-v2.json`. Diễn tập trên anvil (chain id 5042002, khoá test công khai của anvil): 23 giao dịch, 14,78 triệu gas ≈ 0,37 USDC ở 25 gwei, không lộ khoá trong log/manifest. Lệnh chạy thật: `cd contracts && forge build && KEEPER_ADDRESS=0xeB547BF08F04bcF8911dCCD0989175513a9E0089 SUPPLY_USDC=0 node script/deploy-testnet.mjs`. Số dư lúc đó: deployer 4,71 USDC / 0 EURC; ví bench và proof đều 0. Thanh khoản market (USDC và EURC) thêm sau ở FIX 3 khi đã nạp tiền (`market.supply`).

Kết quả QA lúc FIX 8: forge 213 pass / 0 fail / 4 skip (contract không đổi từ UX-1), web 53/53, typecheck sạch, `next build` đạt, keeper e2e đạt hết, dry-run keeper trên v3 nhận `v3: executeProtection(id, expectedVersion)`. Ảnh /markets ở 1440 và 390: 4 market v3 đọc on-chain, tràn ngang 0, không lỗi console.

Kết quả QA lúc UX-1: forge 213 pass / 0 fail / 4 skip, PM 100 % line / 98.63 % branch, Slither 0 Medium trở lên (23 kết quả Low/Info), keeper e2e 25/25, bench test đạt. `previewPolicy` trả giá dưới dạng tỉ lệ WAD so với giá hiện tại (adapter chỉ báo collateralValue, không có giá đơn vị): UI nhân với giá hiện tại.

Kết quả QA lúc FIX 7: forge 187 pass / 0 fail / 4 skip, coverage PM 100 % line / 98.53 % branch, RepayExecutor và ReserveVault 100 / 100, Slither 0.11.6 không còn Medium trở lên (`docs/STATIC_ANALYSIS.md`), keeper e2e 25/25.

Kết quả QA lúc `c392eaf`: forge 178 pass / 0 fail / 4 skip (skip = fork test), fork 12/12 (`FORK_TESTS=true`), keeper e2e đạt hết (gồm kịch bản 17/17b của FIX 6), bench test đạt, web 53/53, typecheck sạch.

**v3 đã deploy (2026-12-09, block 76443788, verify đủ 14 hợp đồng trên Blockscout).** Địa chỉ trong `contracts/deployments/arc-testnet.json` (v2 lưu ở `arc-testnet-v2.json`):
- ProtectionManager `0xd21bc27Fce74BEc374F9454e4e79af1D522b2642`, ReserveVault `0xfFE873cDaAF1755268FC130E8d61fc7d79c9B903`, RepayExecutor `0xebF155711b2668e533fbb45130961550b3e44183`.
- Feed USD `0x5B234eFa8e6A9A2De78C123B4db39c147711263C`, feed EUR `0x629B6C38b64Edf89b67A1AD23E4054Ca318028D5`, MockCirBTC `0xFf5049a4D872E71E4C1B47e46b22A6D07d16D9E6`; 4 market + 4 adapter xem manifest.
- Ví (chỉ Arc Testnet, khoá chỉ nằm trong `.env` không track, quyền 600): deployer/owner mới `0xB154F7928c3C38b2e44AaED02b63ee47952228Be` (`contracts/.env` `DEPLOYER_PRIVATE_KEY`); feed owner `0x0B9559b67F06F9e04F88423c6d67F3cA715DB4c4` (`keeper/.env` `FEED_OWNER_PRIVATE_KEY`); keeper vẫn `0xeB54…0089`; bench `0xe562…63d9`; proof protected `0x4261…31D4`; proof unprotected `0x098C…a9b1`. Ví cũ `0x6908…446B` không còn khoá (chủ dự án xác nhận), còn kẹt ~84,7 USDC / 20 EURC / 0,0002 cirBTC.
- Lần chạy đầu hỏng ở `setBorrowRate` (hết gas vì gas limit đúng bằng estimate): 5 contract mồ côi + tx lỗi ghi trong manifest (`abandonedPartialRun`) và `docs/TESTNET_EVIDENCE.md`. `deploy-testnet.mjs` nay cộng 50 % gas dự phòng.
- Kiểm tra bằng eth_call sau deploy: owner = deployer, `isKeeper(keeper)`, 4 adapter, wiring vault/executor, `maxOracleAge` 3600, `paused` false, `MIN_TIP` 10000, `owner()` của 2 feed = feed owner.
- Verify: Blockscout `/api` (kiểu Etherscan) bị rate-limit từ máy này; dùng `POST /api/v2/smart-contracts/{addr}/verification/via/standard-input` với file từ `forge verify-contract … --show-standard-json-input`. Python urllib lỗi SSL trên máy này: dùng curl.
- **Railway đã chuyển sang v3 (2026-12-09):** chủ dự án nhờ Claude làm lần này: `PROTECTION_MANAGER=0xd21bc27Fce74BEc374F9454e4e79af1D522b2642`, xoá `REFRESH_MOCK_FEEDS` (keeper không còn là chủ feed), giữ `KEEPER_PRIVATE_KEY`. Log: `keeper started … executeInterface="v3: executeProtection(id, expectedVersion)" allowlisted=true`, round không lỗi. `MOCK_PRICE_SOURCE`/`MOCK_PRICE_PAIRS` cũ (feed v2) còn đó nhưng không dùng khi `REFRESH_MOCK_FEEDS` trống. Các policy trên v2 không còn keeper chạy.
- Thanh khoản 4 market v3 đang là 0; feed sẽ cũ sau 1 h vì chưa có tiến trình cập nhật giá: cả hai làm ở FIX 3 (`market.supply`, `keeper/feed-refresher.mjs` chạy bằng ví feed owner).
- `apps/web/tsconfig.json` bật `allowImportingTsExtensions`: file trong `lib/` được test bằng `node --test` phải import file khác kèm đuôi `.ts`.
- Mỗi lần push lên `main` thì Vercel và keeper trên Railway tự deploy lại.

### 0.2 Thoả thuận với chủ dự án (bắt buộc)

- Trả lời chủ dự án bằng tiếng Việt. Code, comment, text UI, docs repo và commit message viết bằng tiếng Anh. Commit kết thúc bằng `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` (nếu agent là Claude).
- Commit riêng từng fix ở local. **Chỉ push khi chủ dự án nói "push github".** Không commit `contracts/broadcast/**/dry-run/` hay `run-latest.recovery.lock`.
- Sau mỗi fix: chạy QA, commit, báo 3–5 dòng tiếng Việt. Việc có UI thì kèm ảnh desktop 1440×900 và mobile 390×844.
- Không bịa số liệu: tx hash, độ trễ, số lần chạy đều phải lấy từ receipt hoặc `bench/summary.mjs`. Không có demo mode hay dữ liệu mẫu. Không viết câu kiểu "testnet / no real money / demo" (chủ dự án biết rồi); chỉ giữ nhãn "unaudited", nhãn minh hoạ và nhãn mô tả hành vi mock.
- Arc Mainnet chỉ được đọc, không bao giờ gửi giao dịch. Mọi ví mới chỉ dùng trên Arc Testnet.
- Mọi thay đổi contract phải có test. Không xoá hay nới test cũ; test phải đổi theo spec mới thì viết lại để kiểm quy tắc mới và báo rõ.
- Địa chỉ contract mới phải được xác minh bằng `eth_getCode`/`eth_call`, ghi ngày xác minh trong comment.
- **Khoá bí mật:** chỉ đọc từ biến môi trường hoặc `.env` không track. Không in ra log hay chat, không ghi vào file, không commit. Thiếu khoá thì dừng lại và hỏi.
  - `contracts/.env`: `DEPLOYER_PRIVATE_KEY` (ví 0xB154…28Be, tạo ngày 2026-12-09 theo yêu cầu chủ dự án vì không còn khoá của 0x6908…446B; là owner v3 trên testnet).
  - `keeper/.env` (mode 600): `FEED_OWNER_PRIVATE_KEY` (ví do chủ dự án tạo; địa chỉ lấy từ khoá, không in khoá), `BENCH_EXECUTOR_PRIVATE_KEY`, `PROOF_PROTECTED_PRIVATE_KEY`, `PROOF_UNPROTECTED_PRIVATE_KEY`. Cả `contracts/.env` và `keeper/.env` đều đã có trong gitignore (`contracts/.gitignore:5`, `.gitignore:6`).
- Ví (địa chỉ công khai, chỉ dùng trên Arc Testnet):
  - BENCH_EXECUTOR `0xe56215b0b64bca8Bb0ee456314C0a8b32beC63d9`: cần ~8 USDC và ~5 EURC.
  - PROOF_PROTECTED `0x42614A8782C36D94125d995f14BD12260e6E31D4`: cần ~0.0004 cirBTC và ~2 USDC.
  - PROOF_UNPROTECTED `0x098Ca371DB842c725DE34a184BFF9aac743Ca9b1`: cần ~0.0004 cirBTC và ~1 USDC.
  - FEED_OWNER: ~1 USDC gas.
  - Deployer 0xB154…28Be: USDC và EURC cho thanh khoản market v3 + gas (thay cho 0x6908…446B, không còn khoá).
  - Đây là số ước tính, gửi cho chủ dự án ngày 2026-12-09. Số chốt tính lại ở FIX 3.
  - Không dùng ví demo `0xd3cC…Eab7` cho proof. Keeper `0xeB54…0089` vẫn là executor và **không** được làm owner của feed v3.
- **Railway:** chủ dự án tự thao tác trên dashboard; agent **không chạy lệnh `railway`**. Trước mỗi phase, gửi checklist: dừng hay chạy service nào, biến nào đổi sang giá trị gì (ghi tên biến, không ghi khoá), và lúc nào làm. Chờ chủ dự án trả lời "xong" rồi mới chạy phase đó. Sau bench, gửi checklist khôi phục cấu hình chạy thường trên v3.
- GitHub secrets `ARC_MAINNET_RPC_URL` và `ETH_RPC_URL` do chủ dự án tự thêm.
- **Trước khi deploy:**
  1. Xác nhận lại hai file `.env` có trong gitignore.
  2. Gửi số test forge (pass/fail/skip) và danh sách contract sẽ deploy.
  3. **Chờ chủ dự án nói đúng chữ "deploy".**

### 0.3 Spec các việc còn lại

**FIX 7 (static analysis, coverage, CI)**
- Thêm job Slither vào `.github/workflows/ci.yml`, quét `contracts/src`, bỏ qua mocks và test. Cài Slither trong virtualenv riêng (không cài global) và ghi phiên bản vào `docs/STATIC_ANALYSIS.md`.
- Mọi finding từ mức Medium trở lên phải giải thích hoặc sửa. Không tắt detector nếu không có lý do ghi rõ.
- Bảng `forge coverage` trong README cho ProtectionManager, RepayExecutor, ReserveVault và MorphoBlueAdapter. Mục tiêu ≥ 95 % line và branch cho 3 contract lõi; thiếu thì viết thêm test.
- Job fork-test chỉ chạy bằng `workflow_dispatch`, dùng secrets `ARC_MAINNET_RPC_URL` và `ETH_RPC_URL`, với `FORK_TESTS=true`. Thiếu secret thì job dừng với thông báo rõ ràng, không fail mập mờ.
- Viết `docs/THREAT_MODEL.md`.
- Gợi ý: `forge build` hiện in nhiều cảnh báo lint (forge lint). Có thể đưa vào STATIC_ANALYSIS.md, giải thích những cái có liên quan.

**UX-1 (contract, phải nằm trong v3, làm trước khi hỏi "deploy")**
- `ReserveVault.depositAndAllocate(owner, token, policyId, amount)`, chỉ manager gọi được. Hàm này:
  - kéo tiền bằng `safeTransferFrom` từ `owner`;
  - ghi có đúng số thực nhận (so balance trước và sau);
  - kiểm tra `supportedToken` và `amount > 0`;
  - emit `Deposited` và `Allocated`.
- `ProtectionManager`:
  - `createPolicyWithDeposit(Params, depositAmount)` trả về `id`;
  - `topUpPolicy(id, amount)`;
  - người dùng approve cho ReserveVault (ghi rõ trong NatSpec);
  - pause có chặn hai hàm này (giống createPolicy và increaseAllocation);
  - giữ nguyên các hàm cũ.
- Permit (EIP-2612): chỉ làm nếu `eth_call` xác minh được permit trên USDC `0x3600…` và EURC của Arc testnet. Nếu không thì ghi kết quả vào `docs/SOURCES.md` và bỏ qua.
- View `previewPolicy` (hoặc một contract Lens riêng nếu ProtectionManager quá lớn; hiện ~14.2 KB / 24 KB). Dùng cùng công thức với `_quote`, trả về:
  - HF hiện tại;
  - giá collateral tại trigger;
  - giá thanh lý hiện tại;
  - giá thanh lý sau khi trả nợ về target;
  - số tiền dự kiến trả tại trigger.
- Test:
  - đường mới cho cùng kết quả với deposit → createPolicy;
  - thiếu approve thì revert;
  - token fee-on-transfer chỉ được ghi có số thực nhận;
  - `depositAndAllocate` chỉ manager gọi được;
  - fuzz: free + allocated luôn bằng balance của vault;
  - nếu có permit: chữ ký sai, hết hạn hoặc dùng lại đều revert.
- Cập nhật ADMIN_AND_TRUST.md và THREAT_MODEL.md.

**FIX 8 (deploy v3 và đồng bộ; chỉ sau khi chủ dự án nói "deploy")**
- Deploy bằng `contracts/script/deploy-testnet.mjs`. Script này đã truyền adapter vào constructor và đặt lãi mock 10 %.
  - **Phải sửa trước khi deploy:** chuyển ownership feed sang địa chỉ FEED_OWNER thay vì keeper. Cả `Deploy.s.sol` và `deploy-testnet.mjs` hiện vẫn chuyển cho keeper.
- `PriceRefund.t.sol` phải pass. Verify toàn bộ contract trên Blockscout (explorer.testnet.arc.io).
- Lưu manifest cũ thành `contracts/deployments/arc-testnet-v2.json`. Cập nhật:
  - `arc-testnet.json`;
  - `apps/web/lib/chain.ts`;
  - ABI (`node contracts/script/gen-abi.mjs`);
  - keeper;
  - README, JUDGE.md, `docs/IMPLEMENTATION_STATUS.md`, `docs/TESTNET_EVIDENCE.md`.
- Sau deploy: gọi `eth_call owner()` trên từng feed để xác nhận owner là FEED_OWNER, rồi ghi vào docs.
- Việc web đã hoãn tới FIX 8 (cần ABI v3):
  - "Execute now" gọi `executeProtection(id, pol.version)` và không còn bị `paused()` chặn;
  - "Add funds" bị chặn khi đang pause;
  - sửa text thẻ admin trong `components/landing-app.tsx` và `ERROR_TEXT.EnforcedPause` trong `lib/hedgora.ts` cho đúng timelock và pause 7 ngày;
  - thêm error mới (`VersionChanged`, `AlreadyQueued`…) vào ERROR_TEXT;
  - mọi chỗ docs còn ghi `executeProtection(id)` phải sửa.
- `/markets`:
  - tab đầu "Hedgora test markets (Arc Testnet)", đọc `TESTNET_MOCKS` on-chain: cặp tài sản, LT, tổng nợ, lãi suất, giá, tuổi giá;
  - tab Morpho ghi "Arc Mainnet · read-only";
  - tab Aave nay đọc Main Spoke trên Arc Mainnet (2026-12-10; trước đó đọc Ethereum);
  - header không được ghi tên mạng khác với dữ liệu đang hiển thị.
- Tạo `apps/web/lib/integration-status.ts` làm nguồn sự thật duy nhất cho landing, /docs, /markets, README và JUDGE.

**FIX 3 (tách quyền feed, proof, bench; trên v3)**
- Tách phần refresh feed ra `keeper/feed-refresher.mjs`, chạy bằng khoá FEED_OWNER. Keeper chính không còn gọi `setPrice`. Cập nhật `keeper/README.md` và gửi chủ dự án danh sách thay đổi biến Railway.
- Proof: một vị thế có bảo vệ và một vị thế không (hai ví khác nhau); FEED_OWNER hạ giá. Ghi lại cho cả USDC và EURC:
  - tx hạ giá, tx ProtectionExecuted, tx Liquidated;
  - HF trước và sau;
  - khoảng cách block.
- Bench:
  - ≥ 12 lần chạy có keeper (6 USDC, 6 EURC, ≥ 2 lần bị cap chặn);
  - 5 lần permissionless khi keeper đã dừng, với `BENCH_KEEPER_STOPPED_CONFIRMED=yes`;
  - số liệu lấy từ `summary.mjs`; sửa mọi câu "40-run".
- JUDGE.md: dòng đầu là bảng "60-second proof" có link explorer, kèm p50/p95 thật. Thêm proof của FIX 5: một lần execute permissionless có tip ≥ gas của chính tx đó, kèm tỷ lệ.

**UX-2..7 (frontend trên v3)**
- `/protect` một màn hình duy nhất:
  - 3 preset: Safe 1.50/1.80, Balanced 1.30/1.60 (mặc định), Minimal 1.15/1.40;
  - mọi thứ thể hiện theo giá;
  - một ô nhập số tiền;
  - phần Advanced thu gọn;
  - giá trị mặc định trong `lib/presets.ts`, có test;
  - công thức BigInt HF↔giá phải khớp `previewPolicy` trên ≥ 3 vị thế testnet thật, cả USDC lẫn EURC.
- Home: các thẻ trạng thái.
- Navigation: 4 mục (Home, Protect, Activity, More), bottom bar trên mobile. Route cũ phải redirect, không route nào được 404.
- Onboarding testnet 3 bước, dùng EIP-5792 nếu có.
- Text UI bằng ngôn ngữ thường; mọi Skip và revert đều có giải thích.
- Đếm số chữ ký ví thật: mục tiêu ≤ 2 cho một khoản vay đã có.
- Playwright ở 1440×900 và 390×844. Viết `docs/USABILITY_TEST.md`.

### 0.4 Lệnh QA

```bash
cd contracts && forge build && FOUNDRY_FUZZ_RUNS=1000 script/test-summary.sh all   # in số pass/fail/skip của forge, web, keeper; lấy số cho docs từ đây, không gõ tay (2026-12-10, v4: forge 235/0/4, 239; forge 1.8.4 tự in 230/0/4 vì gộp invariant; web 66; keeper 26 unit + 29 e2e + 27 e2e feed refresher)
cd contracts && FORK_TESTS=true forge test --match-path "test/fork/*"   # 12/12, dùng RPC public
cd keeper && npm test                                       # anvil e2e, phải in "all keeper checks passed"
cd keeper && npm run bench:test                             # "summary checks passed"
cd apps/web && npm test && npx tsc --noEmit --incremental false -p .
```

Kiểm tra UI: Playwright (`playwright-core` + Chrome) với ví EIP-6963 giả, đọc chain thật, chặn mọi lệnh gửi giao dịch.
- Nên build vào một bản copy tạm của `apps/web` rồi `next start` ở cổng khác (ví dụ 3400), để không đè `.next` của server đang chạy.
- Script harness cũ nằm trong scratchpad tạm của phiên trước, có thể đã mất.

### 0.5 Bẫy gặp trong đợt này

1. **Foundry:** `vm.prank` và `vm.expectRevert` áp dụng cho lời gọi kế tiếp, kể cả lời gọi view. Muốn truyền version thì đọc `uint32 ver = manager.policy(id).version;` **trước** `vm.prank`/`vm.expectRevert`, không đặt bên trong tham số.
2. **Test thay đổi adapter:** dùng `AdminOps.setAdapter(manager, admin, a, allowed)` trong `contracts/test/helpers/AdminOps.sol` (queue, warp 24 h, execute, rồi warp về thời điểm cũ). Bản thân timelock được test trong `AdminTimelock.t.sol`.
3. **ProtectionManager constructor** có thêm tham số thứ 4 là `address[] adapters`. Adapter không phụ thuộc manager, nên deploy adapter trước.
4. **Keeper:** khi anvil hoặc Arc ước tính gas trên state pending, revert `VersionChanged` chỉ hiện dạng "custom error 0xe13bf513". `revertOf` trong keeper đã khớp selector trong text lỗi.
5. **RPC public của Arc:** khoảng 20 `eth_call`/s. Gom đọc vào Multicall3; với `eth_getLogs` thì truyền mảng địa chỉ trong một request. Explorer Blockscout cũng trả 429.
6. **`forge fmt`:** CI không chạy fmt. Chỉ format file mình sửa, tránh diff lan sang file khác.

### 0.6 Bộ nhớ của Claude Code

Claude Code trên máy chủ dự án lưu ghi chú tại `~/.claude/projects/-Users-lelong-Downloads-Hedgoladefi/memory/` (`judge-fix-plan.md`, `keeper-wallet-decision.md`, `arc-rpc-read-limit.md`, …). Nội dung quan trọng đã chép vào mục 0 này. Agent khác chỉ cần đọc HANDOFF.md.

---

## 1. Hedgora là gì

Hedgora bảo vệ khoản vay trên **Arc**. App đọc được cả **Arc Testnet** (chain 5042002) và **Arc Mainnet** (chain 5042), người dùng chọn mạng trong menu mạng. Người dùng làm ba việc:
1. Nạp stablecoin (USDC hoặc EURC) vào một reserve của riêng họ.
2. Ký một policy: trigger HF, target HF, giới hạn mỗi lần, giới hạn mỗi ngày, cooldown, expiry, allocation.
3. Khi health factor rơi xuống trigger, keeper gọi executor. Executor trả nợ từ reserve, trong đúng các giới hạn đã ký.

Phần đã có:
- Frontend Next.js đầy đủ: landing, docs và 9 trang app.
- Risk engine viết bằng TypeScript.
- Đọc số dư thật từ Arc qua RPC.
- Không có dữ liệu mẫu: chế độ demo đã bị gỡ theo yêu cầu chủ dự án (2026-12-05). Màn hình nào chưa có dữ liệu chain thì nói rõ là chưa có.

Phần chưa có (ghi ngày 2026-12-04, **đã lỗi thời**): contract, keeper và assistant đều đã có (xem mục 0 và mục 10). Indexer riêng vẫn chưa có.

---

## 2. Quy tắc làm việc với chủ dự án (bắt buộc)

1. **Trả lời bằng tiếng Việt.** Text trong UI viết bằng tiếng Anh.
2. **Chỉ commit và push khi được yêu cầu.** Câu thường gặp là "push github". Commit lên `main` trực tiếp. Không commit secret hay `.env.local`.
3. **Không bịa dữ liệu.** Không có số dư giả, tx hash giả, audit giả, integration giả hay APY giả. Không thêm lại dữ liệu demo hay chế độ demo. Ví dụ tính toán (simulator, PolicyLab) luôn ghi rõ là giả định ("Demo", "Simulated", "example record, not on-chain", "Planned", "Unverified").
4. **Xác minh trước khi ghi địa chỉ contract.** Gọi `eth_call` (symbol, decimals) hoặc `eth_getCode` trên `https://rpc.testnet.arc.io`, rồi ghi ngày xác minh vào comment.
5. **Không dùng lại style hay tool của dự án cũ.** Không dùng skill `plinths-ui`, `defi-dapp-builder` hay CSS của dự án khác. Chủ dự án chỉ định nguồn nào thì dùng nguồn đó.
6. **CSS running-light-border do chủ dự án cung cấp phải giữ nguyên văn.** Nó nằm trong `globals.css`, mục "Running light border (user spec, verbatim)". Hiện chỉ dùng trên **policy console đang active** ở `/protection`. Không thêm vào chỗ khác nếu không được yêu cầu.
7. **Khi được hỏi ý kiến thiết kế, góp ý thẳng như một designer Web3 chuyên nghiệp**, kèm đề xuất cụ thể.
8. **Kiểm tra trước khi báo xong:** typecheck, build, chụp màn hình desktop và mobile, xem console có lỗi không (xem mục 8). Báo kết quả trung thực, bước nào chưa chạy thì nói rõ.

---

## 3. Chạy dự án

```bash
cd apps/web
npm install
npm run dev                                  # http://localhost:3000
npx tsc --noEmit --incremental false -p .    # typecheck (xem bẫy #1)
npm run build                                # production build, hiện có 14 route
```

`.env.example` chỉ chứa giá trị public. Mỗi mạng có biến deployment riêng: `NEXT_PUBLIC_PROTECTION_MANAGER` / `NEXT_PUBLIC_RESERVE_VAULT` (testnet) và `NEXT_PUBLIC_MAINNET_PROTECTION_MANAGER` / `NEXT_PUBLIC_MAINNET_RESERVE_VAULT` (mainnet). RPC đổi được bằng `NEXT_PUBLIC_ARC_RPC_URL` / `NEXT_PUBLIC_ARC_MAINNET_RPC_URL`. Khi biến deployment của mạng đang chọn còn trống, `net.deployed` là false và mọi nút ký giao dịch bị chặn, có ghi lý do.

Stack: Next.js 16.5 (App Router, Turbopack), React 19, TypeScript 7, viem 2.58, three 0.187. Next 16 có thay đổi phá vỡ, nên đọc `apps/web/AGENTS.md` và `node_modules/next/dist/docs/` trước khi dùng API lạ.

---

### Hosting (2026-12-05)
- **App:** Vercel project `hedgora` → https://hedgora.vercel.app. Root Directory `apps/web`, nối GitHub `longbds0108/hedgoraDefi`, push lên `main` là tự deploy. Biến `DEEPSEEK_API_KEY` (Production + Preview) đặt trên Vercel.
- **Keeper:** Railway project `vibrant-blessing` (id `aa7b9535-…`), service `hedgoraDefi`, Root Directory `keeper`, build bằng Dockerfile. Biến: `KEEPER_PRIVATE_KEY` (ví `0xeB54…0089`, chủ dự án tự đặt) và `REFRESH_MOCK_FEEDS`. Xem log: `railway logs --deployment` (máy đã `railway link`).
  - **Quan trọng: Railway tự deploy khi push lên `main`** (service nối GitHub, Root Directory `keeper`). Push `35506a8` đã deploy bản chưa throttle: 694 round lỗi `Request exceeds defined limit.` trong khoảng 17:11:50Z–17:34:59Z (23 phút), không gửi được giao dịch nào. Mỗi push vào `main` vì vậy là một lần deploy keeper thật; kiểm tra `railway logs` sau mỗi push.
  - **Cập nhật (2026-12-06):** Railway chạy bản WebSocket (`railway up --detach` từ `keeper/`), có dòng `keeper started` với `chainId=5042002` và manager v2, và `watching Arc new blocks over WebSocket`. Số round tối đa 1 lần mỗi `ROUND_MIN_INTERVAL_MS` (2 s): bản đầu chạy một round mỗi block và bị RPC Arc từ chối (`Request exceeds defined limit.`), nên đã rollback về bản 15 s (commit `241e3f2`) rồi deploy lại bản đã throttle. Chưa đặt `ALERT_WEBHOOK_URL` (biến bí mật, không ghi giá trị vào repo).
- Thư mục gốc có `.vercel/` và `.env.local` (token OIDC của Vercel CLI); cả hai đã được gitignore.

---

## 4. Bản đồ code (`apps/web`)

| File | Vai trò |
|---|---|
| `app/page.tsx` + `app/landing.css` | Landing: bản trước redesign, khôi phục nguyên trạng ngày 2026-12-17 theo yêu cầu chủ dự án. Toàn bộ CSS nằm trong phạm vi `.landing-home` (quy tắc đầu file xoá mọi style của `globals.css` bên trong landing), keyframe có tiền tố `lp-`, nên không lẫn sang dapp và docs. Không nạp wagmi |
| `components/landing/*`, `lib/core-scene.ts` | Các phần của landing; `core-scene` là quả cầu 3D (`three`, chỉ nạp trong trình duyệt). `components/landing-example.ts` là khoản vay mẫu của Simulator |
| `components/site.tsx` + `app/site.css` | `SiteNav`, `SiteFooter` của docs (landing có bản riêng trong `components/landing/parts.tsx`); `components/faq.tsx` là FAQ của docs |
| `app/docs/page.tsx` + `app/docs/docs.css` | Docs 3 cột: User guide và Developer documentation, tìm kiếm trên chính nội dung trang (`components/docs-nav.tsx`), `components/code-block.tsx`, sơ đồ `components/architecture.tsx` |
| `app/(app)/*` + `app/(app)/app.css` | home, markets, positions, protect (wizard 4 bước), reserve, topup, simulator, assistant, activity, settings |
| `components/cards.tsx`, `components/charts.tsx`, `components/loan-view.tsx`, `components/art.tsx` | Thẻ dùng chung (Metric, Action, Info, Chart), `HealthChart`, `HealthGauge`, `Donut`, biểu đồ theo khoản vay, hình minh hoạ SVG |
| `components/app-shell.tsx` | Sidebar thu gọn được (nhớ lựa chọn), topbar, breadcrumb, thanh dưới trên điện thoại, `PageHeader` |
| `lib/abi.ts` | ABI sinh từ đúng bản build đã deploy và verify (solc 0.8.28). Không sửa tay; build lại contract thì sinh lại |
| `lib/hedgora.ts` | Lớp đọc: `readPortfolio(net, owner)` đọc reserve, vị thế, policy, `quote` tại **một block** (multicall batch qua Multicall3); `readActivity` gộp log từ API explorer (Blockscout, đủ lịch sử, bị rate limit 429, index trễ vài giây) với log 5.000 block gần nhất từ RPC (RPC public từ chối range lớn hơn); `explainError` giải mã revert thành câu dễ hiểu |
| `lib/portfolio.tsx` | `PortfolioProvider` (bọc các trang app trong `app/(app)/layout.tsx`): dữ liệu live, poll 20 s, `send(title, steps)` chạy từng bước simulate → ký ví → chờ receipt, dừng ở bước lỗi, rồi đọc lại |
| `components/hedgora-ui.tsx` | `TxPanel` (tiến trình giao dịch + link explorer), `AmountField`, `NumField`, `LiveData` (loading/lỗi/stale/paused), `BlockStamp`, `fmtTok` (cắt bớt, không làm tròn lên), `parseAmount`, `priceAtHf`, `hfAfter` |
| `components/get-started.tsx` | Thẻ "Get started" trên Dashboard: 7 bước, tự đánh dấu từ dữ liệu on-chain, có deep link `/positions?manage=<market>&op=<mint|collateral|borrow|…>`; ẩn theo từng ví (localStorage) |
| `components/price-lab.tsx` | "Testnet price lab" trên Positions (`#price-lab`): chủ feed mock đổi giá (−30…+10%, giá tuỳ ý, làm mới giá cũ) và xem HF/trigger trước khi ký; chỉ hiện với ví đang làm chủ feed (bình thường relay Pyth Pro làm chủ nên không ai thấy) |
| `lib/decimal.ts` | Đọc số người dùng gõ: `1,5` là 1.5; `1,500` mơ hồ nên từ chối kèm gợi ý. Mọi ô nhập số phải đi qua đây |
| `lib/repay-floor.ts` | Mức trả tối thiểu 2.00 của contract v4: `minDebtForPresets`, `minTargetFor`, `policyReach` (policy có trả được tại trigger không, nếu không thì từ giá nào) |
| `lib/activity-cache.ts` | Lịch sử sự kiện lưu trong localStorage theo ví. Explorer chỉ cho 10 request mỗi ~25 phút, nên lịch sử đọc một lần rồi nối tiếp qua RPC |
| `components/tx-float.tsx` | Thẻ nổi báo giao dịch hỏng khi `TxPanel` không nằm trong màn hình |
| `components/activity-list.tsx` | Danh sách sự kiện gom theo ngày và ngăn kéo chi tiết giao dịch (Activity, Dashboard) |
| `components/source-gate.tsx` | `SourceGate` quyết định hiển thị gì theo nguồn dữ liệu (disconnected / wrong-network / live). Còn có `LiveWalletCard`, `NotDeployed` |
| `components/page-intro.tsx` | Thẻ mở đầu của từng trang: bản đầy đủ khi chưa nối ví (Protect, Positions, Reserve, Activity, Top up) và `PageHero` ngắn cho Markets, Simulator, Assistant, Settings. Hình ở `components/art.tsx` |
| `components/ui.tsx` | Các component UI cơ bản, `TokenIcon` (ảnh trong `public/tokens`) |
| `lib/chain.ts` | `NETWORKS.testnet` / `NETWORKS.mainnet` (chain có `contracts.multicall3`, RPC, explorer, tokens USDC/EURC/cirBTC, infra, deployment, `deployBlock`, `markets` (`MarketRef`: market, adapter, feed, collateral; mock chỉ gắn với `TESTNET_CORE`), `realFunds`), `TESTNET_CORE`, `TESTNET_MOCKS`, `networkByChainId`, `explorerAddress(net, a)`, `notDeployedReason(net)`, `CCTP_DOMAIN_ARC`, `ECOSYSTEM` |
| `lib/risk.ts` | Risk engine BigInt WAD (1e18): `compute`, `validatePolicy`, `hfAtPrice`, `fmtMoney`, … |
| `lib/types.ts` | Kiểu dữ liệu `Position`, `Policy`, `PolicyStatus`, `ReserveLedger` (không có dữ liệu) |
| `lib/derive.ts` | `viewPosition`, `policiesIn(asset, …)`, `reserveSummary` |
| `lib/app-state.tsx` | Kết nối ví (EIP-1193), đọc dữ liệu live (gas, USDC, EURC tại một block cố định). Xoá cờ cũ `hedgora:demo` khỏi localStorage |
| `lib/network.ts` | Mạng đang chọn (`useSelectedNetwork`, `setSelectedNetwork`, lưu ở localStorage `hedgora:network`, mặc định testnet). Mỗi mạng có poller block riêng chạy song song (`useNetworkStatus(id?)`), `publicClient(id)` |
| `contracts/` (Foundry, ngoài `apps/web`) | `ReserveVault` (sổ free + allocation theo từng owner, từng token; không có quyền admin với tiền), `ProtectionManager` (policy, giới hạn, `quote(id)` giải thích lý do skip, execution permissionless mặc định với opt-in `keeperOnly`), `RepayExecutor` (trả nợ nguyên tử, kiểm tra nợ giảm đúng), `ILendingAdapter`, mocks chỉ cho testnet. Thư viện cài bằng npm (`npm install`), không dùng submodule. Test: `forge test -vv`. Chưa audit; đã deploy lên Arc Testnet |
| `keeper/` (ngoài `apps/web`) | Keeper Node + viem: WebSocket new-block subscription, fallback poll 1 giây; dùng Multicall3 để đọc status và quote tất cả policy active mỗi block. Simulate trước khi gửi, ký một lần và gửi lại cùng bytes; safety cooldown + contract check xử lý nhiều keeper. JSON logs, `/health`, webhook cho lỗi vòng, gas thấp, giá stale. `npm run dry` / `once` / `start`; testnet only. Xem `keeper/README.md` |
| `bench/` (ngoài `apps/web`) | `price-drop.mjs` lên lịch cập nhật mock feed và ghi receipt vào CSV; `independent-executor.mjs` chạy executor riêng khi keeper dừng; `summary.mjs` sinh summary từ CSV. Kịch bản yêu cầu 40 policy testnet đã chuẩn bị. Chưa có kết quả 40 vòng live trong workspace. Xem `bench/README.md` |
| `public/eco`, `public/tokens` | Logo lấy từ CoinGecko API, resize về 128px và lưu ngay trong repo. Riêng logo Arc được cắt từ ảnh chủ dự án gửi |

---

## 5. Logic nghiệp vụ cần giữ

- **Công thức:** `HF = qty × price × LT / debt`. Số tiền trả nợ thực tế là `actual = min(desired, debt, allocation, maxPerExecution, dailyRemaining)`. Kết quả là `full`, `partial` hoặc `insufficient`. Mọi phép tính dùng BigInt WAD, không dùng float, trừ phần vẽ chart.
- **Nhiều stablecoin, trả nợ cùng loại tiền:**
  - Mỗi stablecoin có một sổ reserve riêng.
  - Policy chỉ dùng reserve của **loại tiền mà vị thế đang nợ**: nợ USDC trả bằng USDC, nợ EURC trả bằng EURC.
  - **Không có bước đổi tiền (FX)** trong luồng trả nợ.
  - Không bao giờ cộng chung USDC và EURC vào một con số.
- **Giá theo đơn vị nợ:** `Position.collateral.price` tính theo loại tiền nợ (USD với nợ USDC, EUR với nợ EURC). Khi hiển thị dùng `fmtMoney(x, debtSymbol)`; không dùng `fmtUsd` cho số liệu của vị thế.
- **Thập phân:** gas native USDC dùng 18 decimals. USDC và EURC qua ERC-20 dùng 6 decimals, cirBTC dùng 8. Không trộn `msg.value` với `balanceOf` (Arc docs có cảnh báo điều này).
- **Ba nguồn dữ liệu:** `disconnected`, `wrong-network`, `live`. Khi `live` và mạng có deployment, Dashboard, Positions, Protection, Reserve, Activity đọc thẳng từ contract (`lib/hedgora.ts`) và ký giao dịch thật. Không có dữ liệu mẫu ở bất kỳ đâu; đọc lỗi thì báo lỗi, giữ số cũ kèm nhãn stale.
- **Giao dịch:** luôn simulate trước khi mở ví (bắt revert kèm lý do), approve **đúng số tiền**, Max của USDC chừa 0,10 USDC làm gas. Keeper không bao giờ được hiển thị là "running" vì app không quan sát được uptime.

---

## 6. Dữ liệu Arc đã xác minh (2026-12-04)

**Mainnet** (chain 5042, `0x13b2`, RPC `https://rpc.mainnet.arc.io`, explorer `https://explorer.arc.io`, tiền thật, không có faucet): USDC `0x3600…0000` (6 dp), EURC `0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1` (6 dp), cirBTC `0x171A4217b86A807A64eB94757Db6849fb4bDbAA0` (8 dp). CCTP, Gateway, StableFX có địa chỉ **khác testnet**; Permit2 và Multicall3 giống nhau. Tất cả đã đọc on-chain hoặc kiểm tra bytecode. Danh sách đầy đủ ở `NETWORKS.mainnet` trong `lib/chain.ts`.

**Testnet:**

| Mục | Giá trị | Cách xác minh |
|---|---|---|
| Chain ID | 5042002 (`0x4cef52`) | docs.arc.io |
| RPC / Explorer | `https://rpc.testnet.arc.io` / `https://explorer.testnet.arc.io` | docs.arc.io |
| USDC native gas/value | native balance dùng 18 dp; cùng số dư với ERC-20 interface | Arc docs EVM differences |
| USDC ERC-20 | `0x3600000000000000000000000000000000000000`, 6 dp | gọi eth_call / Arc docs; không cộng với native balance |
| EURC | `0x89B50855Aa3bE2F677cD6303Cec089B5F319D72a`, 6 dp | gọi eth_call |
| cirBTC | `0xf0C4a4CE82A5746AbAAd9425360Ab04fbBA432BF`, 8 dp | gọi eth_call |
| CCTP domain | 26 (chỉ có Standard transfer, không có Fast) | Circle docs |
| TokenMessengerV2 / MessageTransmitterV2 | `0x8FE6…2DAA` / `0xE737…E275` | eth_getCode |
| Gateway Wallet / Minter | `0x0077…19B9` / `0x0022…475B` | eth_getCode |
| StableFX FxEscrow | `0xd682…2E10` (cần API key do Circle cấp) | eth_getCode |
| Permit2 / Multicall3 | `0x0000…8BA3` / `0xcA11…CA11` | eth_getCode |
| Faucet | https://faucet.circle.com (USDC testnet) | Arc docs |

Địa chỉ đầy đủ có trong `lib/chain.ts`.

Không dùng được hoặc chưa xác minh:
- Arc docs hiện mô tả cách triển khai paymaster ERC-4337 dùng native USDC ở EntryPoint; tính năng này chưa được Hedgora tích hợp. Không nhầm với Circle Paymaster.
- Aave V4, Morpho, Chainlink trên Arc: chưa xác minh, UI hiển thị là Planned hoặc Unverified.
- `portal.arc.io` chặn truy cập tự động (lỗi 403).

---

## 7. Design system (từ 2026-12-17, nhánh `ui-redesign`)

Thay cho bộ "Luminous" cũ (nền đen, góc vuông, WebGL).

- **Token** nằm ở đầu `apps/web/app/globals.css`, có đủ bộ dark (mặc định) và light. Nền navy, primary xanh dương, teal cho trạng thái an toàn. Không viết màu cứng trong component.
- **Nút đặc dùng `--primary-fill`, không dùng `--primary`:** chữ trắng trên `#4F8CFF` chỉ đạt 3.2:1. Chữ xanh trên nền `--primary-soft` dùng `--primary-on-soft`.
- **CSS layer:** `@layer app, utilities`. `globals.css` giữ token, component chung, khung app; mỗi vùng có file riêng (`app/(app)/app.css`, `site.css`, `landing.css`, `docs/docs.css`). Không cần `!important`.
- **Chữ:** Geist; Geist Mono chỉ cho địa chỉ, hash và mã.
- **Landing và docs theo theme người dùng chọn**, không còn ép dark.
- **Trang chủ phải gọn:** chủ dự án từng phàn nàn "nhiều chữ, rối".
- **Chuyển động:** chỉ transform/opacity, luôn tôn trọng `prefers-reduced-motion`. `page-in` không bắt đầu từ `opacity: 0` vì sẽ làm LCP chậm (đo được 0.9 s → 6.8 s).
- **Vùng cuộn ngang phải có `position: relative`**, nếu không các nhãn `.sr-only` bên trong làm cả trang tràn ngang.

---

## 8. Quy trình kiểm tra (QA)

### Chạy toàn bộ kiểm tra (giống `.github/workflows/ci.yml`)

```bash
cd contracts && npm ci && forge build && FOUNDRY_FUZZ_RUNS=1000 forge test        # 109 đạt, 3 skip (fork)
FORK_TESTS=true forge test --match-path 'test/fork/*'                             # 6 đạt, cần mạng
cd ../keeper && npm ci && npm test && npm run bench:test                           # keeper 23 kiểm tra, bench 5 kiểm tra
cd ../apps/web && npm ci && npx tsc --noEmit --incremental false -p . && npm test && npm run build
```

- Fork tests không chạy trong CI (cần mạng và RPC công khai).
- `keeper npm test` cần `anvil` (Foundry) trên PATH.
- CI chạy trên push vào `main` và trên pull request. Badge chỉ thêm sau lần chạy xanh đầu tiên trên GitHub.

### Kiểm tra giao diện (thủ công, trước khi nhận việc)

Sau mỗi thay đổi:
1. `npx tsc --noEmit --incremental false -p .`
2. `npm run build`
3. Chụp Playwright ở 1440×900 và 390×844. Kiểm tra trang không chứa chữ "demo".
4. Kiểm tra mỗi route:
   - `document.documentElement.scrollWidth - innerWidth === 0` (không tràn ngang);
   - không có `console.error` hay `pageerror`.
5. Với landing, cuộn hết trang trước khi chụp full-page: các mục `[data-reveal]` chỉ hiện khi vào khung nhìn.
6. Thao tác tiền chạy trên fork, không gửi gì lên testnet: `anvil --fork-url https://rpc.testnet.arc.io --port 8547 --chain-id 5042002`, rồi `node e2e/protect-fork.cjs` (khoản vay mới → bảo vệ) và `node e2e/actions-fork.cjs` (nạp thêm, tạm dừng, vay, trả, thế chấp, dừng, nạp và rút reserve, ví từ chối). anvil không mô phỏng được chuyển USDC native trong contract, nên dùng thị trường EURC và đặt số dư EURC bằng `anvil_setStorageAt` (slot 9). Ví mẫu của anvil có thể đã bị gắn code EIP-7702 trên testnet, làm chữ ký permit EURC bị từ chối: xoá bằng `anvil_setCode <ví> 0x` trên fork.

Ví dụ smoke test (Playwright cài riêng ngoài repo, dùng `channel: 'chrome'`):

```js
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ channel: 'chrome' });
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    const ctx = await b.newContext({ viewport: { width: w, height: h } });
    const p = await ctx.newPage(); const errs = [];
    p.on('console', (m) => m.type() === 'error' && errs.push(m.text())); p.on('pageerror', (e) => errs.push(String(e)));
    for (const r of ['/', '/docs', '/dashboard', '/markets', '/positions', '/protection', '/reserve', '/simulator', '/assistant', '/activity', '/settings']) {
      await p.goto('http://localhost:3000' + r, { waitUntil: 'networkidle' }); await p.waitForTimeout(1500);
      const ov = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      console.log(w, r, 'overflow', ov, errs.splice(0).join(' | '));
    }
    await ctx.close();
  }
  await b.close();
})();
```

---

## 9. Bẫy đã gặp

1. **Cache của `tsc` che lỗi.** `tsconfig` bật `incremental` nên `tsc --noEmit` có thể báo OK dù đang có lỗi. Luôn thêm `--incremental false`, hoặc chạy `npm run build`.
2. **Không cắt `globals.css` theo comment.** Từng có lần thay một khối CSS bằng cách cắt từ comment này đến comment kia, và xóa mất CSS của app-shell, wizard và chart. Chỉ sửa đúng đoạn cần sửa (Edit/replace có kiểm tra số lần xuất hiện), rồi build và xem lại các trang app.
3. **Specificity:** `.policy-console .grid-control` thắng các rule responsive của `.grid-control`, nên nó có media rule riêng.
4. **zsh và dấu `?`:** truyền route có `?` cho script thì phải đặt trong nháy đơn, ví dụ `'/reserve?asset=EURC'`.
5. **Core trên hero:** sau khi HMR recompile ở dev, core có thể mất khoảng 6 giây mới sang trạng thái "animated". Production không bị.
6. **Logo ETH trên nền đen:** logo ETH chìm vào nền đen. `.token-img` có nền `#f0f8ff`, đừng bỏ.
7. **`apps/web/AGENTS.md`** do `next dev` tự tạo lại. Cứ để nguyên.
8. **Giá mock quá hạn sau 1 giờ** nếu không có keeper chạy với `REFRESH_MOCK_FEEDS` (hoặc chủ feed bấm "Refresh same price" ở Price lab). Khi đó mọi policy bị skip `StalePrice`; đây là hành vi đúng của contract, không phải lỗi app.

---

## 10. Lịch sử quyết định chính

> Chủ dự án quyết định (2026-12-05): hoàn thiện mượt trên testnet trước, mainnet làm sau.

1. Dựng UI từ blueprint (tên ArcShield), sau đó đổi tên thành **Hedgora**.
2. Redesign "Luminous Financial Infrastructure": nền đen, ice-blue, Geist, core WebGL có annotation, các section kiểu editorial.
3. Giảm chữ ở trang chủ. Bỏ mục Simulation khỏi landing (simulator vẫn có trong app).
4. Đưa 5 hệ sinh thái vào hero strip; logo lấy từ CoinGecko.
5. Thêm icon token và hình minh họa làm điểm nhấn (BTC→USDC, reserve SVG, before/after).
6. Thay sơ đồ 13 node ở landing bằng luồng 3 bước Monitor → Trigger → Repay; sơ đồ chuyển sang `/docs#architecture`. Bớt nhãn `[ ]` và chữ mono. Running light chỉ còn ở policy active.
7. Thêm EURC: reserve theo từng stablecoin, trả nợ cùng loại tiền, đọc số dư EURC thật, thêm vị thế và market cirBTC/EURC, thêm danh sách hạ tầng Arc vào docs và settings. Rà lại toàn bộ nội dung cho khớp (không còn câu "chỉ USDC").
8. Bổ sung thông tin Arc (block ~0,5 s đo on-chain, finality < 1 s không reorg, gas USDC) vào mục 02 trang chủ.
9. Chạy song song Mainnet và Testnet: menu mạng ở pill trạng thái (landing, topbar, drawer mobile), Settings có bộ chọn và hai heartbeat song song, Docs liệt kê cả hai mạng. Ví lệch mạng thì có hai lựa chọn: chuyển ví hoặc chuyển Hedgora. Mainnet luôn có cảnh báo tiền thật, chỉ đọc. Ví hiển thị **một** số dư USDC (native 18 dp và ERC-20 6 dp là cùng một khoản tiền).
10. Hoàn thiện trang chủ: thêm mục 05 The app (tour 6 màn hình, mỗi ô có nhãn Demo data / Simulated / Backend not connected / Live), 07 Security theo 4 vai trò, 08 Status (đã làm, sắp làm, mới là kế hoạch). Nav landing có 5 mục: Product, How it works, The app, Security, Docs.
11. Gỡ toàn bộ demo (2026-12-05): xoá `lib/demo.ts`, demo mode, banner, `TxFlowModal`, wizard, bảng vị thế và các thân trang chạy bằng dữ liệu mẫu; xoá market mock khỏi /markets; bỏ khối Risk disclosure ở trang chủ. Dải hệ sinh thái ở hero thành băng chạy chậm từ phải sang trái (dừng khi hover, tắt khi reduced-motion), mỗi ô 3 hàng đều nhau.

12. Nối app với contract (2026-12-05): đọc/ghi on-chain ở 5 màn, sandbox market mock trên Positions (mint mcirBTC, thế chấp, vay, trả, rút), keeper script. E2E thật trên testnet bằng ví deployer: mở vị thế cirBTC/EURC, vay 46 EURC (HF 1,29), nạp 10 EURC, tạo policy #2, keeper trả 9 EURC → HF 1,60, rồi pause/resume/release. Nạp thanh khoản cho market mock từ ví deployer (USDC 25, EURC 50; market mock không có hàm rút cho người cấp vốn) và đặt lại feed cirBTC/USD về 80.000.
13. Nghiệm thu Arc Testnet (2026-12-05), chi tiết và tx trong `docs/TESTNET_EVIDENCE.md`:
    - Keeper trên Railway (ví keeper riêng) tự trả nợ policy #3 của ví demo `0xd3cC…Eab7` ba lần, lần lượt bị chặn bởi hạn mức mỗi lần, hạn mức ngày và allocation. Lần đầu 4 giây sau block trigger. Trigger bằng cách vay thêm, vì feed mock thuộc ví keeper.
    - Pause/revoke trong vùng trigger: không có lần trả nào trong 91 giây; revoke trả allocation về số dư khả dụng.
    - Cả vòng đời policy #4 chạy qua UI.
    - Keeper viết lại: ký một lần rồi gửi lại cùng bytes; mô phỏng ngay trước khi gửi; log mỗi vòng; có `/health`; 13 kiểm tra trên anvil (`npm test`).
    - Thêm 15 test biên Foundry (67 tổng).
14. v2 + tích hợp Arc thật (2026-12-05), chi tiết trong `docs/TESTNET_EVIDENCE.md` và nguồn địa chỉ trong `docs/SOURCES.md`:
    - `executeProtection` permissionless (ai cũng gọi được), tip tuỳ chọn ≤ 50 bps có trần `tipMax`, policy có thể chọn `keeperOnly`. Ví không có quyền gì đã thực thi policy #1 và nhận tip trên testnet.
    - Redeploy toàn bộ (v2) bằng ví deployer mới; verify đủ 14 hợp đồng; v1 giữ ở `arc-testnet-v1.json` (deprecated).
    - Market chính nhận cirBTC testnet của Circle; mcirBTC còn làm market dự phòng.
    - CCTP V2: trang `/topup` và `contracts/script/cctp-topup.mjs`; đã chạy thật 1 lần Base Sepolia → Arc → reserve.
    - `StorkPriceAdapter` + `executeProtectionWithPrice` + keeper lấy giá ký từ API Stork: đã test, chưa deploy (không có API key, feed testnet cũ 166,7 ngày).
    - `MorphoBlueAdapter`, `AaveV4Adapter`: unit + fork test, chưa deploy (không có trên Arc Testnet).
    - `RepayExecutor` cho phép lệch làm tròn tối đa 2 đơn vị (Aave V4 trên fork thiếu 1 đơn vị).
    - Test: forge 109 đạt + 3 skip (fork), fork 6/6, keeper 17/17, web 10/10.
15. Keeper nhiều block, bench, CI và trung thực hoá (2026-12-06):
    - Keeper (`keeper/keeper.mjs`): đăng ký block mới qua WebSocket, fallback polling `INTERVAL_MS` (mặc định 1 s); mỗi vòng đọc `quote()` của mọi policy qua Multicall3 và gửi tối đa một tx cho mỗi policy. Giữ nguyên: mô phỏng trước khi gửi, ký một lần và gửi lại đúng bytes, log JSON, `/health`. Alert webhook (`ALERT_WEBHOOK_URL`) cho lỗi vòng, gas thấp và giá cũ; URL không bao giờ vào log.
    - Test keeper: 23 kiểm tra (thêm 13: webhook nhận `low-gas` và `round-failure`, token không lộ; 14: WebSocket bị từ chối thì chuyển sang polling; 15: từ chối manager v1 lúc khởi động; 16: throttle round, block mới nhất thắng).
    - `bench/`: `price-drop.mjs` (driver), `independent-executor.mjs` (executor không phụ thuộc keeper), `summary.mjs` (sinh `summary.md` từ `runs.csv`), `test/summary.test.mjs` (5 kiểm tra trên fixture). **Chưa chạy live:** thiếu key feed owner (ví keeper), chưa có policy chuẩn bị, chưa có EURC. Xem `bench/README.md`.
    - `.github/workflows/ci.yml`: contracts (build, test 1000 fuzz runs), keeper (e2e anvil, bench test), web (typecheck, test, build). Dùng `actions/checkout@v4`, `actions/setup-node@v4`, `foundry-rs/foundry-toolchain@v1` (đều có tag). **Chưa chạy trên GitHub.**
    - `JUDGE.md` (một trang) và README mới: ràng buộc "đã chứng minh ở đâu", kiến trúc, vai trò, giới hạn.
    - Landing: sửa mọi chỗ không khớp code (chi tiết trong lịch sử git). Số minh hoạ đều tính được từ đầu vào và có ghi rõ là minh hoạ. Số màn hình là 10. Đã bỏ các chuỗi `checking…` và `block …` khi chưa có dữ liệu.
    - `.gitignore`: đã khôi phục các dòng bị mất (`.next/`, `out/`, `next-env.d.ts`, `*.tsbuildinfo`).
    - Đo thực tế: thời gian block trung bình 0,505 s (400 block trong 202 s). Gas price 25 gwei.
    - Simulator dùng cùng cách làm tròn với contract (test đối chiếu event thật: `npm test` trong apps/web) và lấy vị thế thật kèm `quote()`.
    - Luồng gửi giao dịch kiểm tra lại chain/account ngay trước khi ký và đọc lại dữ liệu từ block chứa receipt.
    - Đổi tài khoản thì xóa ngay dữ liệu ví cũ; ngắt kết nối trong app thì ví không tự kết nối lại.
    - Assistant ghi rõ nguồn dữ liệu của câu trả lời.
    - Keeper deploy lên Railway bằng `railway up` (từ file local, chưa push).
---

## 11. Việc tiếp theo (theo thứ tự ưu tiên)

> Việc đang làm hiện tại nằm ở **mục 0** (2026-12-09). Danh sách dưới đây là từ 2026-12-06; một phần đã xong hoặc đã được thay thế bởi kế hoạch ở mục 0.

**0. Việc cần làm ngay (2026-12-06)**
1. CI trên GitHub: xem tab Actions sau khi push. Nếu đỏ, sửa; chỉ thêm badge sau khi xanh.
2. Keeper trên Railway đã chạy bản WebSocket (xem mục Hosting). Còn lại: đặt `ALERT_WEBHOOK_URL` trong Railway khi có URL.
3. Bench live (`bench/`): cần (a) `BENCH_FEED_OWNER_PRIVATE_KEY` = khoá ví keeper, đặt trong file `.env` không commit hoặc biến môi trường trên máy; (b) EURC trên ví demo `0xd3cC…Eab7` (faucet Circle); (c) `bench/cases.json` với 30 + 10 policy đã chuẩn bị, có cap-binding cho cả USDC và EURC; (d) quyết định có tạm dừng Railway keeper trong pha automatic không, để cột `executor` sạch.
4. Admin (quyết định 2026-12-06): Testnet: the deployer 0x6908…446B remains owner by decision; a mainnet deployment would use a new multisig. `script/handover.mjs` giữ khối chặn v1 và không được chạy tới ví admin v1 đã lộ khoá.

**A. Lõi sản phẩm (theo blueprint §5)**
1. Contract Foundry: **v2 đã deploy lên Arc Testnet** (2026-12-05, lịch sử #14), địa chỉ trong `contracts/deployments/arc-testnet.json` và mặc định trong `TESTNET_CORE` (`lib/chain.ts`). Đoạn dưới mô tả lần deploy v1 (nay deprecated). Deploy bằng viem + solc-js 0.8.28 (máy chưa có Foundry), cùng thứ tự với `script/Deploy.s.sol`. Smoke test on-chain đạt (policy #1: HF 1.20 → trả 5 USDC → HF 1.60). `forge test` đạt 52/52 (thêm `test/Branches.t.sol`: vòng đời policy, giới hạn admin, bind vault, adapter gian lận); coverage nhánh: Manager 85%, Executor 100%, Vault 100%. Cả 10 hợp đồng đã verify source trên explorer.testnet.arc.io (exact match, gửi standard JSON input của solc-js; nếu deploy lại bằng forge thì dùng `forge verify-contract --verifier blockscout`).
   - Xoay khoá admin: key của owner v1 bị lộ nên đã redeploy v2 bằng deployer mới; owner là `0x6908c98155284A07b44a53e796592e602F7b446B` (quyết định cho testnet). Mainnet sẽ dùng multisig mới.
   - Chain Arc Testnet có `requestsHash` trong block (Prague), nên `evm_version = cancun` chạy được.
2. ~~Luồng đọc/ghi trong app~~ **xong** (xem mục 4 và lịch sử #12).
3. Keeper block subscription, 1 s fallback, webhook hook, benchmark driver và independent executor đã được triển khai trong workspace. Railway hiện có thể vẫn chạy image cũ đến khi deploy lại. Chưa có webhook URL, prepared case file, hay báo cáo 40 vòng live. Execution permissionless mặc định; nhiều keeper cùng lúc được bảo vệ bằng simulation và contract cooldown/recheck. Activity vẫn dùng explorer API + RPC, chưa có indexer riêng.
4. **Oracle thật (bước 5).** Đã khảo sát Arc Testnet (2026-12-05): Chainlink chỉ có trên Mainnet; Pyth trên testnet chỉ có contract Pro không lưu giá; Stork `0xacC0a0cF13571d30B4b8637996F5D6D774d4fd62` có BTCUSD nhưng lần cập nhật cuối ~166 ngày trước (pull oracle, cần API key Stork để đẩy giá); RedStone/Chronicle chưa xác nhận. Vì vậy testnet vẫn dùng feed mock. `StorkPriceAdapter` đã viết và test (kể cả fork Arc Testnet); để chạy thật cần API key Stork (đặt `STORK_API_KEY` phía server/keeper), deploy adapter + market + adapter market, `setAdapter`, rồi đặt `STORK_ADAPTERS` cho keeper. Chainlink thông báo Data Feeds có trên Arc **Mainnet** (changelog 2026-09-09), chưa thấy feed cho Testnet. Lấy địa chỉ ở docs.chain.link/data-feeds/price-feeds/addresses?network=arc và kiểm tra on-chain (`description`, `decimals`, `latestRoundData`, heartbeat so với `maxOracleAge`) trước khi dùng. Market mock nhận feed qua constructor nên muốn đổi feed phải deploy market + adapter mới và `setAdapter`.
5. **Lending protocol thật (bước 6):** `MorphoBlueAdapter` và `AaveV4Adapter` đã viết theo interface chính thức, có unit test và fork test trên Ethereum mainnet; chưa deploy vì Morpho Blue và Aave V4 chỉ có trên Arc Mainnet (Aave V4 trên Arc: xác nhận 2026-12-10, `docs/SOURCES.md` mục "Aave V4 on Arc Mainnet"; fork test `contracts/test/fork/AaveV4ArcMainnetFork.t.sol`). Aave V4 cần executor được duyệt làm position manager.
6. **AI assistant (bước 7):** đã nối DeepSeek (`app/api/assistant/route.ts`, OpenAI-compatible, stream). Server tự đọc snapshot on-chain (không gửi địa chỉ ví cho DeepSeek), rate limit 20 req/10 phút/IP. Cần `DEEPSEEK_API_KEY` trong `apps/web/.env.local` (local) hoặc Environment Variables của Vercel; `DEEPSEEK_MODEL` mặc định `deepseek-chat`. Chưa có key thì màn Assistant báo "Not configured", không hiện câu trả lời giả.
7. **Audit + mainnet (bước 8):** bắt buộc audit độc lập, admin multisig, rồi mới deploy Mainnet. Không dùng bất kỳ khoá testnet nào cho Mainnet.

**B. Tính năng Arc/Circle chưa làm (chủ dự án đã được báo, chưa chọn mục nào)**
1. Arc App Kit "Borrow" đã được docs liệt kê để vay USDC thế chấp cirBTC; đánh giá làm market thật thay mock. Chưa tích hợp: cần xác minh SDK, loan model, health source, fee path và liệu executor có thể repay an toàn.
2. Đọc số dư cirBTC thật của ví (địa chỉ đã xác minh).
3. Permit2: approve chính xác bằng chữ ký, giảm một giao dịch khi nạp.
4. ~~CCTP V2 (domain 26): nạp USDC từ chain khác vào reserve.~~ xong (`/topup`, lịch sử #14).
5. Gateway (số dư USDC/EURC hợp nhất), Circle Wallets (passkey).
6. StableFX USDC↔EURC: hiện cố ý không đưa vào luồng trả nợ. Cần Circle cấp API key.

**C. Góp ý thiết kế còn tồn (chưa được yêu cầu làm)**
0. ~~Cập nhật README.md và `docs/IMPLEMENTATION_STATUS.md`~~ xong (2026-12-05).
1. Viết lại subhead của hero cho cụ thể hơn.
2. Trình bày trạng thái hệ sinh thái theo kiểu roadmap; đổi nhãn sang "Planned integrations".
3. Giảm chuyển động hoặc hiệu ứng ở các section phía dưới; PolicyLab có thể rút còn 2 slider.
4. Cập nhật README.md và `docs/IMPLEMENTATION_STATUS.md` (xem bẫy #8).
