# Message to the Chronicle team (final, ready to send, NOT sent)

Status: ready for the project owner to review and fill in the sender. Nothing has been sent to Chronicle, Discord, Telegram or email.
Written for: the Chronicle developer relations or support team, in English.

The only question is about feed maintenance. Whitelisting is not a question: Hedgora calls `selfKiss` itself on the SelfKisser, and both adapters are already whitelisted (decision 2026-12-22, owner).

## Message (English)

Subject: Update schedule for two Chronicle feeds on Arc Testnet

Hello Chronicle team,

I am writing from Hedgora, a loan-protection dApp on Arc Testnet (chain 5042002). We read two Chronicle feeds from your Arc Testnet list as a cross-check price source:

- Chronicle_CIRBTC_USD_1, `0x791CdfE4251B55D89081a45A1cbBEA521767097d`
- Chronicle_CIRBTC_EUR_1, `0xA86aa49C9533F87Da825A37635afcA2e53F6DF28`

As of 2026-12-22 (15:53 UTC), both report an `updatedAt` about 11.1 days old. The other two Arc Testnet feeds on the list (CIRBTC/USDC and EURC/USD) are in the same state.

**Question: what is the update schedule for these feeds on Arc Testnet? Are they still maintained, and how can we be notified when they resume updating or stop?**

Thank you.

Best regards,
[Sender name and role: owner to fill in]

## Bản tiếng Việt để owner duyệt (không gửi)

Mục đích: owner đọc trước khi gửi. Bản tiếng Anh ở trên là bản sẽ gửi.

Chào đội Chronicle,

Tôi viết từ Hedgora, một dApp bảo vệ khoản vay trên Arc Testnet (chain 5042002). Chúng tôi đọc hai feed Chronicle trong danh sách Arc Testnet của các bạn làm nguồn giá đối chứng:

- Chronicle_CIRBTC_USD_1, `0x791CdfE4251B55D89081a45A1cbBEA521767097d`
- Chronicle_CIRBTC_EUR_1, `0xA86aa49C9533F87Da825A37635afcA2e53F6DF28`

Tính đến 2026-12-22 (15:53 UTC), cả hai đều có `updatedAt` cũ khoảng 11,1 ngày. Hai feed còn lại trong danh sách Arc Testnet (CIRBTC/USDC và EURC/USD) cũng ở tình trạng tương tự.

**Câu hỏi: lịch cập nhật của các feed này trên Arc Testnet là gì? Các feed còn được duy trì không, và có cách nào để được báo khi feed cập nhật lại hoặc ngừng cập nhật không?**

Cảm ơn bạn.

Trân trọng,
[Tên và vai trò người gửi: owner điền]

## Trước khi gửi (owner)

- Điền tên và vai trò người gửi ở cuối bản tiếng Anh.
- Không thêm khóa, email hay thông tin cá nhân nào vào tin nhắn.
- Gửi qua kênh chính thức của Chronicle, và chỉ sau khi owner đồng ý.

## Sau khi nhận trả lời

- Cập nhật mục Chronicle trong `docs/SOURCES.md` theo lịch cập nhật Chronicle xác nhận.
- Nếu feed cập nhật lại và owner muốn đổi thứ tự nguồn, đó là một thao tác queue mới có timelock 24 giờ, không phải thay đổi trong tin nhắn này.
