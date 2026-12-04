# ArcShield — Product Blueprint & AI Coding Master Prompt

> Phiên bản 1.0 | Đặc tả đề xuất | Arc Network | Autonomous Loan Protection

**Tagline:** Your collateral falls. Your debt adjusts. Automatically.

**Định vị:** Lớp bảo vệ khoản vay phi tập trung, sử dụng USDC dự phòng để tự động giảm dư nợ theo chính sách do người dùng đặt ra.

**Trạng thái tài liệu:** Đây là bản thiết kế, không phải báo cáo tính năng đã triển khai, audit hay xác nhận tích hợp. Tham chiếu Arc được đối chiếu với tài liệu chính thức ngày 2026-12-04; thông số mạng và contract có thể đổi, cần xác minh lại trước mỗi deployment. Arc docs hiện liệt kê Borrow App Kit cho khoản vay USDC thế chấp cirBTC trên Arc, nhưng điều đó không tự xác nhận adapter Hedgora, quyền repay on behalf hay khả năng tự động thực thi policy. Không mặc định BUIDL/USYC được phép làm collateral. Các số liệu minh họa được gắn nhãn.

## Mục lục

1. [Tầm nhìn và phạm vi](#1-tầm-nhìn-và-phạm-vi)
2. [Kiến trúc hệ thống](#2-kiến-trúc-hệ-thống)
3. [Luồng hoạt động chi tiết](#3-luồng-hoạt-động-chi-tiết)
4. [Risk Engine và công thức](#4-risk-engine-và-công-thức)
5. [Smart contract và dữ liệu](#5-smart-contract-và-dữ-liệu)
6. [Bảo mật và xử lý lỗi](#6-bảo-mật-và-xử-lý-lỗi)
7. [UX/UI từng trang](#7-uxui-từng-trang)
8. [Design system và CSS](#8-design-system-và-css)
9. [Master Prompt cho AI Coding Agent](#9-master-prompt-cho-ai-coding-agent)
10. [Kiểm thử, demo và roadmap](#10-kiểm-thử-demo-và-roadmap)

## 1. Tầm nhìn và phạm vi

### 1.1 Bài toán

Borrower có tài sản thế chấp biến động và khoản nợ USDC. Khi collateral giảm giá, Health Factor (HF) có thể giảm đến ngưỡng thanh lý. Người dùng thường phải theo dõi thị trường và trả nợ thủ công. ArcShield theo dõi vị thế, tính khoản trả nợ phù hợp và thực thi trong giới hạn đã cấp quyền. Không đảm bảo tránh được mọi thanh lý: giá có thể biến động quá nhanh, oracle/keeper có thể lỗi, reserve có thể không đủ hoặc giao dịch có thể thất bại.

### 1.2 Đối tượng

- Borrower DeFi: bảo vệ vị thế hiện hữu.
- Treasury manager: quản lý ngân sách và nhiều vị thế (giai đoạn sau).
- AI agent: phân tích và đề xuất policy, không được tự ý kiểm soát tiền.
- Lending protocol: tích hợp adapter/SDK (giai đoạn sau).

### 1.3 Phạm vi theo giai đoạn

| Tính năng | MVP testnet | Tích hợp thật / mở rộng |
|---|---|---|
| Wallet, network, reserve USDC | Có, sau khi xác minh token | Mainnet sau audit |
| Lending adapter | Mock rõ nhãn | Aave V4 sau khi xác minh ABI, position model và market |
| Arc Borrow Kit | Docs liệt kê luồng vay USDC thế chấp cirBTC | Chưa tích hợp Hedgora; xác minh SDK, loan model, health data và repay authorization trước khi làm adapter |
| Risk Engine, policy, auto-repay | Có | Kiểm thử fork và triển khai giới hạn |
| Automation | Keeper testnet | CRE nếu hỗ trợ ghi trên Arc, hoặc keeper riêng |
| Proof of Protection | Event và receipt thật | Indexer, historical analytics |
| Morpho, RWA, cross-chain | Không bắt buộc | Chỉ tích hợp market đủ điều kiện |
| AI Assistant | Có thể để unavailable | Read-only tools, policy drafts |

Không xây lending protocol mới, không phát hành token, không dùng reserve để đầu tư sinh lời trong MVP. Tập trung luồng end-to-end: nạp USDC → tạo policy → giá thay đổi → keeper gọi contract → trả nợ → xác minh receipt.

## 2. Kiến trúc hệ thống

```mermaid
flowchart TD
  U[User Wallet] --> UI[ArcShield Frontend]
  UI --> PM[Protection Manager]
  UI --> V[Reserve Vault]
  UI --> RPC[Arc RPC / Indexer]
  O[Protocol Oracle / Verified Feed] --> K[Off-chain Keeper or CRE]
  RPC --> K
  K --> E[On-chain Repay Executor]
  E --> PM
  E --> R[Risk Engine and Oracle Validation]
  E --> V
  E --> A[Allowlisted Lending Adapter]
  A --> L[Lending Protocol or Mock Market]
  E --> EV[Protection Events]
  EV --> RPC
  RPC --> UI
  AI[Read-only AI Assistant] --> RPC
  AI --> UI
```

### 2.1 Phân lớp

- Frontend: Next.js/TypeScript (giữ framework hiện tại nếu đã có), Tailwind, shadcn/ui, wagmi/viem, TanStack Query, charts.
- Contracts: Solidity, OpenZeppelin, Foundry. Policy và giới hạn là nguồn sự thật on-chain.
- Automation: đọc position và phát hiện candidate; gửi giao dịch; không có quyền tùy ý rút reserve. Smart contract phải tự kiểm tra lại toàn bộ điều kiện.
- Indexer: đọc logs theo chain/block/tx/log index, chống trùng; Arc có deterministic finality nên pipeline mới không cần xử lý reorg. UI dùng dữ liệu RPC để đối chiếu khi cần.
- AI: chỉ nhận dữ liệu công khai và dữ liệu người dùng đồng ý cung cấp; trả structured draft; không giữ private key, không ký giao dịch.

### 2.2 Trust boundaries

Wallet ký hành động của chủ sở hữu. Keeper chỉ kích hoạt logic có ràng buộc, không quyết định người nhận hoặc số tiền tùy ý. Adapter là thành phần có rủi ro cao, phải allowlist, cố định phạm vi quyền và xác minh repayment thật. Admin không được rút tiền người dùng. Nếu upgradeable thì công khai quyền nâng cấp, timelock/multisig và giới hạn rủi ro; ưu tiên đơn giản trong MVP.

### 2.3 Quy tắc triển khai riêng của Arc (đối chiếu docs.arc.io, 2026-12-04)

- **Mạng:** Testnet chain ID `5042002`, RPC `https://rpc.testnet.arc.io`, explorer `https://explorer.testnet.arc.io`; Mainnet chain ID `5042`, RPC `https://rpc.mainnet.arc.io`, explorer `https://explorer.arc.io`. Deployment phải gắn rõ network; không dùng nhầm địa chỉ giữa hai mạng.
- **USDC hai giao diện, một số dư:** native gas/value dùng 18 decimals; ERC-20 USDC tại `0x3600000000000000000000000000000000000000` dùng 6 decimals. `balanceOf` ERC-20 có thể bằng 0 khi native balance còn fractional USDC dưới 1e-6. Không cộng hai giao diện thành hai khoản tiền. `msg.value`/native gas dùng 18 decimals; reserve và repayment ERC-20 dùng decimals của token interface.
- **Phí:** USDC là native gas token, không phải ETH. Hiển thị phí bằng USDC và áp dụng fee market hiện hành (docs nêu mempool `maxFeePerGas` floor 20 Gwei tại thời điểm tham chiếu); không giả định một mức phí cố định. Ước lượng lại khi submit và hiển thị unavailable nếu RPC không trả dữ liệu phí.
- **Finality và lifecycle:** Arc mô tả finality dưới một giây, trạng thái giao dịch pending hoặc final. Không chờ N confirmations. Chỉ cập nhật sau receipt thành công; timeout vẫn chưa rõ cho tới khi tra receipt.
- **Event/indexer:** native USDC system emitter `0xffffFFFfFFffffffffffffffFfFFFfffFFFfFFfE` phát Transfer 18 decimals; ERC-20 emitter USDC phát Transfer 6 decimals. Một ERC-20 transfer có thể tạo log từ cả hai emitter cho cùng movement: lọc emitter hoặc deduplicate, không đếm hai lần. EURC index riêng từ token contract (6 decimals). Sắp thứ tự bằng `(blockNumber, logIndex)`, không theo timestamp vì nhiều block có thể cùng timestamp. Deterministic finality loại bỏ confirmation buffer và reorg rollback cho pipeline mới; backfill testnet cũ có thể cần xử lý event trước Zero5.
- **Contract development:** ưu tiên Arc Foundry (`arc-forge`, `arc-cast`, `arc-anvil --network arc`) để mô phỏng khác biệt runtime. Ethereum `anvil` thường không tái hiện các khác biệt của Arc. Arc tương thích EVM phần lớn, nhưng không mặc định mọi hành vi giống Ethereum.
- **Native value:** chuyển native value đến `address(0)` revert; không dùng zero address làm recipient/burn path.
- **Borrow:** Arc docs liệt kê Borrow Kit để tạo/quản lý khoản vay USDC thế chấp cirBTC và có hướng dẫn health, repay, monitor. Đây là ứng viên market/adapter thật; phải xác minh SDK và khả năng repay an toàn từ executor trước khi thay mock. App Kit capability không đồng nghĩa Hedgora đã tích hợp hoặc được cấp quyền repay.

## 3. Luồng hoạt động chi tiết

### 3.1 Onboarding và kết nối ví

1. User vào `/`, đọc risk disclosure và chọn Launch App.
2. `/dashboard` hiển thị trạng thái chưa kết nối, không hiển thị số dư giả.
3. Connect wallet → kiểm tra chain → yêu cầu switch nếu sai mạng.
4. Kiểm tra deployment registry, bytecode, token metadata, adapter compatibility.
5. Đọc balance, gas balance, reserve, positions, policies tại block xác định.
6. Nếu không có position: dẫn đến market/protocol thật hoặc demo mock được gắn nhãn. Nếu RPC lỗi: retry, không thay bằng dữ liệu giả.

### 3.2 Tìm và chọn khoản vay

1. User vào `/positions`, hệ thống truy vấn từng adapter tương thích.
2. Hiển thị collateral, debt, oracle price, HF/LTV, protocol, position ID, updated block.
3. User chọn position; kiểm tra ownership/authorization và khả năng repay on behalf.
4. Nếu protocol không hỗ trợ kiểu position hoặc asset debt, hiển thị Unsupported, không tạo policy.
5. Nếu dùng Aave V4, xác minh mô hình Hub/Spoke, position identifier, debt shares, oracle và cách repay thực tế; không dùng ABI V3 để giả lập V4.

### 3.3 Nạp USDC dự phòng

1. `/reserve` → Deposit → nhập amount; kiểm tra min/max, balance, token decimals và chain.
2. Preview token, contract, amount, phí gas, allowance cần cấp.
3. Nếu ERC-20 allowance thiếu: yêu cầu approve đúng số lượng cần thiết, chờ receipt thành công.
4. Simulate deposit → ký transaction → broadcast → pending → confirmed/failed.
5. Contract ghi nhận tiền thực nhận vào ledger riêng owner; emit `ReserveDeposited`.
6. UI đọc lại balance và allowance từ chain. Hiển thị riêng native USDC dùng trả gas (18 dp) và ERC-20 interface balance/allowance (6 dp), đồng thời giải thích đây là hai giao diện của cùng số dư; không cộng chúng. Reserve ledger và repayment theo ERC-20 ghi amount ở 6 dp. Không dùng `balanceOf` làm nguồn duy nhất để kết luận người dùng không còn native USDC.

### 3.4 Tạo Protection Policy

Wizard 5 bước:

| Bước | Input | Kiểm tra | Output |
|---|---|---|---|
| 1. Position | Protocol + position ID | Owner, adapter, debt asset | Position snapshot |
| 2. Trigger | HF trigger và target | Target > trigger; ngưỡng phù hợp protocol | Risk preview |
| 3. Limits | max per execution/day, cooldown, expiry | Dương, không vượt budget, đơn vị chuẩn | Spending policy |
| 4. Reserve | Allocation USDC | Free balance đủ; không double allocate | Allocation preview |
| 5. Review | Human-readable summary | Re-read dữ liệu, simulate, wallet confirm | Policy ID + receipt |

Policy chứa owner, adapter, position ID, debt token, triggerHF, targetHF, maxPerExecution, dailyLimit, cooldown, expiry, allocation, version, status. MVP chỉ cho phép USDC debt. Một position chỉ có một active policy hoặc phải có quy tắc phối hợp rõ ràng; chọn một active policy để giảm rủi ro.

### 3.5 Giám sát và trigger tự động

1. Keeper định kỳ đọc active policies và protocol state; có thể kết hợp oracle events nếu hỗ trợ.
2. Tìm policy có HF <= trigger; bỏ qua expired/paused, cooldown, dữ liệu stale hoặc reserve thấp.
3. Tính estimate theo snapshot. Candidate chỉ là gợi ý, không phải quyết định cuối cùng.
4. Simulate `executeProtection(policyId, expectedVersion, deadline)` bằng Arc-aware tooling/RPC; nếu revert thì log lý do, không retry vô hạn. Thiết lập fee bằng native USDC theo fee market hiện hành.
5. Submit bằng keeper account có native USDC cho gas; không ký thay user. Theo dõi receipt, xử lý pending/timeout và backoff khi lỗi; không đợi confirmations tùy ý.
6. Contract đọc lại state mới nhất, xác minh adapter, owner, policy version, deadline, oracle freshness và điều kiện trigger.
7. Contract tính số tiền trả nợ từ debt hiện tại, target và giới hạn còn lại. Nếu bằng 0 thì revert/skip theo quy ước có tài liệu.
8. Dùng reserve owner đúng policy, gọi adapter trong cùng transaction. Adapter chỉ được trả nợ vị thế được chỉ định, không được gửi tiền ra arbitrary address.
9. Đối chiếu debt reduction và token spent theo khả năng protocol, kiểm tra HF không giảm ngoài sai số có định nghĩa; nếu validation thất bại, revert toàn bộ.
10. Cập nhật daily spending, allocation, cooldown, execution nonce; emit event với dữ liệu trước/sau. UI chỉ xác nhận sau receipt thành công.

```mermaid
sequenceDiagram
  participant K as Keeper
  participant E as Executor
  participant P as Policy Manager
  participant R as Risk Engine
  participant V as Reserve Vault
  participant A as Lending Adapter
  K->>E: executeProtection(id, version, deadline)
  E->>P: Validate policy and limits
  E->>R: Read fresh position and calculate repayment
  E->>V: Authorize bounded USDC spend
  E->>A: Repay exact position
  A-->>E: Actual repayment / post-state
  E->>R: Validate outcome
  E->>P: Update spending and cooldown
  E-->>K: Receipt and ProtectionExecuted event
```

Nếu repayment thất bại, toàn bộ thay đổi on-chain phải rollback. Failed transaction có thể vẫn mất gas; log off-chain và receipt thất bại, không emit success giả.

### 3.6 Pause, resume, revoke và withdraw

- Pause: owner tạm dừng policy, không tự giải phóng allocation trừ khi quy định rõ. Keeper không được thực thi sau khi pause được xác nhận.
- Resume: kiểm tra policy expiry, allocation, adapter và position. Owner ký.
- Edit: tăng version để các request cũ bị từ chối; xác minh lại mọi giới hạn.
- Revoke: owner vô hiệu policy, giải phóng reserve theo ledger, request cũ không còn hiệu lực.
- Withdraw: chỉ rút free balance; nếu muốn rút allocation cần giảm/revoke trước. Hiển thị ảnh hưởng đến protection.
- Emergency pause: dừng auto-execution khi sự cố; thiết kế đường rút tiền an toàn cho owner nếu có thể. Giao dịch đã được xác nhận không thể đảo ngược; race giữa revoke và execution phụ thuộc thứ tự on-chain.

### 3.7 Proof of Protection

Activity hiển thị policy ID, protocol, position, timestamp/block, tx hash thật, debt trước/sau, HF trước/sau, amount spent, oracle reference nếu có, status. Phân biệt transaction confirmed, failed receipt, keeper skipped và simulation. Có explorer link từ chain configuration đã xác minh.

Trên Arc, thứ tự chuẩn của event là `blockNumber` rồi `logIndex`; timestamp chỉ dùng trình bày. Không chờ confirmations sau khi receipt final. Với USDC, index một emitter nhất quán (khuyến nghị ERC-20 emitter cho reserve ERC-20) hoặc deduplicate giữa native system emitter và ERC-20 emitter. Không biến hai log 18 dp và 6 dp thành hai giao dịch.

### 3.8 AI Assistant

User hỏi “Nếu BTC giảm 20% tôi cần reserve bao nhiêu?” → tool đọc snapshot → Risk Engine tính deterministic → LLM giải thích → xuất policy draft → user review và ký. AI không được tự đặt recipient, tăng spending limit, gọi arbitrary calldata hoặc tự ký. Nếu backend chưa có, hiển thị unavailable; không giả lập câu trả lời như AI thật.

## 4. Risk Engine và công thức

Mô hình minh họa một collateral, một debt, giá trị quy USD, USDC giả định 1 USD:

- Collateral value = quantity × price.
- LTV = debt value / collateral value.
- HF = collateral value × liquidation threshold / debt value.
- Desired repay = max(0, debt − adjusted collateral value / targetHF).
- Actual repay = min(desired repay, outstanding debt, available allocation, maxPerExecution, remainingDailyLimit).
- Post HF = adjusted collateral value / remaining debt value.

Nếu debt bằng 0: hiển thị No debt, không chia cho 0. Với nhiều tài sản, dùng tổng collateral đã điều chỉnh theo liquidation threshold và tổng debt quy giá trị; với Aave V4 phải tuân thủ chính xác risk model và rounding của protocol, không dùng công thức đơn giản để thay thế dữ liệu thực. Nếu USDC depeg, chuyển đổi theo oracle hợp lệ; dùng fixed-point integer/BigInt cho logic tài chính, không dùng JS floating-point để quyết định amount on-chain.

### Ví dụ minh họa

| Metric | Ban đầu | Sau khi giá giảm | Sau auto-repay |
|---|---:|---:|---:|
| cirBTC quantity | 0.1 | 0.1 | 0.1 |
| BTC price | $80,000 | $60,000 | $60,000 |
| Collateral value | $8,000 | $6,000 | $6,000 |
| Debt | 4,000 | 4,000 | 3,000 USDC |
| HF (LT giả định 80%) | 1.60 | 1.20 | 1.60 |
| Reserve | 1,500 | 1,500 | 500 USDC |

Policy: trigger 1.30, target 1.60, per-execution limit 1,000; giả định daily budget còn đủ. Nếu chỉ còn 500 USDC, post HF ≈ 1.37; trạng thái Partial protection, không hứa đạt target. Nếu HF <= liquidation threshold của protocol, có thể bị thanh lý trước khi repay được xác nhận.

## 5. Smart contract và dữ liệu

### 5.1 Module đề xuất

| Module | Trách nhiệm |
|---|---|
| ProtectionManager | CRUD policy, owner checks, status/version, limits |
| ReserveVault | Deposit/withdraw, free/allocated ledger, bounded spend |
| RiskEngine | Đọc state, tính repayment theo adapter |
| RepayExecutor | Atomic execution, checks-effects-interactions, nonReentrant |
| OracleRouter | Xác minh nguồn giá, timestamp, giá hợp lệ; đồng bộ risk model protocol |
| ILendingAdapter | Interface chuẩn hóa position, preview, repay |
| MockLendingAdapter | Demo testnet có nhãn, không giả protocol thật |
| AaveV4Adapter | Tích hợp sau khi xác minh deployment/ABI |
| MorphoAdapter | Tương lai, risk model riêng |
| AutomationReceiver | Nếu cần xác minh forwarder/report của CRE |

Có thể gộp module nhỏ để giảm complexity; đây là interface thiết kế, chưa phải ABI đã deploy.

### 5.2 API/interface dự kiến

```solidity
// Illustrative signatures only. Final ABI must follow actual implementation.
function deposit(uint256 amount) external;
function withdraw(uint256 amount) external;
function createPolicy(PolicyInput calldata input) external returns (uint256);
function updatePolicy(uint256 id, PolicyInput calldata input) external;
function pausePolicy(uint256 id) external;
function resumePolicy(uint256 id) external;
function revokePolicy(uint256 id) external;
function executeProtection(uint256 id, uint256 expectedVersion, uint256 deadline) external;
function previewProtection(uint256 id) external view returns (ProtectionPreview memory);
```

Event dự kiến: ReserveDeposited, ReserveWithdrawn, PolicyCreated, PolicyUpdated, PolicyPaused, PolicyRevoked, ProtectionExecuted. Event phải phản ánh amount thực tế, không chỉ amount requested. Không cố định ABI hoặc address từ tài liệu này.

### 5.3 Dữ liệu và invariant

- Reserve ledger: free + allocated = balance được ghi nhận của owner (trừ spend thành công); tổng liabilities không vượt token balance thực.
- Không double allocate, không cross-user spending, không vượt limit/day; định nghĩa daily window UTC rõ ràng (MVP: calendar day UTC, có thể phát sinh hai limit sát ranh ngày, phải công bố).
- Policy version tăng khi edit/revoke; execution nonce chỉ tăng khi thành công.
- Indexer keys: chainId + blockNumber + transactionHash + logIndex; lưu receipt/finality status. Arc deterministic finality không cần confirmation-depth hoặc reorg rollback cho dữ liệu mới. Với USDC chọn emitter nhất quán hoặc deduplicate native/ERC-20 logs.
- UI query keys: chainId, owner, adapter, positionId, policyId; invalidate sau receipt.
- Off-chain endpoints đề xuất: GET /positions, /policies, /activity, /health; POST /simulate, /assistant/draft. Không dùng API làm nguồn cấp quyền.

### 5.4 Cấu trúc repository đề xuất

```text
arcshield/
  apps/web/
    app/                    # routes and layouts
    components/             # reusable UI
    features/               # positions, reserve, protection, activity
    lib/                    # chain config, ABI, queries, formatting
    styles/                 # tokens, global CSS, motion
  contracts/
    src/                    # contracts and adapters
    test/                   # unit, fuzz, invariant, fork
    script/                 # deployment
  services/keeper/          # candidate scanner, executor, retry
  services/indexer/         # events, receipt status, block/log ordering
  packages/shared/          # schemas, math, types
  docs/                     # architecture, security, deployment
  .env.example
  README.md
```

Giữ framework và cấu trúc repo hiện có nếu hợp lý. Secrets chỉ nằm server-side; không commit private key, RPC secrets hoặc dùng NEXT_PUBLIC cho secrets.

## 6. Bảo mật và xử lý lỗi

| Rủi ro | Biện pháp | UI/keeper behavior |
|---|---|---|
| Oracle stale/invalid | Max age, positive price, correct decimals, protocol-consistent feed | Skip, cảnh báo |
| Keeper bị compromise | Không arbitrary spend; contract tính lại, adapter allowlist | Pause nếu sự cố |
| Replay/race | Version, deadline, recheck, cooldown, nonce/idempotency | Refresh, không retry mù |
| Reserve thiếu | Clamp hoặc skip, không dùng tiền owner khác | Partial/insufficient |
| Adapter malicious | Review, allowlist, bounded approvals, verify position, postconditions | Disable affected adapter |
| Reentrancy | nonReentrant, CEI, safe token transfer | Revert atomic |
| Admin misuse | Least privilege, no sweep user funds, transparent admin | Hiển thị quyền thật |
| Decimal mismatch | Read verified decimals; integer math; tests 6/18 decimals | Reject invalid config |
| Liquidation race | Re-read latest state, no guarantee | Critical warning |
| RPC/indexer outage | Retry/backoff, fallback read provider đã cấu hình | Stale/unavailable |
| Wallet reject/wrong chain | Validate chain, clear error | Không báo success |
| Approval overreach | Exact allowance, reset/revoke flow | Show approval separate |
| MEV/gas congestion | Bounded execution, deadline, monitoring | Pending/failed, không đảm bảo latency |

Transaction lifecycle: idle → validating → simulating → awaiting signature → submitted → pending → confirmed/failed. Nếu timeout, giữ tx hash và kiểm tra lại, không coi timeout là revert. Receipt thành công mới cập nhật số liệu; xác nhận lại event và chain.

## 7. UX/UI từng trang

### 7.1 Sitemap

| Route | Mục tiêu | Primary CTA |
|---|---|---|
| `/` | Giải thích sản phẩm | Launch App |
| `/dashboard` | Tổng quan rủi ro | Create Protection |
| `/markets` | Market tương thích | View Market |
| `/positions` | Quản lý vị thế | Enable Protection |
| `/protection` | Tạo và quản lý policy | Create Policy |
| `/reserve` | Quản lý USDC | Deposit |
| `/simulator` | Stress test | Simulate |
| `/assistant` | Phân tích và draft policy | Analyze Position |
| `/activity` | Bằng chứng thực thi | View Transaction |
| `/settings` | Wallet, security, preferences | Manage Permissions |

### 7.2 Landing Page `/`

- Sticky navbar: logo, Product, How It Works, Architecture, Security, FAQ, Docs, Launch App. Mobile menu accessible. Chỉ gắn link thật.
- Hero 2 cột: eyebrow AUTONOMOUS ONCHAIN RISK MANAGEMENT; headline “Protect your positions. Before liquidation strikes.”; supporting copy giải thích USDC reserve và user-defined policy; CTA Launch App + How It Works. Không tuyên bố guarantee.
- Hero visual: chart HF giảm 1.60 → 1.20, event auto-repay 1,000 USDC, HF phục hồi 1.60; nhãn Illustrative Simulation. Vẽ SVG/chart tùy chỉnh, không dùng ảnh coin nổi chung chung.
- Ecosystem strip: Arc, Circle USDC, Aave, Chainlink, Morpho với status live/testnet/planned/unknown đã kiểm chứng, không ngụ ý partnership.
- Problem: collateral volatility, liquidation exposure, manual response. Editorial layout và threshold charts.
- How it works: Connect → Configure → Fund → Protect, preview từng bước.
- Interactive simulator: price, collateral, debt, LT, trigger, target, reserve, limit; hiển thị actual repay và post HF.
- Bento features: Auto Repay, Health Monitoring, Smart Reserve, Policy Builder, Risk Simulator, Proof of Protection; mini UI có mục đích.
- Security: user limits, adapter allowlist, freshness, revoke, AI isolation. Chỉ claim tính năng đã thực hiện.
- Architecture: SVG data flow phân biệt on/off-chain; animation minh họa.
- FAQ: liquidation guarantee (không), control, insufficient reserve, disable, supported markets, outage.
- Final CTA + footer: Docs, terms/privacy/risk disclosure, GitHub/social nếu đã có URL. Không tạo link chết.

### 7.3 App shell

Sidebar 248px, collapsed 72px, topbar 64–72px. Groups Overview (Dashboard, Markets, Positions), Protection (Protection, Reserve, Simulator), Intelligence (Assistant, Activity), System (Settings). Topbar breadcrumb, network, notifications nếu có, theme, wallet. Wallet menu: address, gas balance, copy, explorer, switch, disconnect. Mobile: drawer hoặc navigation gọn, không ép bảng desktop vào màn hình nhỏ.

### 7.4 Dashboard `/dashboard`

- Page header: Portfolio Overview, updated block/time, Create Protection, Deposit USDC.
- 4 metrics: collateral, outstanding debt, reserve, risk; không gộp HF tùy tiện giữa nhiều vị thế. Dùng worst HF hoặc risk distribution và ghi rõ.
- Main grid 2:1: chart historical HF/value nếu có dữ liệu; panel protection status, active policies, automation availability, last verified execution.
- Positions table: asset pair, protocol, collateral, debt, HF, policy status, action.
- Alerts và recent events; reserve allocation chart. Không tạo lịch sử giá giả cho live dashboard.
- Empty: connect wallet; no position: hướng dẫn market; RPC unavailable: retry; stale: timestamp.

### 7.5 Markets `/markets`

Filters protocol, asset, network, compatibility, search; table/card toggle. Rows: protocol, collateral, borrow asset, APY/liquidity nếu xác minh, LT, status. Detail drawer: risk parameters, adapter/address, oracle, explorer, available action. Planned market không cho phép gửi transaction; không mặc định RWA là collateral.

### 7.6 Positions `/positions`

Summary total/protected/attention/debt. Table: pair, protocol, collateral value, debt, HF, LTV, protection, menu. Mobile cards. Detail `/positions/[id]` hoặc drawer: collateral breakdown, debt, price, threshold, estimated liquidation price nếu tính được, policy, reserve allocation, event history, simulator. Actions: enable/edit/pause protection, repay nếu thực sự hỗ trợ, protocol/explorer links. Unsupported position ghi lý do.

### 7.7 Protection `/protection`

Trang quan trọng nhất: header + active/paused policies, allocated reserve, confirmed executions. Wizard 5 bước ở mục 3.4; desktop có preview panel luôn cập nhật; mobile wizard full-width và summary trước ký. Policy card: ID, position, status, current HF, trigger, target, daily remaining, reserve, cooldown, expiry, last execution. Actions edit/pause/resume/revoke/history theo permission thật. Confirm revoke hiển thị hậu quả. Active indicator chỉ sáng khi policy active; monitoring/keeper offline phải có status riêng, không đánh đồng active với đang được giám sát.

### 7.8 Reserve Vault `/reserve`

Balance panel: total deposited/current reserve, free, allocated, total used for repayments (phân biệt cumulative với current). Deposit/withdraw modal: wallet balance, amount, max, token, allowance, gas, preview. Allocation breakdown theo policy, usage limits, history. Không quảng cáo APY nếu reserve không sinh lời. Warn khi withdrawal làm giảm protection.

### 7.9 Risk Simulator `/simulator`

2 cột: input form và result/chart. Chọn existing position hoặc hypothetical scenario. Presets -5/-10/-20/-30%, custom. Inputs đầy đủ như mục 4, có daily limit và cooldown nếu mô phỏng eligibility. Outputs: current HF, trigger hit, needed/allowed repayment, post HF, remaining debt/reserve, estimated risk. Chart HF versus price trước/sau; scenario comparison table. Debounce input, không gửi giao dịch. Gắn nhãn estimate; edge cases zero debt, invalid inputs, stale data, partial recovery.

### 7.10 AI Assistant `/assistant`

3 panel desktop: history, chat, position context. Suggested prompts: explain HF, simulate 20% decline, estimate reserve, draft policy, explain failed tx. Structured output: facts/snapshot, calculation, uncertainty, proposed policy. Review draft chuyển sang wizard; không auto sign. Mobile context collapsible. No backend: unavailable state.

### 7.11 Activity `/activity`

Filters All, Repayments, Deposits, Withdrawals, Policies, Failed, Monitoring. Table: event, time, position, amount, status, tx hash. Detail drawer: trigger, oracle reference, HF/debt before-after, token spent, limits, receipt, execution timeline. Pagination; loading, retry, no events. Off-chain skip không có tx hash; simulation tách riêng.

### 7.12 Settings `/settings`

Tabs General (theme, language, timezone, formatting), Wallet & Network (chain/RPC/explorer), Security (policy authorization, allowance, revoke), Notifications (chỉ kênh đã hoạt động), Developer (contracts, ABI version, environment, integration status). On-chain permission changes cần wallet signature và receipt. Không hiển thị private keys/secrets.

### 7.13 UX states bắt buộc toàn app

Disconnected, wrong network, loading skeleton, empty, stale, unavailable, unsupported, pending, confirmed, failed, paused, expired, insufficient reserve, partial protection. Keyboard navigation, focus trap, form errors inline, screen-reader status announcements, no color-only risk indicators. Không dùng disabled controls mà không giải thích lý do.

## 8. Design system và CSS

### 8.1 Visual direction

Premium Institutional DeFi × Autonomous Finance. Lấy cảm hứng về nguyên tắc thiết kế từ Aave (lending UX), Morpho (markets), Linear (typography/motion), Stripe (financial infrastructure storytelling), Arc (ecosystem identity). Không sao chép logo, layout hoặc tài sản độc quyền. Không dùng generic purple neon, excessive glassmorphism, ảnh stock, gradient tràn lan. Điểm nhận diện: Health Factor, Protection Policy, Proof of Protection.

- Typography: Space Grotesk headings, Inter UI, JetBrains Mono technical/numeric. Tabular numbers.
- Scale: hero 64–80px desktop / 36–44px mobile; section 36–48px; page 28–32px; card 16–20px; body 14–16px; metadata 12–13px; metrics 32–48px.
- Spacing: 4, 8, 12, 16, 20, 24, 32, 40, 48, 64, 80, 96px. Landing max 1440px, app max 1600px.
- Radius: controls 8–10px, cards 12px, modal/feature 16px. Subtle borders, limited shadows.
- Chart: line/area for HF, dashed trigger line, event markers, tooltips with timestamp and units; accessible table fallback; no 3D charts.
- Breakpoints QA: 1920, 1440, 1280, 1024, 768, 390, 360px. Touch targets ~44px; WCAG 2.2 AA target.

### 8.2 CSS starter (adapt to existing Tailwind configuration)

```css
:root {
  color-scheme: dark;
  --bg: #070b14;
  --surface: #0d1421;
  --elevated: #131e2e;
  --hover: #192638;
  --border: #233044;
  --text: #f1f5f9;
  --secondary: #cbd5e1;
  --muted: #94a3b8;
  --primary: #38bdf8;
  --primary-ink: #070b14;
  --accent: #6366f1;
  --success: #22c55e;
  --warning: #f59e0b;
  --danger: #ef4444;
  --usdc: #2775ca;
  --radius: 12px;
  --sidebar-width: 248px;
  --font-ui: Inter, system-ui, sans-serif;
  --font-display: 'Space Grotesk', var(--font-ui);
  --font-data: 'JetBrains Mono', monospace;
}
[data-theme='light'] {
  color-scheme: light;
  --bg: #f5f7fa; --surface: #fff; --elevated: #f0f4f8;
  --hover: #e6edf5; --border: #dce3ec;
  --text: #0f172a; --secondary: #475569; --muted: #64748b;
  --primary: #0369a1; --primary-ink: #fff;
  --success: #166534; --warning: #92400e; --danger: #b91c1c;
}
*, *::before, *::after { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--text); font: 400 15px/1.6 var(--font-ui); }
h1, h2, h3 { font-family: var(--font-display); line-height: 1.15; letter-spacing: -.025em; }
button, input, select { font: inherit; }
:focus-visible { outline: 2px solid var(--primary); outline-offset: 3px; }
.metric-value, .wallet-address, .tx-hash { font-variant-numeric: tabular-nums; font-family: var(--font-data); }
.app-shell { display: grid; grid-template-columns: var(--sidebar-width) minmax(0, 1fr); min-height: 100dvh; }
.app-sidebar { position: sticky; top: 0; height: 100dvh; overflow-y: auto; border-right: 1px solid var(--border); }
.app-main, .chart-panel { min-width: 0; }
.app-topbar { min-height: 64px; display: flex; align-items: center; gap: 16px; border-bottom: 1px solid var(--border); padding: 12px 24px; }
.page-container { max-width: 1600px; margin-inline: auto; padding: clamp(16px, 3vw, 40px); }
.landing-container { max-width: 1440px; margin-inline: auto; padding-inline: clamp(20px, 5vw, 80px); }
.surface-card, .metric-card, .chart-panel { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); padding: 24px; }
.interactive-card { transition: border-color 180ms, transform 180ms; }
.interactive-card:hover { border-color: var(--primary); transform: translateY(-2px); }
.primary-button, .secondary-button { min-height: 44px; border-radius: 9px; padding: 10px 18px; font-weight: 600; cursor: pointer; transition: filter 160ms, transform 160ms; }
.primary-button { border: 1px solid transparent; color: var(--primary-ink); background: var(--primary); }
.secondary-button { color: var(--text); background: var(--surface); border: 1px solid var(--border); }
.primary-button:hover, .secondary-button:hover { filter: brightness(1.1); }
button:active:not(:disabled) { transform: translateY(1px); }
button:disabled { opacity: .5; cursor: not-allowed; }
.form-field { width: 100%; min-height: 44px; padding: 10px 12px; background: var(--bg); color: var(--text); border: 1px solid var(--border); border-radius: 9px; }
.data-table-wrapper { overflow-x: auto; }
.data-table { border-collapse: collapse; width: 100%; font-variant-numeric: tabular-nums; }
.data-table th, .data-table td { padding: 14px 16px; text-align: left; border-bottom: 1px solid var(--border); }
.data-table th { color: var(--muted); font-size: 13px; font-weight: 500; }
.metric-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; }
.hero-grid { display: grid; grid-template-columns: 1fr 1fr; gap: clamp(24px, 5vw, 80px); align-items: center; }
.hero-title { font-size: clamp(36px, 5vw, 80px); }
.skeleton-loader { min-height: 20px; border-radius: 6px; background: linear-gradient(90deg, var(--surface), var(--elevated), var(--surface)); background-size: 200% 100%; animation: shimmer 1.8s linear infinite; }
@keyframes shimmer { to { background-position: -200% 0; } }
@property --border-angle { syntax: '<angle>'; initial-value: 0deg; inherits: false; }
.running-light-border { position: relative; isolation: isolate; }
.running-light-border::before {
  content: ''; position: absolute; inset: -1px; padding: 1.5px; border-radius: inherit;
  background: conic-gradient(from var(--border-angle), transparent 0% 65%, var(--primary) 83%, #fff 88%, var(--accent) 93%, transparent 100%);
  -webkit-mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
  -webkit-mask-composite: xor; mask-composite: exclude;
  animation: border-spin 3.5s linear infinite; pointer-events: none;
}
@keyframes border-spin { to { --border-angle: 360deg; } }
.protection-active { --primary: var(--success); }
.status-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--success); }
.status-dot.is-monitoring { animation: status-pulse 2s ease-out infinite; }
@keyframes status-pulse { from { box-shadow: 0 0 0 0 rgb(34 197 94 / .35); } to { box-shadow: 0 0 0 8px rgb(34 197 94 / 0); } }
@media (max-width: 1100px) { .metric-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 768px) {
  .app-shell { grid-template-columns: minmax(0, 1fr); }
  .app-sidebar { display: none; } /* implement accessible mobile drawer separately */
  .hero-grid { grid-template-columns: 1fr; }
  .app-topbar { padding: 10px 16px; flex-wrap: wrap; }
  .surface-card, .metric-card, .chart-panel { padding: 16px; }
}
@media (max-width: 400px) { .metric-grid { grid-template-columns: 1fr; } }
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation: none !important; transition: none !important; scroll-behavior: auto !important; }
}
```

Use running light only on key CTA or verified active policy; distinguish monitoring heartbeat from policy state. CSS above is starter code, not a compiled or visually tested implementation. Validate contrast and mobile behavior in the actual repository. Add a static border fallback where CSS mask/conic-gradient support is limited.

### 8.3 Component library

AppShell, AppSidebar, AppTopbar, WalletConnectButton, NetworkBadge, PageHeader, FinancialMetricCard, HealthFactorGauge, RiskStatusBadge, PriceChart, RiskCurveChart, ReserveAllocationChart, PositionTable, MarketCard, ProtectionPolicyCard, ProtectionWizard, TransactionPreviewModal, TransactionStatusModal, DepositModal, WithdrawModal, OracleStatusIndicator, ExecutionTimeline, ProtectionProofPanel, InteractiveArchitectureDiagram, NotificationCenter, EmptyState, ErrorState, SkeletonLoader, ConfirmDialog, AccessibleTooltip, RunningLightBorder. Reuse across pages, no duplicated business logic.

## 9. Master Prompt cho AI Coding Agent

Copy the full instruction below together with this document into Codex, Claude Code, Cursor or another coding agent. The preceding sections are the detailed acceptance specification.

---

### MASTER PROMPT — START

Act as a senior Solidity engineer, Web3 frontend architect, institutional financial product designer, security engineer and QA lead. Build **ArcShield**, a premium autonomous loan protection dApp for Arc Network, using the entire attached `ArcShield_Master_Blueprint.md` as the product specification.

**Primary objective:** deliver a functional end-to-end protection workflow. A user connects a wallet, selects a compatible lending position, deposits USDC, configures a bounded protection policy, and an automation worker detects a risk condition and submits an on-chain repayment. The contract independently validates all conditions. The UI shows real confirmed execution evidence and debt/health changes.

#### A. Inspect before implementation

1. Inspect repository structure, existing contracts, frontend framework, dependencies, tests, deployment configuration and available environment variables. Preserve working code and do not migrate frameworks needlessly.
2. Create an implementation inventory: implemented, partially implemented, planned, unverified. Verify network configuration, token addresses/decimals, protocol ABI and position model using official sources. Never invent addresses, transaction hashes or supported markets.
3. Document the chosen adapter/automation approach. If Aave V4 or CRE write support cannot be verified, implement clearly labeled mock lending on testnet and a constrained keeper; do not pretend a production integration exists. Do not use legacy Chainlink automation assumptions without checking current support.
4. Write a task plan in the repo; implement in small testable increments. Do not stop at mockups or recommendations.

#### B. Core engineering

Implement the workflow and contracts described in sections 2–6. Use Solidity and Foundry if starting from scratch; keep existing equivalent tooling if present. Implement owner-scoped reserve accounting, policy ownership, versioned policy updates, spending caps, daily spending window, cooldown, expiration, allowlisted adapters, fresh oracle checks, atomic repayment and postconditions. Ensure a keeper cannot redirect funds or choose unrestricted calldata. Avoid unlimited approvals. Prevent reentrancy and cross-user spending. Use integer arithmetic and protocol-specific risk logic. Do not implement speculative functionality as if it were live.

Implement keeper candidate scanning, simulation, bounded execution, receipt monitoring, idempotency, retry/backoff, safe logging, and a clear offline state. Add event indexing with block/log ordering and USDC emitter deduplication. Arc deterministic finality does not require reorg rollback for new events. Keep secrets server-side. Separate RPC reads, wallet writes, business logic and presentation. Update frontend data after an actual successful receipt.

#### C. UX/UI and visual direction

Build a distinctive premium Institutional DeFi × Autonomous Finance product. Follow sections 7–8 for every page, component, CSS token, typography, spacing, responsive behavior and visual hierarchy. Avoid generic SaaS/Web3 templates, excessive neon, random gradients, stock images and oversized rounded cards. Use meaningful custom charts, architecture diagrams and UI previews rather than decoration. Use Space Grotesk, Inter and JetBrains Mono (or existing equivalent fonts if licensing/loading requires). Support dark and light themes with semantic CSS variables. Use the CSS starter as a baseline, not a rigid constraint.

Create the landing page with sticky navbar, dual-column hero, illustrative protection flow, ecosystem status strip, problem section, four-step workflow, working risk simulator, feature bento grid, security section, interactive architecture, FAQ, final CTA and footer. Headline: “Protect your positions. Before liquidation strikes.” Use clear disclosure that protection cannot guarantee prevention of liquidation. All simulation numbers must be labeled.

Create the shared app shell with sidebar, breadcrumbs, wallet, network, theme and responsive mobile navigation. Implement all ten routes: `/`, `/dashboard`, `/markets`, `/positions`, `/protection`, `/reserve`, `/simulator`, `/assistant`, `/activity`, `/settings`. Follow the exact information architecture and detailed components in section 7. Implement position details and transaction/event details through accessible routes or drawers. Make the Protection Wizard the central experience, with live deterministic previews and explicit wallet confirmation. Prioritize Dashboard, Positions, Protection, Reserve and Activity before optional AI features.

#### D. CSS and motion refinement

Implement a consistent token-based styling system, reusable variants, accessible focus states, input/validation states, skeletons, tables, charts, modals and responsive layouts. Use restrained running-light borders for primary landing CTA and verified active policy states. Use status pulse only for actually active monitoring, not merely active configuration. Use illustrative SVG data-flow animation with labels. Smooth transitions 160–240ms, number changes without resetting to zero, and reduced-motion support. Test light/dark contrast and all requested viewports. Do not animate at the expense of legibility or performance.

#### E. Financial correctness and transaction UX

Use accurate token decimal conversions, validated protocol data and fixed-point calculations. On Arc, distinguish native USDC gas/value (18 decimals) from the ERC-20 interface (6 decimals) without double-counting their shared balance. Treat simulator values as estimates. Handle zero debt, invalid thresholds, insufficient reserve, stale oracle, partial recovery, wrong network, wallet rejection, transaction timeout and liquidation race. Show separate approval and deposit actions; preview actual contract calls and USDC-denominated fees, simulate with Arc-aware tooling, request signature, show pending receipt, then refresh data after success. Arc finality is deterministic; do not require arbitrary confirmation counts. Never display success before a successful receipt. Never use mock transaction hashes or substitute mock balances when live RPC fails. Distinguish testnet, live, simulation, planned and unsupported integrations.

#### F. AI isolation and security

The assistant may read authorized context, explain deterministic calculations and draft policies. It must not hold private keys, sign transactions, bypass spending limits or execute arbitrary transfers. User reviews all policy changes and signs. If backend is unavailable, display honest unavailable state. Do not claim audits, institutional partnerships, mainnet readiness or security guarantees without verifiable evidence.

#### G. Testing and implementation order

1. Establish verified configuration, shared schemas and design tokens.
2. Implement core contracts, unit tests, fuzz/invariants and mock adapter integration.
3. Implement keeper, end-to-end testnet flow and event evidence.
4. Build landing page, app shell and navigation.
5. Build Dashboard, Positions, Protection Wizard and Reserve Vault; wire real reads/writes.
6. Build Markets, Simulator, Activity and Settings.
7. Add AI Assistant only when core flow is stable; show planned/unavailable states honestly.
8. Run responsive QA, accessibility checks, visual polish, lint, typecheck, build and available tests. Fix defects rather than hiding them.
9. If verified protocol integration is available, add fork tests and real adapter. Do not deploy mainnet contracts or spend funds without explicit authorization.

#### H. Final deliverables

Deliver working source code, README, `.env.example` without secrets, deployment instructions, architecture diagram, contract interface documentation, test report, integration status matrix, known limitations, and a reproducible demo script. Provide actual test commands and results, verified transaction references if generated, and screenshots of desktop/mobile pages where feasible. Clearly mark not-run checks and unresolved blockers. Do not fabricate test outcomes.

Acceptance criteria: all routes accessible, complete core user journey, no fake financial data or tx evidence, no accidental horizontal overflow, no broken links, no arbitrary spending paths, correct protection state transitions, failure cases covered, consistent UI and passing available build/test commands. If time is limited, complete and demonstrate the core flow rather than pretending all optional functionality is implemented.

### MASTER PROMPT — END

---

## 10. Kiểm thử, demo và roadmap

### 10.1 Checklist kiểm thử

Mọi trạng thái dưới đây là **Not run**; đây là test plan, không phải kết quả kiểm thử.

| ID | Scenario / bước kiểm thử | Kết quả mong đợi | Risk | Status |
|---|---|---|---|---|
| T01 | Deposit USDC hợp lệ | Ledger và actual received khớp | High | Not run |
| T02 | Deposit sai token/amount zero | Revert/validation | High | Not run |
| T03 | User B rút reserve của A | Revert | Critical | Not run |
| T04 | Allocate vượt free balance | Revert | Critical | Not run |
| T05 | Target <= trigger | Reject | High | Not run |
| T06 | Position không thuộc owner | Reject | Critical | Not run |
| T07 | HF trên trigger | Không repay | High | Not run |
| T08 | HF dưới trigger, đủ reserve | Repay đúng amount, debt giảm | Critical | Not run |
| T09 | Reserve không đủ | Clamp/skip đúng quy tắc, cảnh báo | High | Not run |
| T10 | Daily cap/per-execution cap | Không vượt giới hạn | Critical | Not run |
| T11 | Cooldown chưa hết | Không execute | High | Not run |
| T12 | Oracle stale/zero/invalid | Revert hoặc skip | Critical | Not run |
| T13 | Policy paused/expired/revoked | Không execute | Critical | Not run |
| T14 | Old policy version / deadline | Reject | High | Not run |
| T15 | Hai keeper đồng thời | Recheck, không vượt budget | Critical | Not run |
| T16 | Adapter không allowlist | Reject | Critical | Not run |
| T17 | Adapter repay thất bại | Atomic rollback | Critical | Not run |
| T18 | Reentrancy / malicious token | Không rút/spend vượt quyền | Critical | Not run |
| T19 | 6/18 decimals, rounding | Kết quả đúng đơn vị | Critical | Not run |
| T20 | Zero debt, full repayment | Không chia cho 0, không overpay | High | Not run |
| T21 | Withdraw allocated funds | Reject hoặc giảm allocation qua owner action | Critical | Not run |
| T22 | Emergency pause | Execution dừng, withdrawal theo thiết kế | Critical | Not run |
| T23 | Wallet reject, wrong network | Error rõ, không success giả | Medium | Not run |
| T24 | RPC timeout / indexer stale | Hiển thị stale/unavailable, retry có giới hạn | High | Not run |
| T25 | AI draft với arbitrary recipient | Không có quyền thực thi | Critical | Not run |
| T26 | Confirmed transaction | Event, receipt và UI data khớp | High | Not run |
| T27 | Responsive 360–1920px | Không overflow; thao tác được | Medium | Not run |
| T28 | Keyboard, contrast, reduced motion | Đạt acceptance accessibility | Medium | Not run |

Foundry: unit, fuzz, invariant (reserve solvency, owner isolation, caps), integration, fork nếu adapter thật có deployment xác minh. Frontend: unit math, component tests, E2E wallet mock riêng cho test runner, testnet manual smoke. Chạy script theo repo thực tế; ví dụ `forge test`, `npm run lint`, `npm run typecheck`, `npm run build` nếu đã cấu hình. Không claim pass khi chưa chạy.

### 10.2 Demo script 3–5 phút

1. Landing: giải thích bài toán và mô phỏng HF giảm.
2. Connect wallet trên Arc Testnet; mở vị thế mock được ghi nhãn hoặc vị thế thật đã xác minh.
3. Deposit 1,500 USDC testnet; mở receipt.
4. Create policy trigger 1.30, target 1.60, max 1,000 USDC, daily cap đủ; xác nhận tx.
5. Dùng mock price controller được cấp quyền chỉ trong môi trường demo để thay đổi giá 80k → 60k. Không thao túng oracle thật. HF 1.60 → 1.20 theo giả định ví dụ.
6. Keeper tự phát hiện và submit; không cần user ký lần repay đã được cấp quyền. Mở Activity, verify transaction, debt 4,000 → 3,000, reserve 1,500 → 500, HF 1.20 → 1.60 nếu test setup đúng.
7. Chứng minh safety: thử vượt limit hoặc dùng stale price, pause/revoke rồi thử execute. Trình bày receipt/revert thật; không dựng evidence.
8. Kết thúc bằng roadmap Aave V4, Morpho, RWA và AI; nói rõ integration status.

### 10.3 Roadmap và release gates

| Phase | Scope | Gate |
|---|---|---|
| 1 | MVP testnet, mock lending, reserve/policy/keeper/proof | End-to-end thật trên testnet, negative tests |
| 2 | Aave V4 integration | Verify ABI/market, fork tests, risk math and repayment semantics |
| 3 | Production readiness | Independent security review/audit, monitoring, admin controls, incident runbook |
| 4 | Morpho, AI assistant, notifications | Separate adapter tests, read-only AI, actual delivery status |
| 5 | RWA and institutional/cross-chain | Asset eligibility, transfer restrictions, NAV, liquidity, Circle integrations verified |

### 10.4 Business model (optional)

USDC protection execution fee, subscription for advanced monitoring, institutional plan, API/SDK access. No token required. Fees must be disclosed before authorization and bounded separately; do not silently deduct from reserve. MVP can remain fee-free aside from network fees.

### 10.5 Reference URLs for further verification

Arc-specific sources checked on 2026-12-04:

- [Connect to Arc](https://docs.arc.io/arc/references/connect-to-arc.md) — chain IDs, RPC, explorer and wallet setup.
- [EVM differences](https://docs.arc.io/arc/references/evm-differences.md) — native USDC 18 dp / ERC-20 6 dp, native transfers and runtime differences.
- [Gas and fees](https://docs.arc.io/arc/references/gas-and-fees.md) — fee market and USDC-denominated gas.
- [USDC system events](https://docs.arc.io/arc/references/usdc-system-events.md) — system/ERC-20 emitters, decimals and duplicate event handling.
- [Index Arc events](https://docs.arc.io/integrate/infrastructure/indexing-events.md) — block/log ordering, deterministic finality and token events.
- [Arc Foundry](https://docs.arc.io/arc/tutorials/install-arc-foundry.md) — Arc-aware build, deploy and simulation tooling.
- [App Kit Borrow](https://docs.arc.io/app-kit/borrow.md), [loan health](https://docs.arc.io/app-kit/concepts/borrow-loan-health.md), [pay down a loan](https://docs.arc.io/app-kit/howtos/borrow/pay-down-a-loan.md) — documented Borrow capability; not evidence of Hedgora integration.
- [Contract addresses](https://docs.arc.io/arc/references/contract-addresses.md) — recheck addresses before use; testnet and mainnet deployments differ.

- XLMFlow: https://www.xlmflow.xyz/
- Arc: https://www.arc.network/
- Aave: https://aave.com/
- Morpho: https://morpho.org/
- Chainlink: https://chain.link/
- Circle: https://www.circle.com/
- UI design principles: https://linear.app/ and https://stripe.com/

These links are reference starting points, not evidence of ArcShield integration or partnerships. Verify current official documentation, deployed contract addresses and service availability before coding against them.

**Final product principle:** The application must be financially accurate before it is visually impressive. Show real execution and user control rather than simulated success.
