---
id: be-02-clustered-index
domain: be
title: "Clustered vs secondary index: dữ liệu thật nằm ở đâu"
order: 114
section: "Scaling Databases"
roadmap: https://roadmap.sh/backend
sources:
  - https://dev.mysql.com/doc/refman/8.4/en/innodb-index-types.html
  - https://dev.mysql.com/doc/refman/8.4/en/innodb-physical-structure.html
  - https://dev.mysql.com/doc/refman/8.4/en/index-page-merge-threshold.html
  - https://dev.mysql.com/doc/refman/8.4/en/miscellaneous-functions.html
  - https://www.postgresql.org/docs/18/storage-page-layout.html
  - https://www.postgresql.org/docs/18/indexes-index-only-scans.html
  - https://www.postgresql.org/docs/18/storage-hot.html
  - https://www.postgresql.org/docs/18/mvcc-intro.html
  - https://www.postgresql.org/docs/18/sql-cluster.html
  - https://www.postgresql.org/docs/19/sql-cluster.html
  - https://www.postgresql.org/docs/18/functions-uuid.html
  - https://www.rfc-editor.org/rfc/rfc9562.html
  - https://use-the-index-luke.com/sql/clustering/index-organized-clustered-index
preQuestions:
  - "Bảng MySQL InnoDB không khai báo PRIMARY KEY, cũng không có UNIQUE index nào. Theo bạn các dòng được sắp xếp trên đĩa theo thứ tự gì?"
  - "Đổi khoá chính của bảng `orders` từ `BIGINT AUTO_INCREMENT` sang UUID ngẫu nhiên (v4). INSERT nhanh lên, chậm đi hay như cũ? Ở MySQL và PostgreSQL có giống nhau không?"
---
# Clustered vs secondary index: dữ liệu thật nằm ở đâu

Ở [[be-01-database-indexes|bài 1]] ta đã có cây B+tree. Nhắc lại nhanh ba từ sẽ dùng suốt bài này:

- **Page**: khối dữ liệu cố định mà database đọc/ghi một lần. InnoDB mặc định 16 KB, PostgreSQL 8 KB.
- **Node**: một page trong cây. Root là node trên cùng, internal node chỉ chứa key để chỉ đường.
- **Leaf**: tầng node cuối cùng, nơi chứa "thứ thật sự cần tìm".

Câu hỏi của bài này nằm đúng ở chữ "thứ thật sự cần tìm": **leaf chứa cả dòng dữ liệu, hay chỉ chứa một con trỏ tới dòng?** Câu trả lời khác nhau giữa MySQL InnoDB và PostgreSQL, và nó giải thích vì sao cùng một schema lại chạy nhanh chậm khác nhau.

## InnoDB: bảng *chính là* một cây B+tree

Trong InnoDB không có "vùng chứa bảng" nào tách khỏi index. Bảng được lưu thành một cây B+tree sắp theo **primary key**, và **leaf của cây đó chứa toàn bộ dòng** (mọi cột). Cây này gọi là **clustered index**: "clustered" vì các dòng có PK gần nhau nằm cạnh nhau trong cùng page.

Hệ quả: mỗi bảng InnoDB có **đúng một** clustered index, vì dòng dữ liệu chỉ có thể nằm ở một chỗ. InnoDB chọn nó theo thứ tự:

1. Có `PRIMARY KEY` → dùng PK.
2. Không có PK → dùng **`UNIQUE` index đầu tiên mà mọi cột đều `NOT NULL`**.
3. Không có cả hai → InnoDB tự tạo index ẩn `GEN_CLUST_INDEX` trên một **row ID 6 byte tăng dần**, nên các dòng nằm theo thứ tự insert. Bạn không query được cột này, nhưng nó vẫn ở đó.

Mọi index khác bạn tạo (`CREATE INDEX idx_email ...`) là **secondary index**. Leaf của secondary index **không** chứa dòng, cũng không chứa địa chỉ vật lý. Nó chứa giá trị cột được index **cộng với giá trị primary key**.

