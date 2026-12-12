---
id: be-002-how-does-the-internet-work
domain: be
title: "Internet hoạt động thế nào: packet, IP, router từ đầu đến cuối"
order: 2
section: Internet
roadmap: https://roadmap.sh/backend
sources:
  - https://www.rfc-editor.org/rfc/rfc1122
  - https://www.rfc-editor.org/rfc/rfc791
  - https://www.rfc-editor.org/rfc/rfc1812
  - https://www.rfc-editor.org/rfc/rfc1918
  - https://www.rfc-editor.org/rfc/rfc1930
  - https://www.rfc-editor.org/rfc/rfc4271
  - https://developer.mozilla.org/en-US/docs/Learn_web_development/Howto/Web_mechanics/How_does_the_Internet_work
preQuestions:
  - "Laptop của bạn ở Hà Nội gửi request tới một server ở Tokyo. Có một 'đường dây' nối thẳng hai máy suốt thời gian kết nối, hay dữ liệu được chặt nhỏ và mỗi mẩu tự tìm đường?"
  - "Một router giữa đường bị quá tải và vứt bỏ gói tin của bạn. Ai phát hiện và gửi lại: router đó, giao thức IP, hay một thứ khác?"
---
# Internet hoạt động thế nào: packet, IP, router từ đầu đến cuối

## Vấn đề: nối hàng tỷ máy mà không ai quản lý toàn bộ

Trong một mạng nhỏ (wifi nhà bạn, gọi là **LAN**), các máy nói chuyện với nhau qua **switch**: switch nhớ địa chỉ phần cứng (**MAC address**) của từng máy cắm vào nó. Cách này không mở rộng được ra cả thế giới: không switch nào nhớ nổi hàng tỷ địa chỉ, và địa chỉ MAC không cho biết máy *nằm ở đâu*.

Internet giải quyết bằng cách **nối các mạng lại với nhau** ("network of networks"): mỗi mạng tự quản lý, và các mạng nối nhau qua **router**. Để làm được, cần ba ý tưởng: dữ liệu được chặt thành **packet**, mỗi packet mang **địa chỉ IP** có cấu trúc, và mỗi router chỉ cần biết **bước kế tiếp**.

## Packet: chặt nhỏ rồi gửi từng mẩu

Internet không giữ một "đường dây" riêng cho bạn suốt cuộc gọi như điện thoại cổ (mô hình đó gọi là **chuyển mạch kênh**, circuit switching). Nó dùng **chuyển mạch gói** (packet switching): dữ liệu (một HTTP request, một file) được chặt thành các **packet**, mỗi packet có **header** ghi địa chỉ nguồn, địa chỉ đích và vài thông tin điều khiển, cộng phần dữ liệu (**payload**). Router xử lý từng packet độc lập; hai packet của cùng một file có thể đi hai đường khác nhau và tới không theo thứ tự.

Lợi ích: đường truyền được chia sẻ cho hàng triệu người cùng lúc, và một đoạn cáp đứt thì packet sau chỉ việc đi đường khác.

## Các tầng: mỗi tầng một việc, gói lồng vào nhau

RFC 1122 chia bộ giao thức Internet (**TCP/IP**) thành bốn tầng:

| Tầng | Việc | Ví dụ |
|---|---|---|
| **Application** | ý nghĩa của dữ liệu | HTTP, DNS, SMTP |
| **Transport** | nối hai *chương trình* (qua **port**), tin cậy hay không | TCP, UDP |
| **Internet** | đưa packet từ *máy* nguồn tới *máy* đích qua nhiều mạng | IP, ICMP |
| **Link** | đẩy bit qua *một* chặng vật lý (cáp, wifi) | Ethernet, Wi-Fi |

Khi gửi, mỗi tầng bọc dữ liệu của tầng trên vào header của mình (**encapsulation**): HTTP request nằm trong một TCP segment (thêm port nguồn/đích), segment nằm trong một IP packet (thêm IP nguồn/đích, TTL: bộ đếm số hop, xem dưới), packet nằm trong một Ethernet/Wi-Fi frame (thêm MAC của chặng kế tiếp). Laptop biết MAC của router nhà nhờ **ARP**: hỏi cả LAN "ai có IP 192.168.1.1?" và nhận lại MAC. Bên nhận bóc ngược lại.

```mermaid
flowchart LR
  A["HTTP request"] --> B["TCP header + HTTP"]
  B --> C["IP header + TCP + HTTP"]
  C --> D["Frame header + IP + TCP + HTTP"]
```

Điểm mấu chốt: **router chỉ nhìn tới tầng Internet**. Nó đọc IP đích, không cần biết bên trong là HTTP hay gì.

## Địa chỉ IP và router: chỉ cần biết bước kế tiếp

**Địa chỉ IPv4** dài 32 bit, viết thành 4 số 0–255 (`104.20.23.154`). Khác MAC, IP có **cấu trúc phân cấp**: các máy cùng mạng có chung phần đầu gọi là **prefix**. Ký hiệu `104.20.0.0/16` nghĩa là "mọi địa chỉ có 16 bit đầu giống `104.20`". IPv6 dùng địa chỉ 128 bit, ý tưởng prefix tương tự.

Mỗi router có một **routing table**: danh sách "prefix → chuyển cho router kế tiếp nào". Khi packet tới, router:

1. Đọc IP đích.
2. Tìm dòng có prefix khớp, chọn dòng **khớp dài nhất** (cụ thể nhất). Ví dụ có cả `104.0.0.0/8` và `104.20.0.0/16` thì `104.20.23.154` đi theo dòng `/16`.
3. **Giảm TTL** ít nhất 1. Nếu TTL về 0, vứt packet. TTL (Time To Live) là bộ đếm trong IP header để packet lỡ đi vòng tròn không sống mãi.
4. Gửi packet sang chặng kế tiếp.

