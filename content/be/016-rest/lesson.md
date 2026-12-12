---
id: be-016-rest
domain: be
title: "REST: các ràng buộc của Fielding và HTTP thật"
order: 16
section: APIs
roadmap: https://roadmap.sh/backend
sources:
  - https://ics.uci.edu/~fielding/pubs/dissertation/rest_arch_style.htm
  - https://roy.gbiv.com/untangled/2008/rest-apis-must-be-hypertext-driven
  - https://www.rfc-editor.org/rfc/rfc9110.html#section-9.2
  - https://www.rfc-editor.org/rfc/rfc9110.html#section-15
  - https://www.rfc-editor.org/rfc/rfc5789.html
  - https://www.rfc-editor.org/rfc/rfc6585.html#section-4
preQuestions:
  - "Gửi `DELETE /orders/7` hai lần: lần đầu 200, lần hai 404. Theo chuẩn HTTP, `DELETE` có còn được gọi là idempotent không?"
  - "Một API dùng JSON qua HTTP, URL đẹp kiểu `/users/42`, nhưng client phải đọc tài liệu để biết mọi URL. Theo người đặt ra REST, đó có phải REST API không?"
---
# REST: các ràng buộc của Fielding và HTTP thật

## Vấn đề: "REST" đã bị dùng cho mọi thứ

Hầu hết dev gọi bất kỳ API nào trả JSON qua HTTP là "REST API". Nhưng REST có định nghĩa gốc: chương 5 luận án tiến sĩ của **Roy Fielding** (2000), người cũng đồng tác giả các đặc tả HTTP. Fielding mô tả REST là một **architectural style** (phong cách kiến trúc): không phải giao thức hay thư viện, mà là một **tập ràng buộc**. Ông xây REST bằng cách bắt đầu từ "null style" (không ràng buộc gì) rồi **thêm dần từng ràng buộc**, mỗi ràng buộc mang lại một tính chất và trả một cái giá. Hiểu các ràng buộc thì hiểu vì sao HTTP và web được thiết kế như vậy.

## Sáu ràng buộc

```mermaid
flowchart TD
  N["Null style"] --> CS["Client-server"]
  CS --> SL["Stateless"]
  SL --> CA["Cache"]
  CA --> UI["Uniform interface"]
  UI --> LS["Layered system"]
  LS --> COD["Code-on-demand, optional"]
```

1. **Client-server**: tách giao diện người dùng khỏi lưu trữ dữ liệu (separation of concerns). Lợi: hai bên tiến hoá độc lập; một server phục vụ web, mobile, CLI.
2. **Stateless**: theo Fielding, mỗi request từ client tới server phải chứa **mọi thông tin cần để hiểu request đó**; server không giữ ngữ cảnh. "Session state is therefore kept entirely on the client." Lợi: **visibility** (nhìn một request là hiểu nó), **reliability** (dễ phục hồi khi lỗi), **scalability** (request nào cũng gửi được tới instance nào). Giá: dữ liệu lặp lại trong mọi request, ví dụ token gửi kèm mỗi lần. Lưu ý: stateless nói về *trạng thái phiên giữa các request*, không phải "server không có database".
3. **Cache**: dữ liệu trong response phải được đánh dấu, ngầm hay rõ, là **cacheable hay không**. Lợi: bớt hẳn một số tương tác, giảm latency. Giá: cache có thể giảm reliability nếu dữ liệu cũ (stale) khác nhiều so với thực tế. HTTP hiện thực bằng `Cache-Control`, `ETag` (xem [[be-028-http-caching|bài HTTP Caching]]).
4. **Uniform interface**: mọi thành phần nói chuyện qua **một giao diện chung**. Đây là ràng buộc trung tâm, gồm bốn ràng buộc con:
   - **identification of resources**: mỗi resource có định danh (URI);
   - **manipulation of resources through representations**: client thao tác resource bằng cách gửi/nhận *representation* của nó;
   - **self-descriptive messages**: message tự mô tả đủ để xử lý (method, `Content-Type`, header cache…);
   - **hypermedia as the engine of application state** (HATEOAS): client đi tiếp bằng link trong response.
   Giá: Fielding viết thẳng là uniform interface **làm giảm hiệu quả**, vì thông tin truyền ở dạng chuẩn hoá chứ không tối ưu cho từng ứng dụng.
