# Hedgora: tài liệu bàn giao

Tài liệu này dành cho người hoặc AI agent làm tiếp dự án. Đọc hết trước khi sửa code.

Trạng thái lúc bàn giao (2026-12-04):
- Repo: https://github.com/longbds0108/hedgoraDefi, nhánh `main` (xem `git log` để biết commit mới nhất).
- Dev server: `npm run dev` trong `apps/web`, chạy ở http://localhost:3000.
- Đặc tả gốc: [ArcShield_Master_Blueprint.md](ArcShield_Master_Blueprint.md), viết dưới tên cũ ArcShield; tên sản phẩm hiện tại là **Hedgora**.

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

Phần chưa có:
- Smart contract (chưa viết, chưa deploy).
- Keeper và indexer.
- Backend cho AI assistant.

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
| `app/page.tsx` | Landing. Hero gồm `HeroArt` (WebGL core + annotation) và `HeroStrip` (5 hệ sinh thái), CTA chính "Launch app". Sau đó là 9 mục: 01 Risk, 02 How it works (`ProtectionFlow` + Arc facts), 03 Policy, 04 Reserve, 05 The app (`AppTour`), 06 Evidence, 07 Security (`SecurityActors`), 08 Status (`BuildStatus`), 09 Access (đã bỏ khối Risk disclosure theo yêu cầu; dòng "not audited" vẫn ở footer và FAQ) |
| `components/landing-app.tsx` | `AppTour` (6 ô xem trước màn hình app, không có số liệu mẫu: khung trống, chú giải mức rủi ro, loại sự kiện; simulator dùng kịch bản giả định của chính simulator; ô mạng đọc block thật; nhãn Needs deployment / Works now / Live), `SecurityActors` (4 vai trò: được làm / không được làm), `BuildStatus` (Built / Next / Planned) |
| `app/docs/page.tsx` | Docs có 10 mục; sơ đồ 13 node `ArchitectureDiagram` nằm ở mục 09. FAQ nằm ở đây |
| `app/(app)/*` | dashboard, markets, positions, protection, reserve, simulator, assistant, activity, settings |
| `components/landing-parts.tsx` | `SiteNav`, `BrandMark`, `NetworkStatus`, `HeroArt` + `ANNOTATIONS`, `HeroStrip`, `SiteFooter` |
| `components/landing-sections.tsx` | `RiskStudy`, `PolicyLab`, `ReserveFlow` (SVG) |
| `components/protection-flow.tsx` | Luồng 3 bước Monitor → Trigger → Repay, có icon và tự chuyển bước active |
| `components/luminous-core.tsx`, `lib/core-scene.ts` | Artwork WebGL (three.js) có fallback SVG. Không tự chạy khi người dùng bật reduced-motion, màn hình nhỏ hoặc máy yếu |
| `components/app-shell.tsx` | Sidebar, topbar, `PageHeader` |
| `lib/abi.ts` | ABI sinh từ đúng bản build đã deploy và verify (solc 0.8.28). Không sửa tay; build lại contract thì sinh lại |
| `lib/hedgora.ts` | Lớp đọc: `readPortfolio(net, owner)` đọc reserve, vị thế, policy, `quote` tại **một block** (multicall batch qua Multicall3); `readActivity` gộp log từ API explorer (Blockscout, đủ lịch sử, bị rate limit 429, index trễ vài giây) với log 5.000 block gần nhất từ RPC (RPC public từ chối range lớn hơn); `explainError` giải mã revert thành câu dễ hiểu |
| `lib/portfolio.tsx` | `PortfolioProvider` (bọc các trang app trong `app/(app)/layout.tsx`): dữ liệu live, poll 20 s, `send(title, steps)` chạy từng bước simulate → ký ví → chờ receipt, dừng ở bước lỗi, rồi đọc lại |
| `components/hedgora-ui.tsx` | `TxPanel` (tiến trình giao dịch + link explorer), `AmountField`, `NumField`, `LiveData` (loading/lỗi/stale/paused), `BlockStamp`, `fmtTok` (cắt bớt, không làm tròn lên), `parseAmount`, `priceAtHf`, `hfAfter` |
| `components/get-started.tsx` | Thẻ "Get started" trên Dashboard: 7 bước, tự đánh dấu từ dữ liệu on-chain, có deep link `/positions?manage=<market>&op=<mint|collateral|borrow|…>`; ẩn theo từng ví (localStorage) |
| `components/price-lab.tsx` | "Testnet price lab" trên Positions (`#price-lab`): chủ feed mock đổi giá (−30…+10%, giá tuỳ ý, làm mới giá cũ) và xem HF/trigger trước khi ký; ví khác chỉ xem |
| `components/activity-table.tsx` | Bảng sự kiện (trang Activity) và danh sách gọn (Dashboard) |
| `components/source-gate.tsx` | `SourceGate` quyết định hiển thị gì theo nguồn dữ liệu (disconnected / wrong-network / live). Còn có `LiveWalletCard`, `NotDeployed`, `DeploymentCard` |
| `components/ui.tsx` | Các component UI cơ bản, `TokenIcon` (ảnh trong `public/tokens`) |
| `components/charts.tsx` | Chart SVG tự viết (`RiskCurve` có prop `sign` để hiển thị $ hoặc €), `AllocationBar` có prop `unit` |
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

