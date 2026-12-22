# Message to the Chronicle team (draft, not sent)

Status: draft for the project owner to review. Nothing has been sent to Chronicle, Discord, Telegram or email.
Written for: the Chronicle developer relations or support team, in English.

Whitelisting is not a question for Chronicle: the Hedgora team calls `selfKiss` itself on the SelfKisser (decision 2026-12-22, owner). The message therefore asks only about feed maintenance.

## Message (English)

Hello Chronicle team,

I am part of Hedgora, a loan-protection dApp on Arc Testnet (chain 5042002). Hedgora lets a borrower set a policy that repays part of a lending position automatically when its health factor falls below a trigger. We use Chronicle as the reference price source for cirBTC (collateral) against USDC and EURC (debt), next to our own primary price feed. Our adapter reads the Chronicle feeds and scales their 18-decimal answers down to 8 decimals.

We read the Chronicle feeds you list for Arc Testnet (docs.chroniclelabs.org/Developers/testnet):

- Chronicle_CIRBTC_USD_1 `0x791CdfE4251B55D89081a45A1cbBEA521767097d`
- Chronicle_CIRBTC_USDC_1 `0xAd1C417C4bc9f037Fc61DC3fbDc999e501155960`
- Chronicle_CIRBTC_EUR_1 `0xA86aa49C9533F87Da825A37635afcA2e53F6DF28`
- Chronicle_EURC_USD_1 `0x4640b2AF58f6Efc32b524C61e59C99d3845aD7C1`

As of 2026-12-22 (10:14 UTC) all four report an `updatedAt` about 10.9 days old. Our adapter does not use a stale reference to block anything, so the integration keeps running on our primary feed, but the reference is out of date until the feeds update.

**Feed maintenance on Arc Testnet.** What is the update schedule for these feeds on testnet? Are they still maintained? Is there a way for us to be notified when a feed resumes updating, or when it stops?

Thank you. We are happy to share the adapter code and the tests if that helps your review.

Best regards,
[name and role of the sender, to be filled in by the owner]

## Bản tiếng Việt để owner duyệt (không gửi)

Mục đích: owner đọc trước khi gửi. Bản tiếng Anh ở trên là bản sẽ gửi.

Chào đội Chronicle,

Tôi thuộc nhóm Hedgora, một dApp bảo vệ khoản vay trên Arc Testnet (chain 5042002). Hedgora cho người vay đặt một policy để tự động trả bớt một phần khoản vay khi health factor xuống dưới ngưỡng. Chúng tôi dùng Chronicle làm nguồn giá đối chứng cho cirBTC (tài sản thế chấp) so với USDC và EURC (tài sản nợ), bên cạnh feed giá chính của chúng tôi. Adapter của chúng tôi đọc các feed Chronicle và quy đổi đáp số 18 decimals xuống 8 decimals.

Chúng tôi đã đọc các feed Chronicle trên Arc Testnet (danh sách và địa chỉ ở trên). Tính đến 2026-12-22 (10:14 UTC), cả bốn đều có `updatedAt` cũ khoảng 10,9 ngày. Adapter không dùng nguồn đối chứng cũ để chặn bất kỳ giao dịch nào, nên việc tích hợp vẫn chạy trên feed chính, nhưng nguồn đối chứng đang cũ cho tới khi feed cập nhật lại.

**Duy trì feed trên Arc Testnet.** Lịch cập nhật của các feed này trên testnet là gì? Các feed còn được duy trì không? Có cách nào để được báo khi feed cập nhật lại, hoặc khi feed ngừng cập nhật không?

Lưu ý khi duyệt: không có khóa, email hay thông tin cá nhân nào trong tin nhắn. Phần người gửi để owner tự điền. Không gửi qua kênh nào cho tới khi owner đồng ý.

## Sau khi nhận trả lời

- Cập nhật `docs/SOURCES.md` (mục Chronicle feeds) nếu Chronicle xác nhận lịch cập nhật.
- Cập nhật mục "Risks that remain" trong mô tả PR.
- Nếu feed cập nhật lại và owner muốn đổi nguồn chính sang Chronicle, đó là một `queuePriceSources` có timelock 24 giờ, không phải thay đổi trong tin nhắn này.
