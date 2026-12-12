---
id: sd-007-tcp-udp
domain: sd
title: "TCP & UDP: đường ống tin cậy và lá thư gửi đi là quên"
order: 7
section: Communication
roadmap: https://roadmap.sh/system-design
sources:
  - https://www.rfc-editor.org/rfc/rfc9293.html
  - https://www.rfc-editor.org/rfc/rfc768.html
  - https://www.rfc-editor.org/rfc/rfc5681.html
  - https://www.rfc-editor.org/rfc/rfc6928.html
  - https://www.rfc-editor.org/rfc/rfc9000.html
  - https://www.rfc-editor.org/rfc/rfc9114.html
  - https://man7.org/linux/man-pages/man8/ss.8.html
preQuestions:
  - "Client và server cách nhau 100 ms mỗi chiều (RTT 200 ms). Mở một kết nối TCP mới rồi gửi request: client phải chờ ít nhất bao lâu trước khi byte request đầu tiên được phép đi?"
  - "Một gói giữa luồng TCP bị mất. Các gói đến sau nó (đã tới máy nhận an toàn) có được giao ngay cho ứng dụng không?"
---
# TCP & UDP: đường ống tin cậy và lá thư gửi đi là quên

## Vấn đề: mạng IP chỉ hứa "cố gắng"

Tầng IP (xem [[be-002-how-does-the-internet-work|Internet hoạt động thế nào]]) chuyển từng **packet** (gói tin) từ máy này sang máy kia theo kiểu *best effort*: gói có thể mất, đến trùng, hoặc đến sai thứ tự vì đi các đường khác nhau. IP cũng chỉ biết *máy*, không biết *chương trình* nào trên máy đó.

Tầng **transport** nằm ngay trên IP để giải hai việc:

1. **Port**: số 16-bit chỉ ra chương trình nào nhận dữ liệu (Postgres nghe 5432, HTTPS nghe 443…). Cả TCP lẫn UDP đều có port.
2. **Độ tin cậy**: có cần đảm bảo dữ liệu tới đủ, đúng thứ tự hay không. Đây là chỗ TCP và UDP rẽ hai hướng.

- **TCP** (RFC 9293): theo lời RFC, cung cấp "một dịch vụ *byte stream* tin cậy, đúng thứ tự". Ứng dụng ghi bytes vào một đầu, đầu kia đọc ra đúng chừng ấy bytes, đúng thứ tự, hoặc nhận lỗi kết nối.
- **UDP** (RFC 768): header chỉ **8 byte** (source port, destination port, length, checksum). RFC nói thẳng: "không đảm bảo việc giao gói và chống trùng lặp". Mỗi lần gửi là một **datagram** độc lập, như thả một lá thư vào hòm.

## Cơ chế TCP 1: bắt tay 3 bước

TCP đánh số **từng byte** bằng **sequence number** (32-bit). Mỗi bên chọn một số khởi đầu ngẫu nhiên gọi là **ISN** (Initial Sequence Number); RFC yêu cầu nó không đoán được từ bên ngoài, để kẻ khác không chèn gói giả vào kết nối. Bắt tay để hai bên biết ISN của nhau:

```mermaid
sequenceDiagram
  participant C as Client
  participant S as Server port 443
  C->>S: SYN seq=x
  S->>C: SYN-ACK seq=y ack=x+1
  C->>S: ACK ack=y+1
  Note over C,S: ESTABLISHED, sau 1 RTT
  C->>S: data seq=x+1, vd HTTP request
  S->>C: ACK + data
```

- **SYN** = "đây là ISN của tôi". **ACK number** = "byte tiếp theo tôi đang chờ nhận".
- Client gửi được dữ liệu ngay cùng gói ACK cuối, nên chi phí là **1 RTT** (round-trip time: thời gian đi và về) trước byte request đầu tiên. Với RTT 200 ms, mỗi kết nối mới tốn 200 ms chỉ để chào nhau; HTTPS còn cộng thêm bắt tay TLS. Đó là lý do có **connection pool** và **keep-alive**: tái dùng kết nối thay vì mở mới.

Một kết nối được định danh bởi bộ 4 **(source IP, source port, destination IP, destination port)**. Nhiều kết nối từ cùng một máy tới cùng `server:443` chỉ khác nhau ở source port.

