---
id: be-008-frontend-basics
domain: be
title: "Frontend cơ bản: HTML, CSS, JS nhìn từ phía backend"
order: 8
section: Frontend Basics
roadmap: https://roadmap.sh/backend
sources:
  - https://developer.mozilla.org/en-US/docs/Learn_web_development/Extensions/Server-side/First_steps/Introduction
  - https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS
  - https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status
  - https://developer.mozilla.org/en-US/docs/Web/API/Window/fetch
preQuestions:
  - "Frontend ở `https://app.example.com` gọi `fetch('https://api.example.com/orders')`. Server trả 200 kèm JSON đúng, curl chạy ngon, nhưng JS báo lỗi và không đọc được body. Lỗi nằm ở frontend hay backend?"
  - "API trả `200 OK` với body `{\"error\": \"not found\"}` khi không tìm thấy đơn hàng. Code frontend `if (res.ok)` sẽ đi nhánh nào?"
---
# Frontend cơ bản: HTML, CSS, JS nhìn từ phía backend

## Ba lớp của một trang web

Code frontend chạy **trong browser của người dùng**, gần như không đụng được hệ điều hành; code backend chạy trên server và quyết định **nội dung nào** được gửi đi. Frontend có ba lớp:

- **HTML**: cấu trúc và ý nghĩa nội dung (`<h1>`, `<form>`, `<button>`, `<table>`). Browser parse HTML thành cây **DOM**.
- **CSS**: trình bày (màu, font, bố cục, responsive). CSS không đổi dữ liệu, chỉ đổi cách hiện.
- **JavaScript**: hành vi. JS đọc/sửa DOM, bắt sự kiện click, và **gọi API của bạn** bằng `fetch()`.

Cách các lớp này được tải và vẽ (DOM, CSSOM, render pipeline) nằm ở [[be-006-browsers-and-how-they-work|bài trình duyệt]].

## Hai cách dựng trang, hai kiểu hợp đồng

1. **Server-side rendering (SSR)**: server lấy dữ liệu từ database, đổ vào template, trả HTML hoàn chỉnh. Hợp đồng giữa hai bên là *HTML*.
2. **Single Page App (SPA)**: server trả một HTML gần rỗng + bundle JS; JS gọi API lấy **JSON** rồi tự dựng DOM. Hợp đồng là *API JSON*. Đây là cách bạn sẽ gặp nhiều với vai trò backend.

Với SPA, mọi thứ frontend biết về backend đi qua HTTP response: status code, header, body JSON. Vì vậy ba thứ dưới đây là "giao diện" thật sự của bạn với frontend.

## Thứ 1: JSON ổn định và dễ đoán

```js
const res = await fetch('/api/orders?page=2', {
  headers: { 'Accept': 'application/json' },
});
if (!res.ok) { /* res.ok = status 200-299 */ }
const body = await res.json();
```

Frontend cần:

- `Content-Type: application/json` đúng, body parse được.
- **Hình dạng nhất quán**: cùng một tên field, cùng kiểu (đừng lúc `"price": 100` lúc `"price": "100"`), `null` thay vì bỏ field tuỳ hứng.
- **Lỗi có cấu trúc** ổn định, ví dụ `{"error": {"code": "ORDER_NOT_FOUND", "message": "..."}}`, để UI hiện thông báo theo `code`.
- Danh sách có **phân trang**, không trả 50.000 dòng một lần.

Thiết kế API chi tiết ở [[be-015-apis|APIs]] và [[be-016-rest|REST]].

## Thứ 2: status code nói thật

`fetch()` chỉ báo lỗi (reject) khi browser *không giao được response cho JS* (mất mạng, bị CORS chặn). Có response thì dù 404 hay 500 vẫn là "thành công"; code frontend dựa vào `res.ok` (status 200–299) và `res.status`. Trả `200` kèm `{"error": ...}` làm `res.ok` là `true`, frontend đi nhánh thành công và vỡ. Trả lời câu hỏi đầu bài: nhánh thành công, sai.

Các mã frontend thường xử lý riêng (định nghĩa theo MDN):

