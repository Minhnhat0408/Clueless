---
id: be-006-browsers-and-how-they-work
domain: be
title: "Trình duyệt hoạt động thế nào: từ URL đến pixel"
order: 6
section: Internet
roadmap: https://roadmap.sh/backend
sources:
  - https://developer.mozilla.org/en-US/docs/Web/Performance/Guides/How_browsers_work
  - https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/script
  - https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Cache-Control
  - https://www.rfc-editor.org/rfc/rfc6928.html
  - https://v8.dev/docs
  - https://curl.se/docs/manpage.html
  - https://web.dev/articles/howbrowserswork
preQuestions:
  - "Gõ một URL HTTPS lần đầu (TLS 1.3, chưa có kết nối nào): trước khi browser được phép gửi request, mất bao nhiêu round trip tới server: 0, 2 hay 5?"
  - "Một thẻ `<script src=\"app.js\">` (không async/defer) nằm giữa `<body>`. Phần HTML bên dưới nó có hiện lên trước khi app.js tải và chạy xong không?"
---
# Trình duyệt hoạt động thế nào: từ URL đến pixel

## Vì sao backend dev cần biết

Bạn trả về một response 200 OK trong 30 ms, nhưng người dùng vẫn thấy trang trắng 3 giây. Thời gian đó nằm ở đâu? Phần lớn nằm *sau* server của bạn: ở mạng, ở việc browser phân tích HTML, chờ CSS, chạy JavaScript. Nhiều quyết định của backend (header cache, kích thước payload, số domain, thứ tự tài nguyên trong HTML) quyết định trang hiện nhanh hay chậm.

**Browser** là một chương trình gồm nhiều phần: giao diện (thanh địa chỉ, nút back), **networking** (gửi HTTP), **rendering engine** (biến HTML/CSS thành pixel: **Blink** trong Chrome, **Gecko** trong Firefox, **WebKit** trong Safari), **JavaScript engine** (chạy JS: **V8** của Chrome, cũng là engine của Node.js), và lưu trữ (cookie, localStorage, cache).

## Giai đoạn 1: navigation, lấy được byte HTML đầu tiên

```mermaid
flowchart TD
  U["Gõ URL"] --> D["DNS: tên miền ra IP"]
  D --> T["TCP handshake: 1 RTT"]
  T --> S["TLS handshake: 1 RTT với TLS 1.3"]
  S --> R["Gửi HTTP GET, server xử lý"]
  R --> B["Byte HTML đầu tiên về: TTFB"]
  B --> P["Parse HTML thành DOM"]
  P --> C["Gặp CSS, JS, ảnh: tải thêm"]
  C --> RT["Style, Layout, Paint, Composite"]
```

1. **DNS**: đổi `shop.example.com` thành địa chỉ IP (chi tiết ở [[be-005-dns|DNS]]). MDN lưu ý: mỗi **hostname khác nhau** mà trang tham chiếu (CDN ảnh, API, font, analytics) cần một lần DNS lookup riêng.
2. **TCP handshake**: SYN, SYN-ACK, ACK, tốn 1 RTT (cơ chế ở [[sd-007-tcp-udp|TCP & UDP]]).
3. **TLS handshake** cho HTTPS: theo MDN, TLS 1.3 đầy đủ tốn **1 round trip**, TLS 1.2 tốn **2**. Cộng lại, kết nối mới cần **2 RTT (TLS 1.3) hoặc 3 RTT (TLS 1.2)** trước khi browser được gửi request. Với RTT 100 ms là 200–300 ms chưa làm gì cả.
4. **HTTP request/response** (xem [[be-003-what-is-http|HTTP]]): server xử lý rồi gửi byte đầu tiên. Thời điểm đó gọi là **TTFB** (time to first byte).

### Quy tắc 14 KB