Đóng kết nối dùng FIN/ACK theo từng chiều. Bên đóng trước đi vào trạng thái **TIME-WAIT** và phải chờ **2×MSL** (Maximum Segment Lifetime); RFC 9293 lấy MSL = 2 phút, tức 4 phút (hệ điều hành thật thường dùng giá trị ngắn hơn, tuỳ hệ điều hành). Server mở/đóng hàng nghìn kết nối ngắn mỗi giây sẽ thấy rất nhiều socket TIME-WAIT, một lý do nữa để tái dùng kết nối.

## Cơ chế TCP 2: tin cậy bằng ACK và gửi lại

- Bên nhận báo ACK = byte tiếp theo nó cần. Nếu bên gửi không nhận được ACK trong thời gian **RTO** (retransmission timeout, tính theo RTT đo được), nó **gửi lại**.
- Nếu bên nhận thấy lỗ hổng (có gói 5 nhưng thiếu gói 4), nó tiếp tục gửi ACK "vẫn chờ gói 4". Theo RFC 5681, **3 duplicate ACK** liên tiếp là tín hiệu mất gói, bên gửi **fast retransmit** ngay mà không chờ RTO.
- Bên nhận **giữ các gói đến sau** trong buffer và *không giao cho ứng dụng* tới khi lỗ hổng được lấp. Đây là **head-of-line blocking**: một gói mất làm mọi byte sau nó phải chờ, dù chúng đã đến nơi. Trả lời câu hỏi đầu bài: không, chúng chờ.

## Cơ chế TCP 3: flow control và congestion control

Có hai "cái van" giới hạn lượng dữ liệu đang bay (đã gửi, chưa được ACK). RFC 5681: bên gửi không được vượt **min(rwnd, cwnd)**.

- **rwnd** (receive window), **flow control**: bên nhận quảng bá trong mỗi ACK "buffer của tôi còn chỗ cho N byte". Nếu ứng dụng đọc chậm (vd consumer xử lý chậm), rwnd co về 0 và bên gửi dừng. Bảo vệ *máy nhận*.
- **cwnd** (congestion window), **congestion control**: bên gửi tự ước lượng *mạng* chịu được bao nhiêu. Bảo vệ *đường truyền ở giữa*.
  - **Slow start**: bắt đầu nhỏ. RFC 6928 cho phép initial window tới `min(10*MSS, max(2*MSS, 14600))`, khoảng 10 segment ≈ 14.600 byte với MSS 1460 (đây là giới hạn trên, không bắt buộc). Mỗi ACK làm cwnd tăng, nên cwnd xấp xỉ **gấp đôi mỗi RTT**.
  - Khi cwnd vượt **ssthresh**: chuyển sang **congestion avoidance**, chỉ tăng khoảng **1 segment mỗi RTT**.
  - Khi mất gói: giảm mạnh (fast recovery đặt ssthresh = max(FlightSize/2, 2*SMSS)); nếu tới mức timeout thì cwnd tụt về **1 segment** và slow start lại. (Đây là hành vi kiểu Reno trong RFC 5681; thuật toán thực tế như CUBIC, mặc định trên Linux, giảm ít hơn, tuỳ hệ điều hành.)

Hệ quả thực tế: một kết nối mới *không thể* chạy hết băng thông ngay. Response 14 KB đầu tiên về trong 1 RTT, response 1 MB cần nhiều RTT để cwnd lớn lên. Payload nhỏ và tái dùng kết nối "ấm" (cwnd đã lớn) đều giúp giảm độ trễ.

## UDP: không bắt tay, không gửi lại

UDP chỉ thêm port và checksum lên IP. Không handshake (gửi ngay gói đầu), không ACK, không sắp xếp thứ tự, không congestion control. Ứng dụng tự lo phần nào nó cần, hoặc chấp nhận mất. Ranh giới message được giữ nguyên: gửi một datagram 500 byte thì bên kia nhận đúng một datagram 500 byte (còn TCP là stream, không có ranh giới, ứng dụng tự đóng khung message).