Vì sao lại lưu PK chứ không lưu địa chỉ page? Vì trong clustered index, dòng **di chuyển**: page bị tách, gộp, dòng bị dời sang page khác để giữ thứ tự. Nếu secondary index lưu địa chỉ page thì mỗi lần dời phải sửa mọi secondary index. Lưu PK thì địa chỉ "logic" không bao giờ đổi.

Cái giá: tìm theo secondary index phải **đi hai cây**. Ví dụ `WHERE email = 'an@x.vn'`:

1. Đi từ root xuống leaf của `idx_email` → được `id = 42`.
2. Đi từ root xuống leaf của clustered index với `id = 42` → được cả dòng.

Mỗi lượt là vài lần đọc page (bài 1: cây thường chỉ khoảng 3–5 tầng, tuỳ kích thước bảng và độ dài key). Tra theo PK thì chỉ cần lượt 2, nên **tìm theo PK là đường nhanh nhất** trong InnoDB.

## PostgreSQL: heap + con trỏ TID

PostgreSQL làm ngược lại. Dữ liệu bảng nằm trong **heap**: một dãy page **không sắp theo key nào cả**. Dòng mới được đặt vào page nào còn chỗ.

Mỗi dòng có địa chỉ vật lý gọi là **TID** (còn gọi là `ctid`), gồm **số page + số thứ tự item trong page**, ví dụ `(42,3)`. Mọi index, kể cả index của primary key, đều nằm **tách riêng** khỏi heap và leaf của nó lưu `key → TID`. Tài liệu PostgreSQL nói thẳng: **mọi index trong PostgreSQL đều là secondary index**. PK chỉ là một B-tree unique bình thường, không quyết định dòng nằm đâu.

Tìm `WHERE email = 'an@x.vn'`:

1. Đi cây index `email` → được TID `(42,3)`.
2. Đọc thẳng heap page 42, item 3 → được dòng. Không phải đi cây thứ hai.

Nhưng bước 2 là **random access**: các entry khớp điều kiện nằm sát nhau trong index, còn dòng tương ứng có thể rải khắp heap. Thêm nữa, PostgreSQL dùng **MVCC**: giữ nhiều phiên bản của một dòng, mỗi transaction chỉ thấy phiên bản hợp với nó. Thông tin **visibility** (transaction hiện tại có được thấy phiên bản này không) chỉ nằm ở heap, không nằm trong index. Vì vậy một index scan thường vẫn phải chạm heap.

```mermaid
flowchart LR
  subgraph InnoDB
    S1["idx_email leaf: email → id 42"] --> C1["clustered index tra id 42"]
    C1 --> R1["clustered leaf: cả dòng"]
  end
  subgraph PostgreSQL
    S2["idx_email leaf: email → TID 42,3"] --> H2["heap page 42, item 3: cả dòng"]
  end
```

| | InnoDB | PostgreSQL |
|---|---|---|
| Dòng nằm ở | leaf của clustered index (theo PK) | heap, không sắp xếp |
| Leaf secondary index lưu | cột index + **PK** | cột index + **TID** |
| Tra qua secondary | 2 lần đi cây | 1 lần đi cây + 1 lần đọc heap |
| UPDATE / dòng đổi chỗ | secondary index không đổi khi dòng bị dời (page split) | UPDATE tạo phiên bản mới (TID mới): mọi index thêm entry, trừ HOT update ([[be-04-index-cost-explain|bài 4]]) |

### Lệnh `CLUSTER` của PostgreSQL không phải clustered index

`CLUSTER orders USING orders_created_at_idx;` ghi lại heap theo thứ tự của index đó **một lần**. Các dòng insert/update sau đó **không** được giữ theo thứ tự, muốn giữ phải chạy lại định kỳ (và lệnh khoá `ACCESS EXCLUSIVE`, chặn cả đọc lẫn ghi trong lúc chạy).

## UUIDv4 làm khoá chính: vì sao InnoDB đau

Với InnoDB, khoá chính quyết định **dòng mới được ghi vào page nào**.

