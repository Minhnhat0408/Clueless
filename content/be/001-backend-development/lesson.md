---
id: be-001-backend-development
domain: be
title: "Backend làm gì? Bản đồ cho cả lộ trình"
order: 1
section: Internet
roadmap: https://roadmap.sh/backend
sources:
  - https://developer.mozilla.org/en-US/docs/Learn_web_development/Extensions/Server-side/First_steps/Introduction
  - https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status
preQuestions:
  - "Bạn bấm \"Đặt hàng\" trên một app mua sắm. Đoán xem: có bao nhiêu việc khác nhau phải xảy ra ở phía server trước khi bạn thấy \"Đặt hàng thành công\" — 1, khoảng 5, hay hàng chục?"
  - "Email xác nhận đơn hàng nên được gửi *trong lúc* request đặt hàng đang chờ, hay *sau* khi đã trả response cho người dùng? Vì sao?"
---
# Backend làm gì? Bản đồ cho cả lộ trình

Đây là bài mở đầu. Mục tiêu không phải học sâu một thứ, mà là có **tấm bản đồ**: backend gồm những mảnh nào, mảnh nào nối với mảnh nào, và lộ trình phía trước sẽ đi qua chúng theo thứ tự nào.

## Frontend và backend chia việc thế nào

Code **frontend** chạy trong browser hoặc app của người dùng: nó hiển thị giao diện, bắt click, kiểm tra form sơ bộ. Nó chạy trên máy của *người khác*, nên không thể tin tưởng: ai cũng mở được DevTools và sửa nó.

Code **backend** chạy trên **server** mà bạn kiểm soát. Nhiệm vụ cốt lõi, nói gọn: nhận request, quyết định **nội dung nào** được trả về cho ai, và giữ cho dữ liệu đúng. Những gì phải đúng tuyệt đối (giá tiền, tồn kho, quyền truy cập) đều phải được kiểm tra ở backend, kể cả khi frontend đã kiểm tra rồi.

## Theo dấu một cú bấm "Đặt hàng"

Cách dễ nhất để thấy backend gồm những gì là đi theo một request thật:

```mermaid
flowchart LR
  A["App / Browser"] -->|"HTTPS POST /orders"| B["Web server / API"]
  B --> C{"Auth: là ai, có quyền?"}
  C -->|"OK"| D["Business logic"]
  D --> E[("Database")]
  D --> F["Queue"]
  F --> G["Background job: gửi email"]
  D -->|"201 Created + JSON"| A
```

1. **Mạng và giao thức**: app gửi `POST /orders` qua HTTPS. Trước đó tên miền được đổi thành IP (DNS), một kết nối TCP + TLS được mở (HTTP/3 thì dùng QUIC trên UDP). Đây là phần "Internet" ở đầu lộ trình.
2. **Server / API**: một chương trình (viết bằng Go, Java, Node.js, Python…) lắng nghe trên một port, đọc request, chuyển tới đúng **handler**. Hình dạng của request và response (URL, method, JSON) chính là **API**, hợp đồng giữa bạn và client.
3. **Authentication và authorization**: request mang token hoặc cookie. Backend xác định *đây là ai* (authentication) và *người này có được làm việc này không* (authorization). Sai bước này là lỗ hổng bảo mật.
4. **Business logic**: kiểm tra giỏ hàng, tính giá, trừ tồn kho. Đây là phần riêng của sản phẩm.
5. **Database**: lưu đơn hàng, và phải đảm bảo "trừ tồn kho + tạo đơn" hoặc cùng thành công, hoặc cùng thất bại (**transaction**). Query chậm hay thiếu index sẽ làm cả hệ thống chậm.
6. **Background job**: gửi email xác nhận, tạo hoá đơn PDF, báo kho. Những việc chậm hoặc có thể thử lại được đẩy vào **queue** và xử lý *sau* khi đã trả response. Người dùng không phải chờ server mail, và nếu server mail chết thì job thử lại, đơn hàng không bị huỷ. Đó là câu trả lời cho câu hỏi đầu bài.
7. **Response**: trả `201 Created` kèm JSON đơn hàng. Status code phải nói thật, vì client phân nhánh dựa vào nó.

Vậy câu hỏi "bao nhiêu việc": ít nhất khoảng 5–7 bước như trên, và thực tế còn có log, metrics, cache, rate limit chen vào giữa.

## Những mối lo xuyên suốt

Ngoài đường đi của một request, backend còn phải lo những thứ không thuộc riêng request nào:

- **Bảo mật**: HTTPS, hash mật khẩu, chống injection, giữ secret ngoài code, cấu hình CORS đúng (CORS *nới lỏng* same-origin policy của browser, không phải lớp bảo vệ server).
- **Hiệu năng và mở rộng**: caching, load balancer, chạy nhiều instance, scale database.
- **Độ tin cậy**: retry, timeout, circuit breaker, xử lý khi một service phụ thuộc bị chết.
- **Vận hành**: deploy (CI/CD, container), logging, monitoring, alert để biết hệ thống hỏng *trước* người dùng.

## Bản đồ lộ trình phía trước

Lộ trình đi từ nền móng ra ngoài, mỗi phần dựa trên phần trước:

1. **Internet**: Internet hoạt động thế nào, [[be-003-what-is-http|HTTP]], DNS, hosting, browser, TCP/UDP. Không hiểu đường đi của byte thì không debug được timeout hay CORS.
2. **Frontend cơ bản** và **chọn một ngôn ngữ backend**, **version control** (Git).
3. **Database**: [[be-012-relational-databases|relational database]], migration, vấn đề N+1, về sau là transaction, ACID, index, NoSQL.
4. **API**: [[be-015-apis|thiết kế API]], REST, gRPC, GraphQL, OpenAPI.
5. **Authentication**: [[be-020-authentication|xác thực]], JWT, OAuth, cookie, OpenID.
6. **Caching, web server, bảo mật web**: HTTP caching, HTTPS, OWASP, CORS.
7. **Kiến trúc và hệ thống phân tán**: monolith vs microservices, message broker, [[sd-069-background-jobs|background jobs]], scaling, observability, các design pattern.

Mỗi bài sau sẽ đào sâu cơ chế của một mảnh. Khi lạc, quay lại sơ đồ "Đặt hàng" ở trên và hỏi: mảnh này nằm ở bước nào?

## Tóm tắt

- Frontend chạy trên máy người dùng, không đáng tin; backend chạy trên server, giữ dữ liệu đúng và quyết định ai thấy gì.
- Một request đi qua: mạng → API → auth → logic → database → (queue/job) → response.
- Việc chậm hoặc có thể thử lại đưa ra background job, không bắt người dùng chờ.
- Xuyên suốt: bảo mật, hiệu năng, độ tin cậy, vận hành.

## Roadmap.sh

> Backend development focuses on the server-side logic of a web application, handling data storage, processing, and security. It involves building and maintaining the infrastructure that powers the user-facing frontend, ensuring seamless communication between the client and the database. This includes tasks like creating APIs, managing databases, and implementing authentication and authorization mechanisms.
>
> — roadmap.sh, Backend: What is Backend Development?

Links của node: [Alokai: What is backend](https://alokai.com/blog/what-is-backend), [Codecademy: What is back-end architecture](https://www.codecademy.com/article/what-is-back-end-architecture).