| | TCP | UDP |
|---|---|---|
| Thiết lập | Bắt tay, tốn 1 RTT | Không, gửi ngay |
| Tin cậy, thứ tự | Có (ACK, gửi lại, sắp xếp) | Không |
| Đơn vị | Byte stream | Datagram độc lập |
| Kiểm soát tốc độ | rwnd + cwnd | Không có sẵn |
| Header tối thiểu | 20 byte | 8 byte |

## Khi nào dùng cái nào

- **TCP**: khi mất một byte là sai kết quả. HTTP/1.1 và HTTP/2, kết nối database, SSH, gửi file, message broker.
- **UDP**: khi dữ liệu *cũ* là dữ liệu *vô dụng*, hoặc request–response nhỏ không đáng 1 RTT bắt tay. Voice/video call, game realtime (vị trí 100 ms trước không cần gửi lại), DNS query thông thường (xem [[be-005-dns|DNS]]), metrics kiểu fire-and-forget.

### Ghi chú QUIC và HTTP/3

**QUIC** (RFC 9000) chạy trên UDP nhưng tự xây lại độ tin cậy, congestion control và **tích hợp bắt tay TLS** vào bắt tay transport. Nó có nhiều **stream** độc lập trong một kết nối; RFC 9000 nói QUIC không đảm bảo thứ tự giữa các stream, nên mất gói ở stream này không chặn stream khác, xoá head-of-line blocking ở tầng transport. Kết nối được định danh bằng **connection ID** thay vì bộ 4, nên điện thoại đổi từ Wi-Fi sang 4G vẫn giữ kết nối (connection migration). **HTTP/3** (RFC 9114) chính là HTTP chạy trên QUIC.

## Ví dụ chạy được: tự mở một kết nối TCP và UDP

Terminal 1 (server), terminal 2 (client). Trên macOS dùng `nc` có sẵn; trên Linux cú pháp `-l` có thể khác tuỳ bản `nc` (một số bản cần `nc -l -p 9000`).

```bash
# TCP
nc -l 9000                 # terminal 1: listen port 9000
nc 127.0.0.1 9000          # terminal 2: bắt tay xong, gõ chữ rồi Enter, bên kia nhận

# UDP: không có kết nối, gõ là gửi datagram
nc -u -l 9001              # terminal 1
nc -u 127.0.0.1 9001       # terminal 2
```

Tắt server TCP: client biết ngay kết nối bị đóng. Tắt server UDP: client vẫn "gửi", thường không ai báo gì (tuỳ OS và bản `nc`, có khi nhận "connection refused" qua ICMP port unreachable).

Trên Linux, xem các socket bằng `ss` (macOS: `netstat -an -p tcp`):

```bash
ss -tln                         # TCP đang listen, số port dạng số
ss -tan state established       # các kết nối đã bắt tay xong
ss -tan state time-wait | wc -l # đếm socket TIME-WAIT
ss -ti                          # thông tin nội bộ: rtt, cwnd...
```

Output minh hoạ:

```
State   Recv-Q Send-Q  Local Address:Port   Peer Address:Port
ESTAB   0      0       10.0.0.5:5432        10.0.0.7:51834
```

## Tóm tắt để giải thích lại

- TCP = byte stream tin cậy, đúng thứ tự; trả giá bằng 1 RTT bắt tay, head-of-line blocking, slow start.
- Tin cậy nhờ sequence number + ACK + gửi lại (RTO, 3 duplicate ACK).
- rwnd bảo vệ máy nhận, cwnd bảo vệ mạng; gửi tối đa min(rwnd, cwnd).
- UDP = datagram 8 byte header, không gì đảm bảo; hợp với dữ liệu realtime hoặc query nhỏ.
- QUIC = độ tin cậy kiểu TCP dựng trên UDP, stream độc lập, TLS sẵn; nền của HTTP/3.

## Roadmap.sh

> TCP, or Transmission Control Protocol, is a connection-oriented protocol that guarantees reliable, ordered delivery of data between two systems. It establishes a connection before sending data and manages retransmission of lost packets and flow control. Applications that need guaranteed delivery, like file transfers or web traffic, typically rely on TCP.
>
> — roadmap.sh, System Design: TCP

Links của node: [system-design-primer: TCP](https://github.com/donnemartin/system-design-primer#transmission-control-protocol-tcp), [Gaffer on Games: UDP vs TCP](https://gafferongames.com/post/udp_vs_tcp/).
