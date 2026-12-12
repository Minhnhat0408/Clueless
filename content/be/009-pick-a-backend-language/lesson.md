---
id: be-009-pick-a-backend-language
domain: be
title: "Chọn ngôn ngữ backend: runtime, concurrency, ecosystem"
order: 9
section: Pick a Backend Language
roadmap: https://roadmap.sh/backend
sources:
  - https://nodejs.org/en/learn/asynchronous-work/dont-block-the-event-loop
  - https://docs.libuv.org/en/v1.x/threadpool.html
  - https://go.dev/doc/effective_go
  - https://go.dev/doc/faq
  - https://docs.python.org/3/glossary.html
  - https://docs.oracle.com/en/java/javase/21/core/virtual-threads.html
  - https://docs.oracle.com/en/java/javase/21/vm/java-virtual-machine-technology-overview.html
preQuestions:
  - "Một API Node.js có một endpoint chạy vòng lặp tính toán mất 2 giây. Trong 2 giây đó, các request khác tới server (kể cả endpoint chỉ trả `ok`) sẽ được trả lời bình thường hay phải chờ?"
  - "Server Python (CPython bản thường) chạy 8 thread trên máy 8 core, cả 8 đều làm tính toán thuần CPU. Nó dùng được khoảng 8 core hay khoảng 1 core?"
---
# Chọn ngôn ngữ backend: runtime, concurrency, ecosystem

## Vấn đề: "ngôn ngữ nào nhanh nhất" là câu hỏi sai

