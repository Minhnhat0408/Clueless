---
id: be-005-dns
domain: be
title: "DNS: từ tên miền đến địa chỉ IP"
order: 5
section: Internet
roadmap: https://roadmap.sh/backend
sources:
  - https://www.rfc-editor.org/rfc/rfc1034
  - https://www.rfc-editor.org/rfc/rfc1035
  - https://www.rfc-editor.org/rfc/rfc9499
  - https://www.rfc-editor.org/rfc/rfc2308
  - https://www.rfc-editor.org/rfc/rfc3596
  - https://root-servers.org/
preQuestions:
  - "Bạn gõ `api.shop.vn` lần đầu tiên. Máy bạn hỏi thẳng server của `shop.vn`, hay phải hỏi qua nhiều server khác trước? Đoán xem có mấy chặng."
  - "Bạn đổi bản ghi A của domain sang IP server mới lúc 10:00, TTL đang là 3600. Lúc 10:05 có người dùng vẫn vào server cũ. Lỗi do DNS provider hay là chuyện bình thường?"
---
# DNS: từ tên miền đến địa chỉ IP

## Vấn đề: máy chỉ biết số, người chỉ nhớ tên

Để gửi gói tin, máy cần **địa chỉ IP** (vd `104.20.23.154`), xem [[be-002-how-does-the-internet-work|bài Internet hoạt động thế nào]]. Người thì nhớ `example.com`. **DNS** (Domain Name System) là hệ thống tra cứu biến tên thành IP (và nhiều loại dữ liệu khác).

Không thể làm DNS bằng một file khổng lồ trên một server: hàng trăm triệu tên, thay đổi liên tục, cả thế giới cùng hỏi. Nên DNS được thiết kế thành **cây phân cấp, phân quyền quản lý, có cache khắp nơi**.

## Cây tên miền và delegation

Một tên miền đọc **từ phải sang trái** là đi từ gốc cây xuống:

- **Root** (gốc): nhãn rỗng, chính là dấu chấm cuối mà ta hay bỏ: `api.shop.vn.`
- **TLD** (Top-Level Domain): `vn`, `com`, `org`…
- Rồi `shop.vn`, rồi `api.shop.vn`.

Mỗi tầng không giữ dữ liệu của tầng dưới mà chỉ **delegation** (uỷ quyền): ghi lại "phần cây `shop.vn` do các name server X, Y quản lý". Phần cây một bên quản lý gọi là **zone**. Server giữ dữ liệu gốc của một zone gọi là **authoritative server**: nó trả lời từ dữ liệu của chính nó, không phải từ cache.

Root biết ai quản lý `vn`; server của `vn` biết ai quản lý `shop.vn`; server của `shop.vn` mới biết IP của `api.shop.vn`.

## Bốn vai trong một lần resolve

- **Stub resolver**: thư viện trong OS của bạn. Nó *không tự đi hỏi* cả cây, chỉ gửi câu hỏi tới một resolver khác và chờ đáp án.
- **Recursive resolver**: server đi hỏi giùm (của nhà mạng, của công ty, hay public như `8.8.8.8`, `1.1.1.1`). Nó làm hết các bước và **cache** kết quả.
- **Root server**: có **13 identity** (tên `a.root-servers.net` tới `m.root-servers.net`) do **12 tổ chức** vận hành, nhưng mỗi identity chạy ở rất nhiều nơi: root-servers.org ghi **2058 instance** (12/2026). Nên câu "thế giới chỉ có 13 root server" là sai.
- **TLD server và authoritative server** của domain.

Hai kiểu trả lời (RFC 1034):

- **Recursive mode**: "để tôi đi hỏi rồi trả bạn đáp án cuối". Stub nhận kiểu này từ recursive resolver.
- **Iterative mode**: "tôi không biết, nhưng hỏi server kia đi" (gọi là **referral**). Root và TLD trả kiểu này.

```mermaid
sequenceDiagram
  participant S as Stub resolver trong OS
  participant R as Recursive resolver
  participant Root as Root server
  participant T as TLD server .com
  participant A as Authoritative example.com
  S->>R: example.com A?
  Note over R: cache miss
  R->>Root: example.com A?
  Root-->>R: referral, hỏi gtld-servers.net
  R->>T: example.com A?
  T-->>R: referral, hỏi ns.cloudflare.com
  R->>A: example.com A?
  A-->>R: 104.20.23.154, TTL 300, cờ aa
  R-->>S: 104.20.23.154
  Note over R: cache 300 giây
```

Trước khi hỏi resolver, trình duyệt và OS còn tra cache của chính chúng và file `/etc/hosts`. Một số router ở nhà cũng cache (tuỳ thiết bị). DNS chạy trên **port 53**, chủ yếu qua UDP; RFC 1035 gốc giới hạn message UDP 512 byte, quá thì đặt cờ **TC** (truncated) để client hỏi lại qua TCP. Ngày nay có thêm extension EDNS cho phép gói UDP lớn hơn.

## Tự làm từng bước bằng `dig`

`dig` hỏi một server cụ thể bằng `@server`; `+norecurse` bảo server đừng hỏi giùm, cho ta tự đi như một recursive resolver. Output dưới đây chạy thật ngày 12/12/2026, rút gọn, mang tính minh hoạ (IP và tên server có thể đổi):

