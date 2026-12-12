---
id: be-020-authentication
domain: be
title: "Authentication: xác minh danh tính, lưu mật khẩu, MFA"
order: 20
section: Authentication
roadmap: https://roadmap.sh/backend
sources:
  - https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html
  - https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html
  - https://pages.nist.gov/800-63-4/sp800-63b.html
  - https://www.rfc-editor.org/rfc/rfc9110.html
  - https://argon2-cffi.readthedocs.io/en/stable/api.html
preQuestions:
  - "Database bị lộ, cột `password` chứa SHA-256 của mật khẩu (không salt). Kẻ tấn công có GPU mất bao lâu để lấy lại phần lớn mật khẩu yếu: vài năm, vài tháng, hay rất nhanh?"
  - "User đã đăng nhập nhưng gọi API xoá đơn hàng của người khác. Server nên trả 401 hay 403?"
---
# Authentication: xác minh danh tính, lưu mật khẩu, MFA

## Hai câu hỏi khác nhau

Mỗi request tới một API phải trả lời hai câu:

1. **Authentication** (xác thực, hay viết tắt **authn**): *bạn là ai?* OWASP định nghĩa là quá trình kiểm tra một người hay hệ thống đúng là người/hệ thống mà họ tự nhận.
2. **Authorization** (phân quyền, **authz**): *bạn có được làm việc này không?* Câu này chỉ trả lời được sau khi đã biết bạn là ai.

HTTP phản ánh đúng sự tách biệt này (RFC 9110):

- **401 Unauthorized**: request "thiếu credential xác thực hợp lệ". Tên gọi gây nhầm, nhưng thực chất là lỗi *authentication*. Server trả 401 phải kèm header `WWW-Authenticate` cho biết cách xác thực.
- **403 Forbidden**: server hiểu request nhưng từ chối; nếu đã gửi credential thì server coi chúng "không đủ để được truy cập". Đây là lỗi *authorization*: biết bạn là ai, nhưng bạn không có quyền.

User đã đăng nhập mà xoá đơn của người khác ⇒ **403**. Không gửi token hay token hết hạn ⇒ **401**.

## Cơ chế: credential → danh tính → trạng thái đăng nhập

Một **credential** là bằng chứng danh tính. NIST chia thành ba loại **factor**:

- *something you know*: mật khẩu, PIN;
- *something you have*: điện thoại có app OTP, security key;
- *something you are*: vân tay, khuôn mặt (biometric).

Sau khi kiểm tra credential một lần lúc đăng nhập, server không muốn đòi mật khẩu ở mọi request. Nó phát cho client một bằng chứng tạm thời, và có hai họ cách làm:

- **Session (stateful)**: server tạo một **session id** ngẫu nhiên, lưu `session_id → user_id` ở server (RAM, Redis, DB), gửi id cho trình duyệt, thường trong cookie. Mỗi request gửi lại id, server tra bảng. Đăng xuất hay khoá tài khoản thì chỉ cần xoá dòng trong bảng. Chi tiết cookie ở [[be-024-cookie-based-auth|bài Cookie-based auth]].
- **Token (thường stateless)**: server ký một token chứa sẵn thông tin (user id, thời hạn) và client gửi nó trong header `Authorization: Bearer ...`. Server chỉ cần kiểm chữ ký, không cần tra bảng, nên dễ scale nhưng khó thu hồi trước hạn. Xem [[be-023-token-authentication|Token authentication]] và [[be-021-jwt|JWT]].

Khi một app khác cần truy cập *thay mặt* user (ví dụ "Đăng nhập bằng Google", app đọc lịch của bạn), đó là bài toán uỷ quyền của [[be-022-oauth|OAuth]], không phải đăng nhập bằng mật khẩu của chính hệ thống bạn.