| Status | Ý nghĩa | Frontend thường làm |
|---|---|---|
| 400 | Request sai cú pháp / không hợp lệ | Hiện lỗi form |
| 401 | Thực chất là **chưa xác thực** (unauthenticated) | Chuyển tới trang login |
| 403 | Đã biết là ai nhưng **không có quyền** | Hiện "không có quyền" |
| 404 | Không có tài nguyên | Trang not found |
| 409 | Xung đột với trạng thái hiện tại | Báo dữ liệu đã bị đổi |
| 422 | Đúng cú pháp nhưng sai ngữ nghĩa | Lỗi validate từng field |
| 429 | Gửi quá nhiều request | Chờ rồi thử lại |
| 500 / 503 | Lỗi server / tạm không phục vụ | "Thử lại sau" |

401 và 403 dễ nhầm nhất: nhầm thì frontend đẩy người đã đăng nhập về trang login, hoặc ngược lại.

## Thứ 3: CORS, lỗi "curl chạy mà browser không chạy"

Browser áp **same-origin policy**: JS ở origin này (scheme + host + port) gọi `fetch()` sang origin khác thì **không được đọc response**, trừ khi response có header CORS cho phép. `https://app.example.com` và `https://api.example.com` là **hai origin khác nhau**. curl không phải browser nên không áp chính sách này. Đó là câu trả lời câu hỏi đầu: request vẫn tới server, nhưng **backend thiếu header**, browser giấu response khỏi JS.

Phía backend phải gửi:

- `Access-Control-Allow-Origin: https://app.example.com` (và `Vary: Origin` nếu giá trị đổi theo request).
- Với request không "simple" (vd `PUT`, `DELETE`, hay `Content-Type: application/json`), browser gửi **preflight** `OPTIONS` trước, kèm `Access-Control-Request-Method` / `-Headers`. Server phải trả `Access-Control-Allow-Methods` và `Access-Control-Allow-Headers` phù hợp, nếu không request thật không bao giờ được gửi.
- Nếu frontend gửi cookie (`credentials: 'include'`): phải có `Access-Control-Allow-Credentials: true`, và **không được dùng `*`** cho Allow-Origin, phải ghi rõ origin.

MDN: JS **không thấy chi tiết lỗi CORS**, chỉ console của browser ghi lý do, nên hãy mở DevTools chứ đừng đoán. Chi tiết ở [[be-042-cors|CORS]].

## Ví dụ chạy được: giả làm browser bằng curl

```bash
# Giả một preflight như browser sẽ gửi
curl -i -X OPTIONS https://api.example.com/orders \
  -H 'Origin: https://app.example.com' \
  -H 'Access-Control-Request-Method: POST' \
  -H 'Access-Control-Request-Headers: content-type'
```

Nếu response không có `Access-Control-Allow-Origin` khớp origin và `Access-Control-Allow-Headers` chứa `content-type`, browser sẽ chặn request thật, dù API của bạn hoạt động đúng. (`POST` là method "safelisted" nên không bắt buộc nằm trong `Allow-Methods`; với `PUT`/`DELETE` thì bắt buộc.)

## Tóm tắt

- HTML = cấu trúc, CSS = trình bày, JS = hành vi + gọi API.
- Với SPA, hợp đồng của bạn là HTTP: JSON nhất quán, status code đúng, header CORS.
- `fetch` không reject với 4xx/5xx: status sai thì frontend sai.
- CORS là browser bảo vệ người dùng; backend phải opt-in bằng header.

## Roadmap.sh

> Frontend basics encompass the core technologies and principles used to build the user interface of a web application. This includes HTML for structuring content, CSS for styling and visual presentation, and JavaScript for adding interactivity and dynamic behavior. Understanding these fundamentals is crucial for backend developers to effectively collaborate with frontend teams, design APIs that cater to frontend needs, and troubleshoot issues that may arise between the client and server sides.
>
> — roadmap.sh, Backend: Frontend Basics

Links của node: [roadmap.sh Frontend](https://roadmap.sh/frontend), [javascript.info](https://javascript.info/).
