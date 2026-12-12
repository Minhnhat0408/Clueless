---
id: be-017-grpc
domain: be
title: "RPC & gRPC: protobuf, HTTP/2 stream và 4 kiểu gọi"
order: 17
section: APIs
roadmap: https://roadmap.sh/backend
sources:
  - https://grpc.io/docs/what-is-grpc/core-concepts/
  - https://github.com/grpc/grpc/blob/master/doc/PROTOCOL-HTTP2.md
  - https://github.com/grpc/grpc/blob/master/doc/PROTOCOL-WEB.md
  - https://grpc.io/docs/guides/deadlines/
  - https://grpc.io/docs/guides/status-codes/
  - https://protobuf.dev/programming-guides/encoding/
  - https://protobuf.dev/programming-guides/proto3/
  - https://www.rfc-editor.org/rfc/rfc9113.html
  - https://github.com/grpc/grpc-web
preQuestions:
  - "Gửi object `{\"id\":150}` bằng JSON tốn 10 byte. Gửi cùng dữ liệu đó bằng protobuf tốn khoảng bao nhiêu byte: 3, 10 hay 20?"
  - "Một client gRPC gọi server mà không đặt deadline, server bị treo. Client sẽ chờ bao lâu: 30 giây mặc định, 60 giây, hay có thể mãi mãi?"
---
# RPC & gRPC: protobuf, HTTP/2 stream và 4 kiểu gọi

## Vấn đề: gọi hàm ở máy khác

Trong một service bạn gọi `userRepo.get(150)`: tham số nằm trong RAM, kết quả trả về ngay. Khi hệ thống tách thành nhiều service, hàm đó nằm ở *máy khác*. Muốn gọi nó, phải: biến tham số thành byte (**serialize**), gửi qua mạng, bên kia đọc byte thành object (**deserialize**), chạy hàm, rồi làm ngược lại với kết quả.

**RPC** (Remote Procedure Call) là ý tưởng che hết những bước đó sau một lời gọi hàm bình thường. Bạn gọi `client.GetUser(req)` trên một **stub** (object sinh tự động, có cùng chữ ký với hàm ở server), stub lo phần mạng.

**gRPC** là một framework RPC dựng trên hai thứ: **Protocol Buffers** (protobuf) để mô tả và mã hoá dữ liệu, và **HTTP/2** để vận chuyển. So với REST + JSON ([[be-016-rest|bài REST]]), khác biệt nằm ở cả hai lớp này.

## Protobuf: hợp đồng viết trước, byte gọn sau

Protobuf là một **IDL** (Interface Definition Language): bạn mô tả dữ liệu và service trong file `.proto`, rồi công cụ `protoc` sinh code client lẫn server cho nhiều ngôn ngữ.

```protobuf
syntax = "proto3";

service UserService {
  rpc GetUser (GetUserRequest) returns (User);
}

message GetUserRequest {
  int32 id = 1;      // "1" là field number, không phải giá trị
}

message User {
  int32 id = 1;
  string name = 2;
}
```

Con số `= 1`, `= 2` là **field number**: trên dây, field được nhận diện bằng số này chứ *không* bằng tên. Vì vậy tài liệu protobuf yêu cầu field number **không được đổi** khi message đã được dùng.

### Mã hoá một message, từng byte

Với `GetUserRequest { id: 150 }`, protobuf ghi ra đúng **3 byte**: `08 96 01`.

1. **Tag** = `(field_number << 3) | wire_type`. Field 1, kiểu `int32` dùng wire type 0 (**VARINT**) ⇒ `(1 << 3) | 0 = 8` ⇒ byte `08`.
2. **Giá trị 150** ghi bằng **varint**: mỗi byte dùng 7 bit cho dữ liệu, bit cao nhất (MSB) là **continuation bit**, bằng 1 nghĩa là "còn byte nữa".
   - 150 = `1001 0110` (8 bit), không vừa 7 bit, nên tách thành nhóm 7 bit thấp `001 0110` và phần còn lại `1`.
   - Nhóm thấp đi trước (little-endian), kèm MSB = 1: `1001 0110` = `0x96`.
   - Nhóm sau, MSB = 0 vì là byte cuối: `0000 0001` = `0x01`.
   - Giải mã: bỏ MSB, ghép ngược: `1` + `0010110` = `10010110` = 128 + 16 + 4 + 2 = 150.