Kết nối TCP mới không được gửi nhanh ngay: **slow start** giới hạn lượng dữ liệu đợt đầu. RFC 6928 cho phép initial window tới `min(10*MSS, max(2*MSS, 14600))`, tức khoảng **14.600 byte** (giới hạn trên, không bắt buộc). Vì vậy MDN khuyên đưa mọi thứ cần để bắt đầu vẽ (ít nhất HTML và CSS khung trang) vào **14 KB đầu tiên** (sau nén). HTML 200 KB đầy JSON nhúng sẽ cần thêm nhiều RTT trước khi browser thấy đủ để vẽ.

## Giai đoạn 2: parsing, từ byte thành cây

Browser **không chờ tải xong HTML** mới làm việc; nó parse dần theo từng chunk nhận được.

- **DOM** (Document Object Model): HTML được tokenize rồi dựng thành cây node (`html` → `body` → `div` → …). JS đọc và sửa trang thông qua cây này.
- **Preload scanner**: trong lúc parser chính bận, một parser phụ lướt trước HTML để tìm `<link rel=stylesheet>`, `<script src>`, font, ảnh và **bắt đầu tải sớm**.
- **CSSOM**: CSS được parse thành một cây riêng chứa các rule. DOM và CSSOM là hai cấu trúc độc lập.

### Cái gì chặn cái gì

- **CSS chặn render**: browser không vẽ khi chưa có CSS (để tránh nháy trang không style). Theo MDN, chờ CSS không chặn việc parse HTML, nhưng **chặn JavaScript chạy**, vì script có thể hỏi style của phần tử.
- **`<script>` thường chặn parser**: MDN viết script không có `async`, `defer` hay `type="module"` được "tải và chạy ngay trước khi browser tiếp tục parse trang". Parser dừng ở thẻ đó: phải tải (thêm RTT nếu ở domain khác), rồi chạy xong mới đi tiếp. Trả lời câu hỏi đầu bài: phần HTML bên dưới phải chờ.
- **`defer`**: tải song song, chạy **sau khi parse xong**, theo **thứ tự trong tài liệu**, trước sự kiện `DOMContentLoaded`.
- **`async`**: tải song song, chạy **ngay khi tải xong** (có thể chen ngang parse), **không đảm bảo thứ tự**. Hợp với script độc lập như analytics.
- `type="module"`: mặc định đã như `defer`.

```html
<head>
  <link rel="stylesheet" href="/assets/app.3f9a1c.css"> <!-- chặn render -->
  <script defer src="/assets/app.8b2e44.js"></script>   <!-- không chặn parse -->
  <script async src="https://analytics.example/a.js"></script>
</head>
```

## Giai đoạn 3: JavaScript và main thread

**JS engine** (V8 có interpreter **Ignition** và vài tầng compiler, cao nhất là **TurboFan**) biên dịch và chạy JS. Điểm quan trọng: phần lớn việc của trang (chạy JS, tính style, layout, paint) diễn ra trên **một main thread**, làm xong task này mới tới task khác. MDN: để cuộn và animation mượt, mỗi frame chỉ có **16,67 ms** (60 frame/giây). Một hàm JS chạy 1,5 giây là 1,5 giây trang không phản hồi click.

## Giai đoạn 4: rendering pipeline

1. **Style**: ghép DOM với CSSOM thành **render tree**, chỉ gồm thứ được hiển thị (`<head>` và phần tử `display: none` bị loại; `visibility: hidden` vẫn có vì vẫn chiếm chỗ).
2. **Layout**: tính kích thước và vị trí mọi node. Tính lại về sau gọi là **reflow**, và reflow kéo theo repaint. Ảnh không khai báo `width`/`height` gây reflow khi ảnh về.
3. **Paint**: vẽ chữ, màu, viền, ảnh thành pixel, có thể chia nhiều **layer**.
4. **Composite**: ghép các layer theo đúng thứ tự, thường nhờ GPU. Thay đổi chỉ ảnh hưởng composite (như `transform`, `opacity`) rẻ hơn thay đổi gây layout.

Sau đó JS chạy theo sự kiện người dùng, và mỗi `fetch()` gọi API của bạn lại đi qua vòng DNS → TCP → TLS → HTTP (thường tái dùng kết nối có sẵn).