## 7. Design system "Luminous"

- **Màu và chữ:**
  - Nền đen `#000`, màu nhấn ice-blue `#B4DFFF` (`--accent`).
  - Font Geist (`--font-ui`) và Geist Mono (`--font-data`), nạp qua `next/font`.
  - Token màu nằm trong `:root, [data-theme='dark']` ở đầu `globals.css`.
  - Landing và docs luôn ở dark theme (wrapper `.landing-root[data-theme=dark]`).
- **Hình khối:** góc vuông (radius 2–6px), lưới kỹ thuật (`.technical-canvas`), nút `.luminous-button`, tiêu đề `.editorial-heading`.
- **Nhãn:**
  - Mặc định dùng nhãn sans, viết hoa đầu câu, bằng `.label`.
  - Hạn chế nhãn dạng `[ BRACKET ]` và chữ mono. Mono chỉ còn ở:
    - số thứ tự mục ("01 / The risk");
    - annotation quanh core trên hero (`POLICY_LAYER`…);
    - hai nhãn trong SVG reserve (`STABLE_RESERVE`, `REPAY_EXECUTOR`);
    - con số và địa chỉ.
- **Running light:** chỉ dùng ở trạng thái active (xem mục 2.6).
- **Trang chủ phải gọn:** chủ dự án từng phàn nàn "nhiều chữ, rối". Mỗi mục chỉ có một tiêu đề, một hình minh họa và ít chữ. Thêm điểm nhấn bằng icon token hoặc hình minh họa, không thêm đoạn văn.
- **Hệ sinh thái** (Arc, Aave V4, Chainlink, Circle USDC, Morpho) nằm trong `HeroStrip` ngay dưới hero. Chủ dự án muốn nó **gắn vào trang chủ hiện có**, không tách thành một section mới.
- **Chuyển động:** luôn tôn trọng `prefers-reduced-motion`.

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
5. Với landing, chụp **từng section** theo id (`product`, `system`, `policy`, `reserve`, `app`, `evidence`, `security`, `status`, `access`). Ảnh chụp full-page bị vỡ ô khi có WebGL. Chờ khoảng 5 giây để core chuyển sang `data-mode="animated"`.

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
5. **Lending protocol thật (bước 6):** `MorphoBlueAdapter` và `AaveV4Adapter` đã viết theo interface chính thức, có unit test và fork test trên Ethereum mainnet; chưa deploy vì Morpho Blue chỉ có trên Arc Mainnet và Aave V4 chưa có trên Arc. Aave V4 cần executor được duyệt làm position manager.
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
