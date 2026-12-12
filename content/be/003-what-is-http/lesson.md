---
id: be-003-what-is-http
domain: be
title: "HTTP: request, response và những gì thật sự đi trên dây"
order: 3
section: Internet
roadmap: https://roadmap.sh/backend
sources:
  - https://www.rfc-editor.org/rfc/rfc9110
  - https://www.rfc-editor.org/rfc/rfc9112
  - https://www.rfc-editor.org/rfc/rfc9113
  - https://www.rfc-editor.org/rfc/rfc9114
  - https://www.rfc-editor.org/rfc/rfc9000
  - https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Overview
  - https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status
  - https://curl.se/docs/manpage.html
  - https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Methods/PATCH
preQuestions:
  - "Client gửi `POST /orders` thì mạng chập chờn, không nhận được response. Thư viện HTTP có nên tự động gửi lại không? Nếu đó là `PUT /orders/42` thì sao?"
  - "Gọi `GET /admin/users` hai lần: một lần không gửi token, một lần gửi token hợp lệ của user thường. Mỗi lần server nên trả `401` hay `403`?"
---
# HTTP: request, response và những gì thật sự đi trên dây

## Vấn đề: hai chương trình cần một ngôn ngữ chung

Sau khi DNS cho ra IP ([[be-005-dns|bài DNS]]) và TCP nối hai máy ([[be-002-how-does-the-internet-work|bài Internet]]), hai bên mới chỉ có một ống chở byte. Trình duyệt, app mobile, service khác cần thống nhất: hỏi cái gì, trả lời thế nào, lỗi thì báo ra sao. **HTTP** (Hypertext Transfer Protocol) là giao thức tầng application làm việc đó theo mô hình **request/response**: client gửi một **request**, server trả đúng một **response** (cuối cùng; trước đó có thể kèm response `1xx` tạm thời).

HTTP là **stateless**: RFC 9110 định nghĩa mỗi request có thể hiểu được *một mình*, không phụ thuộc request trước. Server không "nhớ" bạn vừa đăng nhập; muốn có phiên làm việc thì client phải gửi kèm thông tin trong mỗi request (cookie, token trong header).

## Giải phẫu một request và response

Ở HTTP/1.1, message là **văn bản**: một **start-line**, các dòng **header** (`Tên: giá trị`), một **dòng trống**, rồi **body** (có thể không có). Mỗi dòng kết thúc bằng CRLF (`\r\n`). Xem tận mắt bằng `curl -v`:

```bash
curl -v --http1.1 http://example.com/ -o /dev/null
```

Output chạy thật (rút gọn, minh hoạ). Dòng `>` là curl **gửi đi**, `<` là **nhận về**, `*` là ghi chú của curl:

```text
* Connected to example.com (2606:4700:10::6814:179a) port 80
> GET / HTTP/1.1
> Host: example.com
> User-Agent: curl/8.7.1
> Accept: */*
>
< HTTP/1.1 200 OK
< Content-Type: text/html; charset=utf-8
< Transfer-Encoding: chunked
< Connection: keep-alive
< Last-Modified: Thu, 10 Dec 2026 21:00:20 GMT
< Age: 12653
<
{ [589 bytes data]
```

Đọc từng phần:

- **Request-line** `GET / HTTP/1.1`: **method**, **request-target** (đường dẫn), **phiên bản**.
- **`Host`**: tên site. Bắt buộc trong HTTP/1.1 (thiếu thì server phải trả `400`), vì một IP có thể phục vụ nhiều domain.
- **Dòng trống** sau header: báo hết phần header. GET này không có body.
- **Status-line** `HTTP/1.1 200 OK`: phiên bản, **status code** 3 chữ số, **reason phrase** (chỉ để người đọc, client nên bỏ qua).
- Header response: `Content-Type` cho biết body là gì; `Transfer-Encoding: chunked` nghĩa là body gửi từng khúc thay vì báo trước `Content-Length`; `Age` cho biết bản này đã nằm trong cache bao lâu (giây).

Request có body, ví dụ tạo đơn hàng:

```http
POST /orders HTTP/1.1
Host: api.shop.vn
Content-Type: application/json
Content-Length: 27
Authorization: Bearer eyJhbGciOi...

{"item":"tea","quantity":2}
```

## Method: safe và idempotent

Method nói client *muốn gì*. Hai tính chất quan trọng hơn cả tên method (RFC 9110):

- **Safe**: về ý nghĩa chỉ đọc, client không yêu cầu thay đổi gì trên server. Safe: **GET, HEAD, OPTIONS, TRACE**.
- **Idempotent**: gửi N lần giống hệt có **cùng hiệu ứng dự định** như gửi 1 lần. Idempotent: **PUT, DELETE** và mọi method safe.

| Method | Ý nghĩa | Safe | Idempotent |
|---|---|---|---|
| GET | lấy representation của resource | có | có |
| HEAD | như GET nhưng không trả body | có | có |
| POST | để resource xử lý dữ liệu theo luật riêng (thường: tạo mới) | không | không |
| PUT | tạo hoặc thay toàn bộ resource ở URI đó bằng nội dung gửi lên | không | có |
| DELETE | xoá resource | không | có |
| PATCH | sửa một phần (định nghĩa ở RFC 5789) | không | không (không bảo đảm) |