- **PK tăng dần** (`AUTO_INCREMENT`): dòng mới luôn rơi vào leaf ngoài cùng bên phải. Page đầy thì mở page mới bên cạnh. Tài liệu MySQL: insert tuần tự cho page đầy khoảng **15/16** (InnoDB chừa 1/16 cho update sau này). Các page "nóng" chỉ là vài page cuối, luôn nằm trong buffer pool (vùng RAM cache page).
- **PK ngẫu nhiên** (UUIDv4 do ứng dụng sinh, 122 bit ngẫu nhiên): mỗi dòng mới rơi vào **một leaf bất kỳ** của cây. Hệ quả:
  - Page đích phải được đọc vào buffer pool. Bảng lớn hơn RAM thì nhiều lần insert là một lần đọc đĩa.
  - Leaf giữa cây đã đầy thì phải **page split**: tách thành hai page, mỗi page nửa đầy, và cập nhật node cha.
  - Tài liệu MySQL: insert ngẫu nhiên cho page đầy **từ 1/2 đến 15/16**. Cùng số dòng nhưng tốn nhiều page hơn, cache kém hiệu quả hơn.
  - Buffer pool liên tục phải đẩy page này ra để nạp page khác, và page bị sửa rải rác thì phải ghi xuống đĩa rải rác.

Chưa hết: **mọi secondary index đều mang theo PK**. PK `BIGINT` là 8 byte, UUID lưu dạng nhị phân là 16 byte, lưu dạng chuỗi `CHAR(36)` còn to hơn. Bảng có 5 secondary index thì 5 cây đều phình theo.

Cách chữa: dùng id **tăng theo thời gian**. **UUIDv7** (RFC 9562) đặt Unix timestamp mili-giây vào 48 bit đầu, phần còn lại ngẫu nhiên. Các giá trị liên tiếp gần nhau, nên insert lại dồn về cuối cây. ULID có cùng ý tưởng. PostgreSQL 18 có sẵn hàm `uuidv7()`. Lưu ý `UUID()` của MySQL sinh UUID **version 1** (dựa trên thời gian), và `UUID_TO_BIN(uuid, 1)` đảo các phần thời gian lên đầu để index hiệu quả hơn. Cách đảo này chỉ có ích với UUID v1.

**PostgreSQL thì sao?** Heap không sắp theo key, nên PK ngẫu nhiên **không** làm xáo trộn chỗ đặt dòng. Nhưng B-tree của PK (và mọi index khác trên cột UUID) vẫn nhận insert ngẫu nhiên: vẫn split, vẫn tốn cache, chỉ là không kéo theo cả dòng dữ liệu.

## Chọn khoá chính

- **Ngắn**: vì nó được chép vào mọi secondary index (InnoDB).
- **Ổn định, không bao giờ update**: đổi PK trong InnoDB nghĩa là dời dòng sang chỗ khác trong cây và sửa mọi secondary index trỏ tới nó.
- **Tăng dần**: `BIGINT AUTO_INCREMENT`/`IDENTITY`, hoặc UUIDv7 nếu cần id sinh phía client hay không đoán được số lượng.

Lý do cần UUID (id công khai, ghép dữ liệu nhiều nơi) vẫn hợp lệ. Chỉ cần chọn loại có thứ tự thời gian.

## Ví dụ

```sql
-- MySQL InnoDB
CREATE TABLE users (
  id    BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, -- clustered index
  email VARCHAR(255) NOT NULL,
  name  VARCHAR(100),
  INDEX idx_email (email)        -- leaf: (email, id)
);
SELECT name FROM users WHERE email = 'an@x.vn';
-- idx_email -> id -> clustered index -> name: 2 lần đi cây

-- PostgreSQL: xem địa chỉ vật lý của dòng
SELECT ctid, id, email FROM users WHERE id = 42;
-- ví dụ minh hoạ: ctid = (0,3) nghĩa là page 0, item thứ 3
```

Câu `SELECT name` ở trên phải đi cây thứ hai chỉ vì cần `name`. Nếu index đã chứa sẵn mọi cột query cần thì bỏ được bước đó. Đó là **covering index**, xem [[be-03-composite-covering-index|bài 3]].
