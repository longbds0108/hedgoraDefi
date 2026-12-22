# Message to the Chronicle team (draft, not sent)

Status: draft for the project owner to review. Nothing has been sent to Chronicle, Discord, Telegram or email.
Written for: the Chronicle developer relations or support team, in English.

## Message (English)

Hello Chronicle team,

I am part of Hedgora, a loan-protection dApp on Arc Testnet (chain 5042002). Hedgora lets a borrower set a policy that repays part of a lending position automatically when its health factor falls below a trigger. We are integrating Chronicle as the primary price source for cirBTC (collateral) against USDC and EURC (debt). The testnet currently uses our own mock feed, which is written by a Pyth Pro relay, and it stays the reference source during the integration.

We read the four Chronicle feeds you list for Arc Testnet (docs.chroniclelabs.org/Developers/testnet):

- Chronicle_CIRBTC_USD_1 `0x791CdfE4251B55D89081a45A1cbBEA521767097d`
- Chronicle_CIRBTC_USDC_1 `0xAd1C417C4bc9f037Fc61DC3fbDc999e501155960`
- Chronicle_CIRBTC_EUR_1 `0xA86aa49C9533F87Da825A37635afcA2e53F6DF28`
- Chronicle_EURC_USD_1 `0x4640b2AF58f6Efc32b524C61e59C99d3845aD7C1`

As of 2026-12-22 all four report an `updatedAt` about 10.7 days old. Our adapter correctly refuses to use stale data, so the integration is paused until the feeds update. We would like to know two things:

**a. Feed maintenance on Arc Testnet.** What is the update schedule for these four feeds on testnet? Are they still maintained? Is there a way for us to be notified when a feed resumes updating, or when it stops?

**b. Whitelisting.** Who may call `selfKiss(feed, adapter)` on the SelfKisser `0xDecd203Ef38DEce4553Fc9fD5C570c26bD34B07F` on Arc Testnet? Can a developer whitelist their own contract, or must your team whitelist the adapter address for them? If your team must do it, which information do you need from us (for example the adapter address, the feed, the chain, and a contact)?

Thank you. We are happy to share the adapter code and the tests if that helps your review.

Best regards,
[name and role of the sender, to be filled in by the owner]

## Bản tiếng Việt để owner duyệt (không gửi)

Mục đích: owner đọc trước khi gửi. Bản tiếng Anh ở trên là bản sẽ gửi.

Chào đội Chronicle,

Tôi thuộc nhóm Hedgora, một dApp bảo vệ khoản vay trên Arc Testnet (chain 5042002). Hedgora cho người vay đặt một policy để tự động trả bớt một phần khoản vay khi health factor xuống dưới ngưỡng. Chúng tôi đang tích hợp Chronicle làm nguồn giá chính cho cirBTC (tài sản thế chấp) so với USDC và EURC (tài sản nợ). Hiện testnet vẫn dùng feed mock do Pyth Pro relay ghi, và feed này là nguồn đối chứng trong thời gian tích hợp.

Chúng tôi đã đọc bốn feed Chronicle trên Arc Testnet (danh sách và địa chỉ ở trên). Tính đến 2026-12-22, cả bốn đều có `updatedAt` cũ khoảng 10,7 ngày. Adapter của chúng tôi từ chối dùng dữ liệu cũ là đúng, nên việc tích hợp đang tạm dừng cho tới khi feed cập nhật lại. Chúng tôi muốn hỏi hai điều:

**a. Duy trì feed trên Arc Testnet.** Lịch cập nhật của bốn feed trên testnet là gì? Các feed còn được duy trì không? Có cách nào để được báo khi feed cập nhật lại, hoặc khi feed ngừng cập nhật không?

**b. Whitelist.** Ai được phép gọi `selfKiss(feed, adapter)` trên SelfKisser `0xDecd203Ef38DEce4553Fc9fD5C570c26bD34B07F` trên Arc Testnet? Developer có tự whitelist contract của mình được không, hay đội Chronicle phải whitelist địa chỉ adapter giúp? Nếu đội Chronicle phải làm, cần gửi những thông tin gì (ví dụ địa chỉ adapter, feed, chain, người liên hệ)?

Lưu ý khi duyệt: không có khóa, email hay thông tin cá nhân nào trong tin nhắn. Phần người gửi để owner tự điền. Không gửi qua kênh nào cho tới khi owner đồng ý.

## Sau khi nhận trả lời

- Cập nhật `docs/SOURCES.md` (mục Chronicle feeds) nếu Chronicle xác nhận lịch cập nhật hoặc quy tắc whitelist.
- Cập nhật mục "Risks that remain" trong mô tả PR.
- Nếu Chronicle yêu cầu thông tin whitelist, chuẩn bị sau khi owner duyệt; không gửi địa chỉ adapter trước khi adapter được deploy.