Hầu hết router có một dòng **default route** `0.0.0.0/0` (khớp mọi địa chỉ, độ dài prefix 0), chỉ dùng khi không dòng nào cụ thể hơn: router nhà bạn đẩy mọi thứ lên ISP bằng dòng này.

Không router nào biết toàn bộ đường đi. Mỗi chặng (**hop**) chỉ là một quyết định cục bộ, và packet tới đích nhờ chuỗi quyết định đó.

**IP là "best effort"**: RFC 791 nói rõ IP *không* có cơ chế bảo đảm tin cậy. Packet có thể mất, trùng, sai thứ tự. Việc phát hiện mất và gửi lại là của **TCP** ở hai đầu (số thứ tự, ACK, gửi lại), không phải của router. Chi tiết ở [[sd-007-tcp-udp|TCP & UDP]].

## Ra khỏi nhà: private IP, NAT và ISP

Laptop của bạn thường có IP kiểu `192.168.1.15`. Đây là **private IP**: RFC 1918 dành riêng ba dải `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16` cho mạng nội bộ, không được định tuyến trên Internet công cộng. Router nhà bạn làm **NAT**: thay IP nguồn private bằng **public IP** của nó khi packet đi ra, ghi nhớ để dịch ngược khi response quay về. Vì nhiều máy dùng chung một public IP, router còn đổi **source port** và ghi bảng `(IP private, port) ↔ (IP public, port mới)`; response về port nào thì dịch ngược cho đúng máy đó (dạng này gọi là NAPT/PAT).

Router nhà nối lên **ISP** (Internet Service Provider, nhà mạng): công ty vận hành một mạng router lớn và nối với mạng của các ISP khác.

## Giữa các nhà mạng: AS và BGP

Mạng của một ISP, một cloud hay một công ty lớn là một **Autonomous System (AS)**: một nhóm prefix IP do một (hoặc vài) đơn vị vận hành, có **một chính sách định tuyến rõ ràng** (RFC 1930). Mỗi AS có số hiệu riêng (ASN).

Các AS báo cho nhau "tôi tới được những prefix nào" bằng **BGP** (Border Gateway Protocol). Mỗi thông báo kèm **AS path**: danh sách các AS mà đường đó đi qua. Router biên của mỗi AS chọn đường theo AS path *và* chính sách kinh doanh (đường nào rẻ, đối tác nào), không nhất thiết theo khoảng cách địa lý ngắn nhất. Router biên học đường tới các AS khác qua BGP; router bên trong một AS học đường nội bộ qua giao thức khác (vd OSPF), và từ cả hai mà có routing table như ở trên.

## Đi trọn một vòng

```mermaid
flowchart LR
  L["Laptop 192.168.1.15"] --> H["Router nhà: NAT"]
  H --> I["Mạng ISP"]
  I -->|"BGP chọn đường"| X["AS trung gian"]
  X --> S["Mạng của server"]
  S --> V["Server 104.20.23.154"]
```

Khi bạn mở `https://example.com`:

1. **DNS** đổi tên thành IP, xem [[be-005-dns|bài DNS]].
2. Hệ điều hành mở kết nối **TCP** tới IP đó, port 443.
3. Mỗi packet đi từ laptop → router nhà (NAT) → ISP → các AS → mạng của server, mỗi hop giảm TTL.
4. Server bóc các tầng, đọc **HTTP request** và trả response theo đường ngược lại, xem [[be-003-what-is-http|bài HTTP]].

## Tự xem các hop: `traceroute`

`traceroute` lợi dụng TTL: nó gửi packet với TTL = 1, rồi 2, 3…; router nào làm TTL về 0 sẽ gửi lại thông báo ICMP "time exceeded", lộ ra địa chỉ của hop đó. Trên Windows lệnh là `tracert`.

```bash
traceroute -n -m 15 -q 1 example.com
```

Output minh hoạ (chạy thật một lần, đã rút gọn, bỏ bớt vài hop; IP tuỳ mạng của bạn):

```text
 1  192.168.0.1      4.390 ms   <- router nhà (private IP)
 2  118.155.198.251  15.806 ms  <- vào mạng ISP
 3  27.86.46.209     7.031 ms
 5  210.171.225.229  7.384 ms
 6  *                           <- router không trả lời ICMP
 7  103.22.201.23    7.933 ms
 8  104.20.23.154    7.667 ms   <- tới đích
```

Dòng `*` không có nghĩa là đứt mạng: nhiều router được cấu hình không gửi ICMP, packet vẫn đi qua bình thường.

## Tóm tắt để giải thích lại

- Internet là mạng của các mạng, nối nhau bằng router.
- Dữ liệu chặt thành packet; mỗi tầng (application, transport, internet, link) bọc thêm header.
- Router chỉ đọc IP đích, tra routing table theo prefix khớp dài nhất, giảm TTL, đẩy sang hop kế.
- IP là best effort; TCP ở hai đầu lo việc tin cậy.
- Private IP + NAT ra ISP; giữa các AS, BGP trao đổi prefix và AS path.

## Roadmap.sh

> The Internet is a global network of interconnected computers using TCP/IP protocols. Requests travel through ISPs to DNS servers for domain-to-IP translation, then are routed across networks via routers to destination servers. Enables dynamic, decentralized global communication.
>
> — roadmap.sh, Backend Developer roadmap
