---
id: be-015-apis
domain: be
title: "API: hợp đồng giữa hai chương trình"
order: 15
section: APIs
roadmap: https://roadmap.sh/backend
sources:
  - https://www.rfc-editor.org/rfc/rfc9110.html#section-9.2.2
  - https://www.rfc-editor.org/rfc/rfc9110.html#section-15.3.3
  - https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/
  - https://docs.stripe.com/api/idempotent_requests
  - https://google.aip.dev/180
  - https://google.aip.dev/185
  - https://docs.github.com/en/rest/about-the-rest-api/api-versions
  - https://grpc.io/docs/what-is-grpc/introduction/
  - https://graphql.org/learn/serving-over-http/
preQuestions:
  - "Client gửi `POST /payments` trừ 500.000đ, rồi mạng đứt trước khi nhận response. Client có nên tự gửi lại không? Server đã trừ tiền hay chưa?"
  - "API đang có field `name` trong response. Đổi tên thành `full_name` cho đẹp: có phải ra `/v2` không? Còn thêm một field mới `avatar_url` thì sao?"
---
# API: hợp đồng giữa hai chương trình

## Vấn đề: hai chương trình cần nói chuyện mà không biết nội tâm của nhau

App mobile cần biết số dư tài khoản. Nó không được (và không nên) đọc thẳng database của backend: schema có thể đổi, quyền truy cập không kiểm soát được, logic tính số dư nằm trong code backend. Cần một **cửa** chính thức: "gửi tôi yêu cầu theo dạng này, tôi trả lời theo dạng kia".

**API** (Application Programming Interface) chính là cái cửa đó: một tập thao tác mà một chương trình mở ra cho chương trình khác gọi, **che đi cách cài đặt bên trong**. API không chỉ có trên web: `fs.readFile` của Node, system call của hệ điều hành, thư viện SQL driver đều là API. Bài này nói về **web API**, nơi hai bên gọi nhau qua mạng.

## Contract: API thật sự là gì

Thứ quan trọng nhất của một API là **contract** (hợp đồng): những gì phía gọi (client) được phép tin vào. Một contract đầy đủ gồm:

1. **Thao tác**: gọi cái gì. Ví dụ `GET /accounts/42/balance`, hay method `GetBalance` trong gRPC.
2. **Hình dạng input/output**: field nào, kiểu gì, bắt buộc hay không. `{"balance": 500000, "currency": "VND"}`.
3. **Lỗi**: các trường hợp thất bại và cách báo (status code, mã lỗi, body).
4. **Ngữ nghĩa**: gọi hai lần có sao không (idempotent?), có thay đổi dữ liệu không, kết quả có cache được không.
5. **Điều kiện phi chức năng**: xác thực, rate limit, timeout, ai được gọi.

Contract tốt thì hai bên **phát triển độc lập**: backend đổi database, viết lại bằng ngôn ngữ khác, client không hề biết, miễn contract giữ nguyên. Contract thường được viết ra thành file máy đọc được, như OpenAPI cho REST (xem [[be-019-open-api-specs|bài OpenAPI]]) hay file `.proto` cho gRPC, để sinh code client và kiểm thử tự động.

## Sync và async: ai phải chờ ai

**Synchronous** (đồng bộ): client gửi request rồi **chờ** cho tới khi có kết quả cuối cùng trong cùng một response. Đơn giản, dễ debug, nhưng chỉ hợp với việc nhanh. Việc mất 5 phút (xuất báo cáo, render video) mà bắt client giữ kết nối 5 phút là dễ timeout ở proxy, load balancer hoặc chính client.

**Asynchronous** (bất đồng bộ): server **nhận việc** rồi trả lời ngay, làm sau. HTTP có sẵn status code cho việc này: **202 Accepted**. RFC 9110 mô tả 202 là "đã nhận để xử lý nhưng chưa xử lý xong", cố ý **không cam kết** kết quả, và HTTP **không có cách nào gửi lại status code** khi việc chạy xong. Vì vậy client phải tự hỏi lại hoặc được báo:

- **Polling**: response 202 kèm URL trạng thái (`/jobs/abc`); client hỏi định kỳ cho tới khi `status: done`.
- **Webhook / callback**: client đăng ký một URL; server gọi ngược vào đó khi xong.
- **Message queue**: hai bên không gọi nhau trực tiếp mà trao đổi qua broker (xem [[be-068-message-brokers|bài Message Broker]]).

```mermaid
sequenceDiagram
  participant C as Client
  participant S as API
  participant W as Worker
  C->>S: POST /reports
  S->>W: đẩy job vào hàng đợi
  S-->>C: 202 Accepted, Location /jobs/abc
  C->>S: GET /jobs/abc
  S-->>C: 200 status running
  W-->>S: job xong
  C->>S: GET /jobs/abc
  S-->>C: 200 status done, link tới file
```

## Idempotency: khi mạng đứt giữa chừng

Đây là tình huống ở câu hỏi đầu bài. Client gửi request, rồi mất kết nối trước khi nhận response. Client **không thể biết** server đã làm hay chưa: request có thể mất trên đường đi, hoặc đã xử lý xong và response mới là thứ bị mất.