## Điều này có nghĩa gì với backend dev

- **Cache header đúng loại tài nguyên** (chi tiết ở [[be-028-http-caching|HTTP caching]]):
  - File tĩnh có hash trong tên (`app.8b2e44.js`): `Cache-Control: max-age=31536000, immutable`. Nội dung đổi thì URL đổi, nên cache mãi được.
  - HTML entry: `Cache-Control: no-cache`. Lưu ý `no-cache` **vẫn cho lưu** nhưng bắt **revalidate với server trước mỗi lần dùng**; muốn cấm lưu hẳn (dữ liệu nhạy cảm) là `no-store`.
  - Dữ liệu cá nhân sau login: `private`, để cache dùng chung (CDN, proxy) không lưu.
- **Payload nhỏ**: bật nén (gzip/brotli), không nhúng JSON khổng lồ vào HTML, phân trang API. Vượt quá ~14 KB đầu thì cần thêm ít nhất 1 RTT; sau đó cwnd gấp đôi mỗi RTT (~29 KB, ~58 KB…), nên 200 KB cần khoảng 4 RTT.
- **Ít hostname, kết nối tái dùng**: mỗi domain mới = DNS + TCP + TLS. Keep-alive và HTTP/2 giúp nhiều request dùng chung một kết nối.
- **TTFB là phần của bạn**: query chậm, N+1, gọi service ngoài đồng bộ đều cộng thẳng vào thời gian trang trắng.

## Ví dụ chạy được: đo từng giai đoạn bằng curl

```bash
curl -s -o /dev/null -w "dns=%{time_namelookup} tcp=%{time_connect} tls=%{time_appconnect} ttfb=%{time_starttransfer} total=%{time_total} bytes=%{size_download}\n" https://example.com
```

Output minh hoạ (một lần chạy thật ngày 12/12/2026 qua HTTP/2, làm tròn; số sẽ khác trên máy bạn):

```
dns=0.004 tcp=0.015 tls=0.045 ttfb=0.065 total=0.066 bytes=577
```

Theo man page của curl, mọi mốc đều tính **từ lúc bắt đầu**, nên phải trừ nhau: TCP mất `0.015 − 0.004` ≈ 0.011 s (xấp xỉ 1 RTT), TLS mất `time_appconnect − time_connect` (≈ 0.030 s ở đây; lớn hơn 1 RTT vì còn tính toán mã hoá, gửi và kiểm tra certificate), server nghĩ + đường về byte đầu mất `ttfb − tls`. Thử thêm `-H 'Accept-Encoding: gzip'` với một trang lớn để thấy `bytes` giảm. Trong Chrome DevTools, tab Network → chọn request → **Timing** hiện cùng các giai đoạn đó.

## Tóm tắt để giải thích lại

- Kết nối HTTPS mới: DNS + 1 RTT TCP + 1 RTT TLS 1.3 trước khi request đi (HTTP/3 trên QUIC gộp transport + TLS: 1 RTT).
- 14 KB đầu tiên đến trong đợt đầu của slow start: đưa HTML + CSS khung vào đó.
- HTML → DOM, CSS → CSSOM; CSS chặn render, script thường chặn parser; dùng `defer`/`async`.
- Style → Layout → Paint → Composite, tất cả tranh nhau một main thread.
- Backend quyết định: cache header, kích thước payload, số hostname, TTFB.

## Roadmap.sh

> Web browsers interpret HTML, CSS, and JavaScript to render web pages. Modern browsers use rendering engines (Blink, Gecko, WebKit) and JavaScript engines, offering features like tabs, bookmarks, extensions, and security through sandboxing and HTTPS enforcement.
>
> — roadmap.sh, Backend: Browsers and how they work?

Links của node: [MDN: How browsers work](https://developer.mozilla.org/en-US/docs/Web/Performance/How_browsers_work), [Ramotion: What is a web browser](https://www.ramotion.com/blog/what-is-web-browser/), [Video](https://www.youtube.com/watch?v=5rLFYtXHo9s).