```mermaid
flowchart TD
  L["POST /login email + password"] --> F["Tìm user theo email"]
  F --> V{"verify password vs hash"}
  V -->|"sai"| E["401 Login failed - thông báo chung"]
  V -->|"đúng"| M{"Bật MFA?"}
  M -->|"có"| O["Đòi factor thứ hai"]
  M -->|"không"| S["Cấp session id hoặc token"]
  O --> S
  S --> R["Request sau: gửi session/token"]
  R --> Z{"Authorization: có quyền?"}
  Z -->|"không"| X["403"]
  Z -->|"có"| OK["200"]
```

## Lưu mật khẩu: vì sao không dùng SHA-256

Server **không bao giờ** lưu mật khẩu gốc, cũng không lưu bản mã hoá (encryption hai chiều giải ngược được nếu lộ key). Nó lưu **hash**: hàm một chiều, từ mật khẩu tính ra hash dễ, từ hash không tính ngược được. Lúc đăng nhập, server hash mật khẩu vừa nhập và so với hash đã lưu.

Nhưng "một chiều" chưa đủ. Kẻ trộm DB không cần đảo ngược hash; họ **đoán**: hash từng mật khẩu trong danh sách phổ biến rồi so. Hàm băm đa dụng như SHA-256 được thiết kế để **nhanh** (tốt cho checksum, xem [[be-039-hashing-algorithms|Hashing algorithms]]), nên GPU thử được số lượng đoán khổng lồ mỗi giây: mật khẩu yếu rơi rất nhanh. Vì vậy password hashing phải dùng hàm **cố tình chậm** và tốn bộ nhớ.

Hai lớp phòng thủ:

1. **Salt**: một giá trị ngẫu nhiên, **riêng cho từng mật khẩu**, trộn vào trước khi hash và lưu cạnh hash (không cần giữ bí mật). Không có salt, hai user cùng mật khẩu `123456` có cùng hash, và kẻ tấn công dùng bảng tra sẵn (rainbow table) hash một lần cho cả triệu tài khoản. Có salt, mỗi tài khoản phải bị đoán riêng, và bảng tra sẵn vô dụng. Các thư viện hiện đại tự sinh và quản lý salt.
2. **Work factor**: tham số làm mỗi lần hash tốn thời gian/RAM. Đăng nhập thật chỉ hash 1 lần nên chậm một chút (tuỳ tham số và phần cứng) không sao; kẻ đoán cần hàng tỉ lần nên chi phí nhân lên khổng lồ.

Khuyến nghị của OWASP Password Storage Cheat Sheet (đọc tháng 12/2026):

| Thuật toán | Khi nào | Cấu hình tối thiểu |
|---|---|---|
| **Argon2id** | lựa chọn ưu tiên | 19 MiB RAM, 2 iterations, parallelism 1 |
| scrypt | khi không có Argon2id | N = 2^17, r = 8, p = 1 |
| bcrypt | hệ thống cũ | work factor ≥ 10; input tối đa 72 byte |
| PBKDF2-HMAC-SHA256 | khi cần chuẩn FIPS-140 (chuẩn mật mã của chính phủ Mỹ, hay bị yêu cầu trong ngân hàng/chính phủ) | 600.000 iterations |

Thêm hai chi tiết: bcrypt chỉ dùng 72 byte đầu của input, nên mật khẩu dài hơn cần xử lý riêng; và **pepper** là một bí mật chung lưu *ngoài* DB (ví dụ trong secret manager), một lớp phòng thủ thêm chứ không thay salt.

### Ví dụ chạy được

```bash
pip install argon2-cffi
```

```python
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError

ph = PasswordHasher()          # mặc định: Argon2id, t=3, m=64 MiB, p=4
h1 = ph.hash("hunter2")
h2 = ph.hash("hunter2")
print(h1)
print(h1 == h2)                # False: mỗi lần một salt mới

ph.verify(h1, "hunter2")       # True
try:
    ph.verify(h1, "hunter3")
except VerifyMismatchError:
    print("sai mật khẩu")

if ph.check_needs_rehash(h1):  # tham số mạnh hơn trước? hash lại lúc login
    pass
```