RFC 9110 định nghĩa: một method là **idempotent** nếu tác động *dự định* lên server của nhiều request giống hệt nhau **bằng** tác động của một request. Trong HTTP, `PUT`, `DELETE` và các method safe (`GET`, `HEAD`, `OPTIONS`, `TRACE`) là idempotent. RFC nói rõ lý do chúng được phân biệt: **có thể tự động gửi lại** khi lỗi kết nối xảy ra trước khi đọc được response. Ngược lại, client **không nên tự động retry** method không idempotent như `POST`, trừ khi có cách biết request thật ra idempotent hoặc biết request gốc chưa được áp dụng.

`DELETE /orders/7` gửi hai lần: lần đầu xoá, lần sau không còn gì để xoá. Response có thể khác (200 rồi 404) nhưng **trạng thái server** giống nhau. Còn `POST /payments` gửi hai lần là **trừ tiền hai lần**.

Cách làm `POST` an toàn để retry: **idempotency key**. Client sinh một chuỗi ngẫu nhiên (UUID v4) cho mỗi *ý định*, gửi trong header `Idempotency-Key`, và dùng **lại đúng key đó** khi retry. Server lưu key cùng kết quả; gặp lại key thì trả kết quả đã lưu thay vì làm lại.

- Header `Idempotency-Key` đang được IETF chuẩn hoá (**draft-09, chưa phải RFC**). Bản nháp đề xuất: dùng lại key với payload khác ⇒ **422**; retry tới khi request gốc còn đang xử lý ⇒ **409**.
- Stripe (API v1) là ví dụ thực tế: lưu status code và body của lần đầu, **kể cả lỗi 500**; key bị xoá sau ít nhất **24 giờ**; dài tối đa 255 ký tự; mọi `POST` nhận key, còn gửi key với `GET`/`DELETE` không có tác dụng vì chúng vốn idempotent.

## Versioning: đổi API mà không làm gãy client

Client cũ đang chạy ngoài kia (app mobile người dùng không update) vẫn tin vào contract cũ. Nên câu hỏi đầu tiên với mọi thay đổi: **có breaking không?**

| Thay đổi | Breaking? |
|---|---|
| Thêm field mới vào response, thêm endpoint mới | Không (client cũ bỏ qua) |
| Xoá hoặc **đổi tên** field (đổi tên = xoá + thêm) | Có |
| Đổi kiểu dữ liệu của field | Có |
| Đổi giá trị mặc định / hành vi mặc định | Có |

Bảng trên theo Google AIP-180; GitHub liệt kê thêm: xoá operation, xoá hoặc đổi tên parameter, xoá giá trị enum. Thay đổi breaking thì phải ra version mới và cho hai version **chạy song song** một thời gian. Các cách đặt version:

- **Trong URI path**: `/v1/...`. Google (AIP-185) đặt major version ở đầu path và **không** để lộ minor/patch (`v1`, không `v1.4.2`).
- **Trong header**: GitHub dùng `X-GitHub-Api-Version: 2022-11-28` (version theo ngày); không gửi header thì mặc định `2022-11-28`; version cũ được hỗ trợ ít nhất 24 tháng sau khi có version mới.

## Bản đồ: REST, gRPC, GraphQL

Ba kiểu web API phổ biến, cùng là "contract qua mạng" nhưng khác cách mô hình hoá:

| | REST | gRPC | GraphQL |
|---|---|---|---|
| Mô hình | **Resource** + method HTTP chuẩn | **Gọi hàm** từ xa như gọi object local | **Query** theo schema có kiểu |
| Contract | Thường là OpenAPI | File `.proto` (Protocol Buffers) | Schema GraphQL |
| Vận chuyển | HTTP | HTTP/2 framing | HTTP, thường **một endpoint** `/graphql` |
| Hợp với | Public API, web, cache HTTP | Service-to-service, streaming | Client cần chọn đúng field cần |

Chi tiết từng loại: [[be-016-rest|REST]], [[be-017-grpc|gRPC]], [[be-018-graphql|GraphQL]].

## Ví dụ: thử idempotency bằng curl

Lệnh minh hoạ trên một API giả định (`api.example.com` không phải dịch vụ thật). Gửi hai lần với **cùng** key, server đúng chuẩn sẽ chỉ tạo một payment và trả cùng một response:

```bash
KEY=$(uuidgen)
curl -i -X POST https://api.example.com/payments \
  -H "Idempotency-Key: $KEY" \
  -H "Content-Type: application/json" \
  -d '{"amount": 500000, "currency": "VND"}'
# mạng đứt? gửi lại y hệt, cùng $KEY
```

Và một ví dụ **chạy được** với API thật: xem GitHub chọn version nào cho request của bạn.

```bash
curl -si https://api.github.com/zen | grep -iE "^(HTTP|x-github-api-version-selected)"
curl -si -H "X-GitHub-Api-Version: 2022-11-28" https://api.github.com/zen \
  | grep -iE "^(HTTP|x-github-api-version-selected)"
```

Output (minh hoạ, chạy ngày 2026-12-12): cả hai đều `HTTP/2 200` và `x-github-api-version-selected: 2022-11-28`, vì không gửi header thì GitHub dùng version mặc định.

## Roadmap.sh

> API (Application Programming Interface) defines rules and protocols for software applications to communicate. Provides standardized access to functionalities without understanding internal workings. Includes endpoints, request methods (GET, POST, PUT), and data formats (JSON, XML).

— roadmap.sh, Backend roadmap.