Vì sao quan trọng: kết nối có thể đứt *sau khi* server đã xử lý nhưng *trước khi* response về. RFC 9110 cho phép client **tự gửi lại request idempotent**. Gửi lại `PUT /orders/42` thì đơn 42 vẫn chỉ có một trạng thái; gửi lại `POST /orders` có thể tạo **hai đơn**. Đó là câu trả lời cho pre-question đầu; POST muốn retry an toàn phải tự thiết kế thêm (vd idempotency key).

Idempotent nói về *trạng thái server*, không phải response: `DELETE /orders/42` lần đầu trả `204`, lần hai trả `404`, nhưng sau cả hai lần đơn 42 đều đã bị xoá.

## Status code: chữ số đầu nói lên tất cả

| Nhóm | Nghĩa (RFC 9110) | Hay gặp |
|---|---|---|
| **1xx** | đã nhận, đang xử lý tiếp | `101` đổi giao thức (WebSocket) |
| **2xx** | thành công | `200 OK`, `201 Created` (thường kèm `Location` của resource mới), `204 No Content` |
| **3xx** | cần làm thêm bước nữa | `301` chuyển vĩnh viễn, `302` tạm thời, `304 Not Modified` (dùng bản cache) |
| **4xx** | lỗi phía client | `400`, `401`, `403`, `404`, `429` |
| **5xx** | server không xử lý được request hợp lệ | `500`, `502`, `503`, `504` |

Những cặp hay nhầm:

- **`401`** nghĩa là *chưa xác thực* ("bạn là ai?"), response phải kèm header `WWW-Authenticate`. **`403`** nghĩa là *đã biết bạn là ai nhưng không có quyền*.
- **`502 Bad Gateway`**: proxy/load balancer nhận **response không hợp lệ hoặc không nhận được response** từ server phía sau (app crash, từ chối kết nối). **`504 Gateway Timeout`**: proxy **chờ quá lâu** không thấy trả lời. **`503`**: server tạm thời không sẵn sàng (quá tải, bảo trì).
- Client gặp mã không biết thì xử lý như mã `x00` cùng nhóm: một mã 4xx lạ được hiểu như `400`.

## Header: metadata điều khiển mọi thứ

Header là nơi HTTP mở rộng mà không đổi giao thức: `Content-Type`/`Accept` (định dạng), `Authorization` và `Cookie`/`Set-Cookie` (danh tính, phiên), `Cache-Control`/`ETag` (cache, xem [[be-028-http-caching|HTTP caching]]), `Location` (redirect, resource mới). Tên header không phân biệt hoa thường; HTTP/2 trở lên viết thường hết (`content-type`).

## HTTP/1.1 → 2 → 3: cùng ngữ nghĩa, khác cách chở

Method, status, header **giữ nguyên** qua các phiên bản; chỉ cách đóng gói và vận chuyển thay đổi.

```mermaid
flowchart TD
  H1["HTTP/1.1: text, một request tại một thời điểm trên mỗi kết nối TCP"] --> H2["HTTP/2: binary frame, nhiều stream trên một kết nối TCP"]
  H2 --> H3["HTTP/3: stream trên QUIC, chạy trên UDP"]
```

- **HTTP/1.1**: kết nối **persistent** mặc định (dùng lại một kết nối TCP cho nhiều request). Nhưng trên một kết nối, response phải về theo thứ tự request; một response chậm chặn mọi thứ sau nó (**head-of-line blocking**). Trình duyệt lách bằng cách mở nhiều kết nối song song.
- **HTTP/2**: message chia thành **frame nhị phân**, nhiều request/response (**stream**) xen kẽ trên **một** kết nối TCP, header được nén bằng **HPACK**. Còn một điểm yếu: TCP giao byte theo đúng thứ tự, nên một packet mất làm **mọi stream** cùng chờ (head-of-line blocking ở tầng TCP).
- **HTTP/3**: chạy trên **QUIC**, giao thức mà packet đi trong UDP datagram, tự lo tin cậy **theo từng stream** và tích hợp sẵn TLS 1.3. Mất packet của stream này không chặn stream khác. Header nén bằng **QPACK**.

Trong output `curl -v https://example.com` (không ép phiên bản), bạn sẽ thấy `ALPN: server accepted h2`, curl in `> GET / HTTP/2` *dạng chữ cho người đọc* dù trên dây là frame nhị phân, `Host` được thay bằng pseudo-header `:authority`, và header `alt-svc: h3=":443"` báo rằng server có HTTP/3. Phần mã hoá TLS xem [[be-041-https|HTTPS]].

## Tóm tắt để giải thích lại

- HTTP: request/response, stateless; HTTP/1.1 là văn bản: start-line, header, dòng trống, body.
- Safe = chỉ đọc; idempotent = gửi lại không đổi hiệu ứng. Chỉ tự retry request idempotent.
- Status code: 2xx ok, 3xx làm thêm bước, 4xx lỗi client, 5xx lỗi server. 401 chưa xác thực, 403 không có quyền, 502 upstream trả response hỏng hoặc không trả được, 504 upstream chậm.
- HTTP/2 ghép nhiều stream trên một TCP; HTTP/3 dùng QUIC trên UDP để mất packet không chặn mọi stream.

## Roadmap.sh

> HTTP (Hypertext Transfer Protocol) transmits hypertext over the web using a request-response model. Defines message formatting and server-browser communication. Stateless protocol where each request is independent. Forms the foundation of web communication, often used with HTTPS for encryption.
>
> — roadmap.sh, Backend Developer roadmap