```bash
# Bước 1: hỏi root. Root không biết example.com, chỉ trả referral tới TLD .com
dig @a.root-servers.net example.com A +norecurse
# com.   172800  IN  NS  l.gtld-servers.net.
# com.   172800  IN  NS  j.gtld-servers.net.   ...

# Bước 2: hỏi TLD .com. Trả referral tới name server của example.com
dig @a.gtld-servers.net example.com A +norecurse
# example.com.  172800  IN  NS  hera.ns.cloudflare.com.
# example.com.  172800  IN  NS  elliott.ns.cloudflare.com.

# Bước 3: hỏi authoritative. Có đáp án thật
dig @hera.ns.cloudflare.com example.com A +norecurse
# ;; flags: qr aa; ...
# example.com.  300  IN  A  104.20.23.154
# example.com.  300  IN  A  172.66.147.243
```

Đọc output:

- Mỗi dòng là một **resource record** (RR): `tên  TTL  class  type  giá trị`.
- Delegation ở root và TLD có TTL **172800 giây = 2 ngày**: danh sách name server ít khi đổi, cache lâu được.
- Bản ghi A cuối có TTL **300 giây**: chủ domain muốn đổi IP nhanh.
- Cờ **`aa`** (authoritative answer) nghĩa là câu trả lời đến từ authoritative server, không phải từ cache.

Trong thực tế bạn chỉ gõ `dig example.com` và resolver làm hết ba bước trên.

## Cache và TTL: vì sao đổi DNS "chưa ăn"

**TTL** (Time To Live) là số nguyên 32 bit, đơn vị **giây**: thời gian tối đa một bản ghi được phép nằm trong cache trước khi phải hỏi lại. TTL = 0 nghĩa là chỉ dùng cho lần hỏi này, không cache.

Hệ quả cho pre-question thứ hai: resolver nào đã cache bản ghi cũ lúc 9:59 với TTL 3600 sẽ tiếp tục trả IP cũ tới khoảng 10:59. Không phải lỗi, đó là thiết kế. Không có cách "xoá cache toàn thế giới". Quy trình chuẩn khi chuyển server:

1. Vài giờ (ít nhất bằng TTL cũ) trước khi đổi, hạ TTL xuống thấp, vd 60.
2. Đổi bản ghi A sang IP mới, giữ server cũ chạy thêm một lúc.
3. Ổn định rồi nâng TTL lên lại.

Cache cả câu trả lời **"không tồn tại"** (**NXDOMAIN**, và cả "tên có nhưng không có loại record này", vd không có AAAA), gọi là **negative caching** (RFC 2308). Thời gian cache lấy theo giá trị nhỏ hơn giữa TTL của bản ghi **SOA** và trường MINIMUM của nó. Hệ quả: lỡ tra một subdomain *trước khi* tạo nó thì sau khi tạo, resolver vẫn có thể báo "không tồn tại" thêm một lúc.

## Các loại record hay gặp

| Type | Giá trị | Dùng để |
|---|---|---|
| **A** | IPv4 (32 bit) | tên → IPv4 |
| **AAAA** | IPv6 (128 bit) | tên → IPv6 |
| **CNAME** | một tên khác | alias: "hỏi tên kia đi" |
| **MX** | độ ưu tiên + tên mail server | nhận email; **số nhỏ hơn được ưu tiên** |
| **NS** | tên name server | delegation một zone |
| **TXT** | chuỗi bất kỳ | xác minh domain, SPF… |
| **SOA** | thông tin zone | đầu zone, chứa MINIMUM cho negative caching |

Hai điều hay vấp:

- **CNAME không đứng chung với record khác**: RFC 1034 ghi nếu một tên có CNAME thì không được có dữ liệu khác. Vì vậy không đặt CNAME ở **zone apex** (`shop.vn` trần), nơi bắt buộc có SOA và NS. Các provider có tính năng riêng (ALIAS, CNAME flattening) để lách, tuỳ provider.
- CNAME tốn thêm một vòng tra. Ví dụ: `dig www.github.com` trả `CNAME github.com.` rồi tới `A` của `github.com`.

## Khi nào nghĩ tới DNS lúc debug

- "Máy tôi vào được, máy bạn không": khác resolver hoặc khác cache. So `dig @8.8.8.8 tên` với `dig @1.1.1.1 tên`.
- Deploy sang IP mới mà vẫn thấy bản cũ: chờ TTL, hoặc kiểm tra `/etc/hosts`.
- DNS cũng là công cụ phân phối traffic: một tên trả nhiều IP (như `example.com` ở trên), hay CDN trả IP gần người dùng (hoặc dùng anycast: cùng một IP ở mọi nơi), xem [[sd-032-cdn|CDN]].

Sau khi có IP, trình duyệt mới mở kết nối và gửi request, xem [[be-003-what-is-http|HTTP]].

## Tóm tắt để giải thích lại

- DNS là cây phân cấp: root → TLD → domain, mỗi tầng chỉ delegation xuống tầng dưới.
- Stub hỏi recursive resolver; resolver đi hỏi root, TLD, authoritative (nhận referral ở hai chặng đầu) rồi cache.
- TTL tính bằng giây, quyết định bao lâu thay đổi DNS mới tới hết người dùng; câu trả lời "không tồn tại" cũng bị cache.
- A/AAAA trả IP, CNAME là alias (không đặt ở apex), MX số nhỏ ưu tiên, NS là delegation.

## Roadmap.sh

> DNS (Domain Name System) translates human-readable domain names into IP addresses. Uses hierarchical structure with root servers, TLD servers (.com, .org), authoritative servers, and local DNS servers. Essential for internet functionality, enabling memorable names instead of IP addresses.
>
> — roadmap.sh, Backend Developer roadmap