Mọi ngôn ngữ phổ biến (JavaScript/Node.js, Python, Go, Java, C#, PHP, Ruby, Rust) đều đang chạy backend production cỡ lớn. Thứ khác nhau không phải "mạnh hay yếu" mà là **cách chúng chạy code** và **cách chúng xử lý nhiều request cùng lúc**. Hiểu hai điều này thì bạn dự đoán được một service sẽ nghẽn ở đâu, thay vì tin vào bảng xếp hạng.

Một backend điển hình phần lớn thời gian **chờ I/O**: chờ database, chờ HTTP gọi sang service khác, chờ đĩa. Code tính toán thật thường ít. Vì vậy câu hỏi quan trọng nhất thường là: *trong lúc một request đang chờ, runtime làm gì với các request khác?*

## Trục 1: runtime model, code được chạy thế nào

- **Biên dịch trước ra mã máy (ahead-of-time)**: Go được compile thẳng ra native code; theo Go FAQ, binary mặc định link tĩnh và mang theo **runtime** của Go (garbage collector, scheduler cho goroutine), nhưng không có virtual machine. Deploy = copy một file.
- **Bytecode + VM có JIT/adaptive compiler**: Java (JVM), C# (.NET). Code được dịch ra bytecode, VM chạy nó; HotSpot JVM ban đầu dùng interpreter (.NET thì JIT ngay từ đầu, theo tầng), đo xem đoạn nào "nóng" rồi compile riêng đoạn đó sang mã máy. Hệ quả: khởi động và "làm nóng" chậm hơn, nhưng chạy lâu thì nhanh.
- **Thông dịch (interpreter)**: CPython compile source sang bytecode rồi thông dịch từng lệnh; Ruby, PHP tương tự về cơ bản. Tốc độ CPU thuần thường thấp hơn, đổi lại vòng lặp sửa–chạy nhanh. (Mỗi ngôn ngữ này đều có bản hoặc tuỳ chọn có JIT, như PyPy, Ruby YJIT, PHP OPcache JIT; tuỳ phiên bản/cấu hình.)
- **Bộ nhớ**: Go, Java, C#, Python, JS, Ruby, PHP đều có **garbage collector** (GC), nghĩa là có thể có khoảng dừng hoặc tốn CPU cho GC. Rust quản lý bộ nhớ lúc compile qua ownership, không cần GC, đổi lại học khó hơn.

## Trục 2: concurrency model, nhiều request cùng lúc

```mermaid
flowchart LR
  subgraph EL["Event loop: Node.js"]
    L["1 thread chạy JS"] --> P["Worker pool cho fs, dns, crypto"]
  end
  subgraph TH["Thread per request: Java, C#"]
    T1["request A: thread 1"]
    T2["request B: thread 2"]
  end
  subgraph GR["Goroutine và virtual thread"]
    G["hàng nghìn tác vụ nhẹ"] --> O["vài OS thread"]
  end
```

**Event loop (Node.js).** Toàn bộ JavaScript chạy trên **một thread** event loop. Khi gặp I/O, Node đăng ký callback rồi chuyển sang request khác; một số API (`fs`, `dns.lookup`, một phần `crypto`, `zlib`) được đẩy sang **worker pool** của libuv, mặc định **4 thread** (`UV_THREADPOOL_SIZE`). Điểm mạnh: hàng nghìn kết nối đang chờ I/O mà tốn rất ít tài nguyên. Điểm yếu: một callback tính toán lâu **chặn mọi client**, vì không có thread JS thứ hai để phục vụ họ. Đó là câu trả lời cho pre-question 1: request `ok` cũng phải chờ 2 giây.

**Thread per request (Java, C# kiểu truyền thống).** Mỗi request một **OS thread**; code viết kiểu đồng bộ, dễ đọc. Thread của OS tốn bộ nhớ stack và bị giới hạn số lượng, nên server có hàng chục nghìn kết nối chờ đồng thời sẽ cạn thread. Java 21 thêm **virtual thread**: thread nhẹ do JVM lập lịch, khi gặp blocking I/O nó "nhả" OS thread (carrier) cho virtual thread khác. Tài liệu Oracle nhấn mạnh: virtual thread **không chạy nhanh hơn**, nó cho **scale** (throughput), không giảm latency.

**Goroutine (Go).** Effective Go: goroutine là hàm chạy đồng thời, rẻ "chỉ hơn việc cấp phát stack một chút", được **ghép (multiplex) lên nhiều OS thread**; một goroutine bị block chờ I/O thì các goroutine khác vẫn chạy. Bạn viết code đồng bộ dễ đọc như thread-per-request, nhưng chi phí gần với event loop, và tính toán CPU dùng được nhiều core.

**GIL (CPython).** CPython có **global interpreter lock**: tại một thời điểm chỉ **một thread chạy Python bytecode**. GIL được nhả khi làm I/O, nên thread vẫn hữu ích cho việc chờ mạng; nhưng 8 thread tính toán thuần CPU thì thực tế chỉ dùng khoảng một core (pre-question 2). Cách thường dùng: nhiều **process** (mỗi process một GIL), hoặc async (`asyncio`, mô hình event loop). Từ Python 3.13 có bản build **free-threaded** (`--disable-gil`), là cấu hình riêng, không phải mặc định.

## Trục 3: ecosystem và con người

Runtime chỉ là một phần. Những tiêu chí thường quyết định thật sự:

- **Thư viện cho đúng việc của bạn**: driver database, SDK cloud, thư viện ML (Python mạnh), framework web trưởng thành.
- **Đội ngũ**: team đang giỏi gì, tuyển người dễ không. Code ai cũng đọc được quan trọng hơn vài phần trăm tốc độ.
- **Vận hành**: kích thước image, thời gian khởi động (quan trọng với serverless, autoscale), lượng RAM mỗi instance.
- **Kiểu dữ liệu**: static typing (Go, Java, C#, Rust, TypeScript) bắt lỗi lúc compile; dynamic (Python, Ruby, PHP, JS) linh hoạt hơn, thường bù bằng type hint và test.

## Cách chọn, không cần bảng xếp hạng

| Tình huống | Điều nên ưu tiên |
|---|---|
| Nhiều kết nối, chủ yếu chờ I/O (API gateway, chat) | Event loop, goroutine hoặc virtual thread |
| Tính toán CPU nặng trong request | Runtime dùng được nhiều core (Go, JVM, Rust); tránh chặn event loop |
| Cần thư viện ML/data | Python, tách phần nặng ra service riêng nếu cần |
| Team nhỏ, ra sản phẩm nhanh | Ngôn ngữ team đã thạo và framework đầy đủ |

Ví dụ chạy thử để thấy event loop bị chặn (Node.js):

```js
// server.js: chạy `node server.js`, rồi mở /slow và /ok gần như cùng lúc
const http = require('http');
http.createServer((req, res) => {
  if (req.url === '/slow') {
    const end = Date.now() + 2000;
    while (Date.now() < end) {}          // chiếm event loop 2 giây
  }
  res.end('ok\n');
}).listen(3000);
```

`curl localhost:3000/ok` gọi ngay sau `/slow` cũng phải chờ tới khi `/slow` xong.

Tóm lại: hỏi ba câu. Runtime chạy code thế nào? Trong lúc chờ I/O, nó phục vụ request khác bằng gì? Ecosystem và team của bạn mạnh ở đâu? Phần còn lại của lộ trình (Git ở [[be-010-version-control-systems|bài tiếp]]) dùng chung cho mọi ngôn ngữ.

## Roadmap.sh

> Web development divides into Frontend (HTML, CSS, JavaScript) and Backend Development. Backend uses server-side languages like Python, Java, or Node.js, complemented by databases, frameworks, and web servers for website functionality. Choose a language based on project needs and preferences.
>
> — roadmap.sh/backend, node "Pick a Backend Language"

Links: https://roadmap.sh/golang · https://roadmap.sh/python · https://roadmap.sh/java · https://roadmap.sh/javascript · https://roadmap.sh/rust · https://roadmap.sh/php · https://roadmap.sh/ruby