Output minh hoạ (salt và hash ngẫu nhiên mỗi lần):

```text
$argon2id$v=19$m=65536,t=3,p=4$Zm9vYmFyc2FsdA$7f3k...
False
sai mật khẩu
```

Chuỗi hash tự mang **thuật toán, phiên bản, tham số (m, t, p) và salt**, nên `verify` không cần cột salt riêng, và khi bạn tăng tham số, `check_needs_rehash` cho biết hash cũ cần làm lại (chỉ làm được lúc user đăng nhập, khi có mật khẩu gốc).

## Các chi tiết hay bị làm sai ở form login

- **Thông báo lỗi chung**: trả "Login failed; Invalid user ID or password" cho cả trường hợp sai email lẫn sai mật khẩu. Nói "email không tồn tại" giúp kẻ tấn công dò ra danh sách user (**user enumeration**). Thời gian phản hồi cũng nên tương đương, vì trả lời nhanh hơn khi email không tồn tại (bỏ qua bước hash) cũng làm lộ thông tin.
- **Chính sách mật khẩu** theo NIST SP 800-63B (bản 4): mật khẩu dùng làm factor duy nhất tối thiểu 15 ký tự (8 nếu chỉ dùng kèm MFA); **không** ép quy tắc kiểu "phải có chữ hoa, ký tự đặc biệt"; **không** bắt đổi định kỳ (chỉ bắt đổi khi có dấu hiệu lộ); kiểm tra mật khẩu mới với danh sách mật khẩu phổ biến/đã lộ. OWASP khuyên cho phép độ dài tối đa ít nhất 64 ký tự để dùng passphrase.

## MFA: vì sao factor thứ hai đáng giá

**MFA** (multi-factor authentication) đòi từ hai factor *khác loại* trở lên. Mật khẩu có thể lộ qua phishing, rò rỉ ở site khác (người dùng dùng lại mật khẩu), hay đoán; nhưng kẻ có mật khẩu thường không có điện thoại hay security key của bạn. OWASP gọi MFA là cách phòng thủ tốt nhất trước phần lớn tấn công liên quan mật khẩu, và dẫn phân tích của Microsoft rằng MFA lẽ ra đã chặn 99,9% vụ chiếm tài khoản.

Không phải factor thứ hai nào cũng ngang nhau:

- **OTP qua SMS**: NIST xếp việc dùng mạng điện thoại (PSTN) để xác thực ngoài kênh vào loại *restricted* (bị hạn chế).
- **TOTP** (app sinh mã 6 số): tốt hơn SMS, nhưng người dùng vẫn có thể bị lừa gõ mã vào trang giả. NIST ghi rõ authenticator mà người dùng phải *tự nhập* output thì không được coi là **phishing-resistant**.
- **Passkey / security key (WebAuthn)**: chống phishing vì khoá chỉ trả lời đúng domain đã đăng ký.

## Tóm tắt để giải thích lại

- Authn = bạn là ai (sai ⇒ 401); authz = bạn được làm gì (sai ⇒ 403).
- Đăng nhập xong thì cấp session (stateful, dễ thu hồi) hoặc token (stateless, dễ scale).
- Lưu mật khẩu bằng hàm hash chậm có salt: Argon2id trước, bcrypt cho hệ thống cũ; không dùng SHA-256 trần.
- Thông báo lỗi login chung chung; không ép quy tắc ký tự hay đổi định kỳ.
- MFA chặn phần lớn vụ chiếm tài khoản; passkey/security key chống phishing tốt hơn OTP.

## Roadmap.sh

> API authentication verifies client identity to ensure only authorized access to resources. Common methods include API keys, OAuth 2.0, JWT, and basic auth. It protects data, prevents unauthorized access, enables usage tracking, and provides granular control over API resources.

— roadmap.sh, Backend Developer Roadmap. Links: [Session-based authentication](https://roadmap.sh/guides/session-based-authentication), [Token authentication](https://roadmap.sh/guides/token-authentication)