5. **Layered system**: mỗi thành phần chỉ "thấy" lớp ngay cạnh nó. Nhờ vậy có thể chèn proxy, load balancer, shared cache, CDN vào giữa mà client không biết. Fielding nêu cả ví dụ: intermediary dùng để load balancing, shared cache ở biên tổ chức.
6. **Code-on-demand**: server gửi code (script) cho client chạy. Fielding ghi đây là ràng buộc **tuỳ chọn** vì nó làm giảm visibility.

Đáng chú ý: chương 5 nói REST **không gắn với một giao thức cụ thể**, và chỉ nhắc tên đúng một method HTTP là `GET`. Ngữ nghĩa của các method (safe, idempotent) đến từ đặc tả HTTP, cụ thể là RFC 9110.

## Resource, representation và URI

Định nghĩa của Fielding: **"Any information that can be named can be a resource"**: một tài liệu, một ảnh, "thời tiết hôm nay ở Hà Nội", một tập các resource khác. Resource là một **ánh xạ thay đổi theo thời gian** từ tên tới giá trị. Ví dụ của ông: "bản mới nhất tác giả thích" của một bài báo và "bản đăng trong kỷ yếu hội nghị X" là **hai resource khác nhau**, dù có lúc trỏ tới cùng nội dung.

**Representation** là thứ thật sự đi qua mạng: "một chuỗi byte, cộng metadata mô tả các byte đó". Cùng resource `/users/42` có thể có representation JSON, HTML hay CSV; `Content-Type` chính là metadata.

Quy ước URI phổ biến (quy ước cộng đồng, không phải ràng buộc của Fielding):

- Danh từ, không động từ: `/orders/42`, không `/getOrder?id=42`. Động từ đã nằm ở method.
- Collection và phần tử: `/orders` và `/orders/42`; quan hệ con: `/orders/42/items`.
- Lọc, sắp xếp, phân trang bằng query string: `/orders?status=paid&page=2`.

## Method: safe và idempotent theo RFC 9110

- **Safe**: ngữ nghĩa *về cơ bản là chỉ đọc*: client không yêu cầu và không mong thay đổi trạng thái server. Server vẫn được ghi access log; điều quan trọng là client không yêu cầu side effect đó.
- **Idempotent**: tác động *dự định* của nhiều request giống hệt nhau bằng của một request. Server vẫn có thể log từng request riêng.

| Method | Ngữ nghĩa | Safe | Idempotent |
|---|---|---|---|
| `GET` / `HEAD` | Lấy representation / chỉ lấy header | Có | Có |
| `POST` | Resource tự xử lý theo ngữ nghĩa riêng: tạo mới, gửi form… | Không | Không |
| `PUT` | **Tạo hoặc thay thế toàn bộ** state bằng representation gửi lên | Không | Có |
| `DELETE` | Gỡ liên kết giữa URI và resource | Không | Có |
| `PATCH` (RFC 5789) | Sửa một phần | Không | Không |

Trả lời câu hỏi đầu bài: `DELETE` hai lần cho 200 rồi 404 vẫn **idempotent**, vì idempotent nói về **trạng thái server**, không phải response. RFC 9110 còn quy định: `PUT` tạo mới thì **phải** trả 201, thay thế thì 200 hoặc 204. Còn `PATCH` có thể *được viết* cho idempotent, nhưng chuẩn không bảo đảm.

## Status code: nói đúng chuyện gì đã xảy ra

Năm lớp: **1xx** thông tin, **2xx** thành công, **3xx** chuyển hướng, **4xx** lỗi phía client, **5xx** lỗi phía server. Những mã hay dùng và chi tiết hay bị quên:

- **201 Created**: resource chính được tạo nằm ở header `Location` (hoặc chính URI đích nếu không có `Location`). `POST` tạo resource **nên** trả 201 + `Location`.
- **204 No Content**: thành công, không có body.
- **400**: request sai cú pháp. **422 Unprocessable Content**: cú pháp đúng nhưng nội dung không xử lý được (validation).
- **401 Unauthorized**: thiếu hoặc sai **xác thực**; server **phải** gửi `WWW-Authenticate`. **403 Forbidden**: server hiểu request nhưng **từ chối**; gửi lại với cùng credentials cũng vô ích.
- **404**: không tìm thấy, **hoặc server không muốn tiết lộ** là resource tồn tại (hữu ích để giấu tài nguyên của người khác).
- **405 Method Not Allowed**: phải kèm header `Allow` liệt kê method được hỗ trợ.
- **409 Conflict**: xung đột với trạng thái hiện tại (ví dụ sửa trên bản cũ).
- **429 Too Many Requests** (RFC 6585, không nằm trong RFC 9110): rate limit, có thể kèm `Retry-After`.

## HATEOAS: lý thuyết và thực tế

Năm 2008 Fielding viết rằng ông bực vì người ta gọi *mọi* interface dựa trên HTTP là REST API, và đặt luật: một REST API phải **vào được mà không cần biết gì ngoài URI ban đầu**, **không được định nghĩa sẵn tên hay cấu trúc resource cố định**; nếu trạng thái ứng dụng không được dẫn dắt bằng hypertext thì **không thể là RESTful**. Như một trang web: bạn chỉ cần biết trang chủ, phần còn lại đi theo link.

Theo định nghĩa đó, câu hỏi đầu bài có đáp án: API bắt client hard-code URL từ tài liệu **không** phải REST theo nghĩa của Fielding. Thực tế, phần lớn "REST API" là **HTTP API theo hướng resource**: dùng đúng method, status code, URI danh từ, nhưng client vẫn hard-code đường dẫn từ tài liệu hoặc spec OpenAPI (xem [[be-019-open-api-specs|bài OpenAPI]]). Vài API làm một phần: GitHub trả kèm URL template như `issues_url`. Biết khoảng cách này giúp bạn dùng từ chính xác, và hiểu GraphQL hay gRPC đánh đổi gì khi rời bỏ uniform interface (xem [[be-015-apis|bài API]]).

## Thử bằng curl

Chạy được ngay với GitHub API (không cần token, có rate limit):

```bash
# GET: xem status, header cache và ETag
curl -sI https://api.github.com/repos/postgres/postgres

# Conditional GET: gửi lại ETag, server trả 304 nếu không đổi
ETAG=$(curl -sI https://api.github.com/repos/postgres/postgres | grep -i '^etag' | cut -d' ' -f2 | tr -d '\r')
curl -si -H "If-None-Match: $ETAG" https://api.github.com/repos/postgres/postgres | head -1

# Resource không tồn tại
curl -si https://api.github.com/repos/postgres/khong-co-repo-nay | head -1
```

Output (minh hoạ, chạy ngày 2026-12-12, đã rút gọn):

```text
HTTP/2 200
content-type: application/json; charset=utf-8
cache-control: public, max-age=60, s-maxage=60
etag: W/"dbf3108e..."
x-ratelimit-limit: 60

HTTP/2 304
HTTP/2 404
```

`cache-control` + `etag` + `304` chính là ràng buộc **cache**; `content-type` là **self-descriptive message**; `x-ratelimit-limit` báo trước giới hạn trước khi bạn chạm 429. Kiến thức HTTP nền: [[be-003-what-is-http|bài HTTP]].

## Roadmap.sh

> REST API is an architectural style using standard HTTP methods (GET, POST, PUT, DELETE) to interact with URI-represented resources. It's stateless, requiring complete request information, uses HTTP status codes, and typically communicates via JSON/XML. Popular for simplicity and scalability.

— roadmap.sh, Backend roadmap.