JSON `{"id":150}` cần 10 byte text và cả chữ `"id"`; protobuf chỉ 3 byte vì không gửi tên field và số nhỏ thì varint ngắn. Field number 1–15 tốn 1 byte tag, 16–2047 tốn 2 byte, nên field hay dùng nên được đánh số nhỏ.

Bạn tự chạy được (Python, không cần thư viện):

```python
def varint(n):
    out = []
    while True:
        b, n = n & 0x7F, n >> 7
        out.append(b | 0x80 if n else b)
        if not n:
            return " ".join(f"{x:02x}" for x in out)

print(varint(150))   # 96 01
print(varint(300))   # ac 02
print(hex((1 << 3) | 0))  # 0x8 -> tag của field 1, wire type VARINT
```

**Tương thích phiên bản**: khi server thêm field 3 mà client cũ chưa biết, client cũ coi nó là *unknown field* và bỏ qua khi đọc. Field bị thiếu thì đọc ra giá trị mặc định (0, chuỗi rỗng, false). Nhờ vậy hai bên có thể nâng cấp lệch nhau, miễn là không đổi hay tái dùng field number.

## HTTP/2: mỗi lời gọi là một stream

HTTP/2 (RFC 9113) cho phép nhiều request chạy song song trên **một** kết nối TCP. Đơn vị là **stream**: "một chuỗi frame hai chiều, độc lập" giữa client và server trong cùng kết nối. Mỗi frame có header cố định 9 byte, trong đó có stream id; stream do client mở mang số lẻ (1, 3, 5…). Nhờ stream id, frame của nhiều lời gọi xen kẽ nhau mà không lẫn.

gRPC ánh xạ **một lời gọi = một stream**:

- Header request: `:method POST`, `:path /UserService/GetUser`, `content-type: application/grpc`, `te: trailers`, và tuỳ chọn `grpc-timeout` (ví dụ `500m` = 500 millisecond).
- Body: mỗi message protobuf được bọc trong **Length-Prefixed-Message**: 1 byte cờ nén + 4 byte độ dài (big-endian) + message. Với message trên: `00 | 00 00 00 03 | 08 96 01`.
- Kết quả cuối cùng nằm trong **trailers** (header gửi *sau* body): `grpc-status` và `grpc-message`. Spec yêu cầu status luôn nằm trong trailers, kể cả khi thành công (`grpc-status: 0`).

```mermaid
sequenceDiagram
  participant C as Client stub
  participant S as Server
  C->>S: HEADERS stream 1 - POST /UserService/GetUser, grpc-timeout 500m
  C->>S: DATA stream 1 - 00 00000003 089601
  S->>C: HEADERS stream 1 - status 200, content-type application/grpc
  S->>C: DATA stream 1 - User message
  S->>C: TRAILERS stream 1 - grpc-status 0
```

Lưu ý: HTTP/2 hết head-of-line blocking ở tầng HTTP, nhưng RFC 9113 ghi rõ head-of-line blocking của **TCP** vẫn còn: mất một gói TCP thì mọi stream trên kết nối đều chờ.

## Bốn kiểu gọi

Vì stream là hai chiều và chứa được nhiều message, gRPC có 4 kiểu method:

| Kiểu | Khai báo | Ví dụ dùng |
|---|---|---|
| Unary | `rpc Get(Req) returns (Res)` | lấy một user |
| Server streaming | `rpc List(Req) returns (stream Res)` | trả kết quả lớn từng phần |
| Client streaming | `rpc Upload(stream Req) returns (Res)` | gửi nhiều chunk, nhận một tổng kết |
| Bidirectional | `rpc Chat(stream Req) returns (stream Res)` | hai bên đọc/ghi độc lập |

Trong bidirectional, hai chiều là hai luồng độc lập; thứ tự message *trong* mỗi chiều được giữ nguyên.

## Deadline và cancel

Theo tài liệu gRPC, **mặc định gRPC không đặt deadline**: client có thể chờ "gần như mãi mãi". Luôn đặt deadline thực tế ở client. Hết hạn thì client nhận `DEADLINE_EXCEEDED` (mã 4), còn server tự huỷ lời gọi (`CANCELLED`), nhưng chính code server phải dừng việc đang làm, ví dụ kiểm tra định kỳ xem lời gọi đã bị huỷ chưa. Cancel không rollback những gì đã làm.

Deadline được gửi dưới dạng *timeout còn lại* (`grpc-timeout`) chứ không phải giờ tuyệt đối, để tránh lệch đồng hồ giữa máy. Một số ngôn ngữ (Java, Go) tự **lan truyền** deadline từ request đến sang request đi; ngôn ngữ khác phải bật tay. Nhờ vậy chuỗi A → B → C không làm việc thừa sau khi A đã bỏ cuộc.

## Vì sao trình duyệt không gọi gRPC trực tiếp

JavaScript trong trình duyệt không điều khiển được frame HTTP/2, và tài liệu gRPC ghi rằng HTTP/2 framing "không, và sẽ không bao giờ" được trình duyệt mở trực tiếp. Giải pháp là **gRPC-Web**: một giao thức khác một chút, đặt trailers vào *body* (đánh dấu bằng bit cao nhất của byte cờ), và cần một **proxy** (mặc định Envoy) dịch sang gRPC thật. gRPC-Web hiện hỗ trợ unary và server streaming (chỉ ở chế độ `grpcwebtext`); client streaming và bidirectional **chưa** được hỗ trợ.

## Khi nào dùng, khi nào không

- **Hợp**: service-to-service nội bộ, cần hợp đồng chặt, nhiều ngôn ngữ, payload nhỏ và nhiều lời gọi, cần streaming.
- **Kém hợp**: API công khai cho trình duyệt hay bên thứ ba (cần proxy, khó thử bằng `curl`, byte nhị phân không đọc được bằng mắt), hoặc nơi cache HTTP theo URL quan trọng (mọi lời gọi gRPC đều là POST).
- REST + JSON dễ debug, dễ cache, ai cũng gọi được; gRPC đổi lại tốc độ và hợp đồng bằng công cụ chuyên dụng.

Thử nhanh khi server bật reflection (output minh hoạ):

```bash
grpcurl -plaintext -d '{"id": 150}' localhost:50051 UserService/GetUser
# { "id": 150, "name": "An" }
```

## Tóm tắt để giải thích lại

- RPC che việc serialize + gửi mạng sau một lời gọi hàm trên stub.
- Protobuf gửi field number + varint thay vì tên field + text: `id=150` chỉ 3 byte `08 96 01`.
- Một lời gọi gRPC = một HTTP/2 stream, POST tới `/Service/Method`, status nằm trong trailers.
- 4 kiểu: unary, server streaming, client streaming, bidirectional.
- Không có deadline mặc định: luôn tự đặt. Trình duyệt cần gRPC-Web + proxy.

## Roadmap.sh

> gRPC is a high-performance, open-source RPC (Remote Procedure Call) framework. Allows programs to execute procedures on remote computers like local functions. Developers don't need to handle remote interaction details, and client/server can use different programming languages.

— roadmap.sh, Backend Developer Roadmap. Links: [grpc.io](https://grpc.io/), [system-design-primer: RPC](https://github.com/donnemartin/system-design-primer#remote-procedure-call-rpc)
