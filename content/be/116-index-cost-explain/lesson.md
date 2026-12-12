---
id: be-04-index-cost-explain
domain: be
title: "Cái giá của index & đọc EXPLAIN"
order: 116
section: "Scaling Databases"
roadmap: https://roadmap.sh/backend
sources:
  - https://www.postgresql.org/docs/18/using-explain.html
  - https://www.postgresql.org/docs/18/sql-explain.html
  - https://www.postgresql.org/docs/18/btree.html
  - https://www.postgresql.org/docs/current/planner-stats.html
  - https://www.postgresql.org/docs/18/storage-hot.html
  - https://www.postgresql.org/docs/current/indexes-index-only-scans.html
  - https://www.postgresql.org/docs/current/indexes-expressional.html
  - https://www.postgresql.org/docs/current/indexes-types.html
  - https://www.postgresql.org/docs/current/monitoring-stats.html
  - https://www.postgresql.org/docs/release/18.0/
  - https://dev.mysql.com/doc/refman/8.4/en/explain-output.html
  - https://dev.mysql.com/doc/refman/8.4/en/innodb-change-buffer.html
  - https://dev.mysql.com/doc/refman/8.4/en/innodb-multi-versioning.html
  - https://dev.mysql.com/doc/refman/8.4/en/type-conversion.html
  - https://dev.mysql.com/doc/refman/8.4/en/sys-schema-unused-indexes.html
  - https://use-the-index-luke.com/sql/dml/insert
preQuestions:
  - "Bảng `orders` có 6 index. Một `UPDATE` chỉ đổi cột `note` (không nằm trong index nào). PostgreSQL có phải ghi vào index nào không?"
  - "Bạn chạy `EXPLAIN ANALYZE DELETE FROM orders WHERE id = 1` để xem plan. Dòng đó có bị xoá thật không?"
---
# Cái giá của index & đọc EXPLAIN

Hai câu hỏi: **index tốn gì**, và **làm sao biết database có dùng index**.

Nhắc nhanh từ [[be-01-database-indexes|bài 1]]: **page** là khối dữ liệu cố định mà database đọc/ghi một lần (8 KB ở PostgreSQL, mặc định 16 KB ở InnoDB). Index B-tree là một cây page: **root** ở trên, **leaf** ở đáy chứa key đã sắp xếp. Tìm một key = đi từ root xuống leaf, vài lần đọc page.

## 1. Mỗi lần ghi, index cũng phải ghi theo

Index là **bản sao có sắp xếp** của một vài cột. Bảng có 6 index thì mỗi dòng nằm ở 7 chỗ (bảng + 6 cây):

- **`INSERT`**: ghi dòng vào bảng (PostgreSQL: tìm page heap còn chỗ; InnoDB: bảng cũng là một cây, xem bài 2), rồi với **từng** index phải đi từ root xuống đúng leaf để chèn key đúng vị trí sắp xếp.
- **`DELETE`**: PostgreSQL chỉ đánh dấu dòng đã chết trong bảng; entry index được VACUUM dọn sau. InnoDB đánh dấu xoá entry rồi purge dọn sau. Không tốn ngay nhưng để lại rác phải dọn.
- **`UPDATE`**: InnoDB đánh dấu xoá entry cũ và chèn entry mới ở các secondary index có cột bị đổi. PostgreSQL tạo phiên bản dòng mới, nên trừ khi là HOT update (dưới đây), **mọi** index đều nhận entry mới, kể cả index không chứa cột bị đổi.

**Page split**: leaf cần chèn đã đầy thì bị tách làm hai page, node cha phải thêm một con trỏ, có thể lan tới root. Mỗi lần tách là thêm I/O (vì sao PK ngẫu nhiên làm split tệ hơn: [[be-02-clustered-index|bài 2]]).

Thêm ba chi phí ngầm:
- **Dung lượng**: mỗi index là một cây riêng trên đĩa.
- **Buffer cache**: RAM giữ page "nóng" bị chia cho bảng lẫn mọi index; index thừa đẩy page hữu ích ra khỏi cache.
- **WAL / redo log**: mọi thay đổi page được ghi nhật ký trước (cho crash recovery và replication). Sửa index cũng sinh log, và replica cũng phải áp lại.

### Hai cơ chế giảm bớt chi phí

**HOT update (PostgreSQL).** Như trên, update thường làm mọi index nhận entry mới. Ngoại lệ là **HOT update**:

- Điều kiện: `UPDATE` **không đổi cột nào được index**, và **page chứa dòng cũ còn đủ chỗ** cho phiên bản mới.
- Khi đó không cần entry index mới: index vẫn trỏ vào vị trí cũ và được chuyển tiếp. Vậy đổi `note` thường không chạm index nào; nhưng nếu page đã đầy thì update đó không-HOT và **cả 6 index** đều phải nhận entry mới.
- Giảm `fillfactor` để chừa chỗ trống trên page giúp HOT xảy ra nhiều hơn; cột `n_tup_hot_upd` trong `pg_stat_user_tables` cho biết tỉ lệ. Index lên cột hay bị update sẽ **làm mất HOT** cho các update đó.

**Change buffer (InnoDB).** InnoDB có thể ghi tạm thay đổi **secondary index** khi page đó chưa ở trong buffer pool, gộp vào sau, để tránh đọc ngẫu nhiên từ đĩa. Nhưng MySQL 8.4 mặc định `innodb_change_buffering = none`, tức không bật.

## 2. Khi nào KHÔNG nên thêm index

- **Bảng nhỏ**: vài page thì đọc hết còn rẻ hơn đi cây.
- **Điều kiện kém chọn lọc** (selectivity, xem bài 1, là tỉ lệ dòng điều kiện giữ lại): `status = 'active'` khớp 60% bảng thì đi index vẫn phải chạm gần như mọi page; đọc tuần tự rẻ hơn.
- **Bảng ghi nhiều, đọc ít** (log, event): mỗi index nhân chi phí của từng lần ghi.
- **Query bọc cột trong hàm hoặc ép kiểu**: index trên `email` không giúp `WHERE lower(email) = ?`. Cần **expression index** `(lower(email))`, và expression đó phải tính lại ở mỗi insert và mỗi update không-HOT.
- **Index trùng hoặc không ai dùng**: index `(a)` thừa khi đã có `(a, b)` (trừ khi `(a)` là UNIQUE; leftmost prefix, xem [[be-03-composite-covering-index|bài 3]]). Tìm index chết bằng `pg_stat_user_indexes.idx_scan` (số lần index được scan) hoặc view `sys.schema_unused_indexes` của MySQL. Chỉ tin khi server đã chạy đủ lâu với workload thật.

```sql
-- PostgreSQL: index chưa từng được scan kể từ lần reset thống kê
SELECT relname, indexrelname, idx_scan
FROM pg_stat_user_indexes
WHERE idx_scan = 0;
```

## 3. Đọc EXPLAIN

**Planner** ước lượng chi phí nhiều phương án chạy query (scan cả bảng, dùng index A, index B…) và chọn cái rẻ nhất. `EXPLAIN` in ra phương án đã chọn.

- `EXPLAIN query`: **chỉ lập plan**, không chạy. Số liệu toàn là ước lượng.
- `EXPLAIN ANALYZE query`: **chạy thật** rồi in thêm thời gian và số dòng thật. Với `INSERT/UPDATE/DELETE`, dữ liệu **bị sửa thật**. Muốn an toàn: `BEGIN; EXPLAIN ANALYZE ...; ROLLBACK;`
- `BUFFERS`: số page lấy được từ cache (`shared hit`) và phải đọc từ ngoài (`read`). Từ PostgreSQL 18, `EXPLAIN ANALYZE` tự kèm `BUFFERS`.

Mỗi node có `cost=A..B rows=N width=W`. `A` là **startup cost** (trước khi trả dòng đầu tiên), `B` là **total cost** (chạy hết). Đơn vị là tuỳ ý, quy ước 1 = một lần đọc page tuần tự (`seq_page_cost`). Cost của node cha đã gồm cost các node con. `rows` là số dòng **ước lượng** node trả ra; so với `actual ... rows=` để biết planner đoán đúng hay sai.

### Một query qua ba plan

Bảng `orders` khoảng 1 triệu dòng. Query:

```sql
SELECT id, total FROM orders WHERE customer_id = 42;
```

**Plan 1, chưa có index** (*ví dụ minh hoạ, không phải số đo thật*):

```text
Seq Scan on orders  (cost=0.00..20834.00 rows=20 width=12) (actual time=0.9..85.1 rows=18 loops=1)
  Filter: (customer_id = 42)
  Rows Removed by Filter: 999982
```

**Seq Scan** = đọc mọi page của bảng, lọc từng dòng (thực tế thường thấy `Gather` + `Parallel Seq Scan`).

**Plan 2, sau `CREATE INDEX idx_orders_customer ON orders (customer_id);`** (*ví dụ minh hoạ*):

```text
Bitmap Heap Scan on orders  (cost=4.6..80.3 rows=20 width=12) (actual time=0.03..0.09 rows=18 loops=1)
  Recheck Cond: (customer_id = 42)
  ->  Bitmap Index Scan on idx_orders_customer  (cost=0.00..4.6 rows=20 width=0)
        Index Cond: (customer_id = 42)
```

**Bitmap Index Scan** đi index, gom vị trí các dòng khớp; **Bitmap Heap Scan** sắp các vị trí đó theo thứ tự vật lý rồi mới đọc bảng, nên mỗi page chỉ cần đọc một lần thay vì nhảy qua lại. Khi chỉ khớp 1 dòng bạn sẽ thấy **Index Scan**: đi index rồi đọc bảng ngay theo thứ tự index.

**Plan 3, thêm covering index `CREATE INDEX idx_orders_customer_cov ON orders (customer_id) INCLUDE (id, total);`** (*ví dụ minh hoạ*):

```text
Index Only Scan using idx_orders_customer_cov on orders  (cost=0.42..4.8 rows=20 width=12) (actual time=0.02..0.03 rows=18 loops=1)
  Index Cond: (customer_id = 42)
  Heap Fetches: 0
```

**Index Only Scan**: mọi cột query cần đều nằm trong index ([[be-03-composite-covering-index|bài 3]]). Page chưa được đánh dấu all-visible trong visibility map vẫn phải đọc bảng; số đó hiện ở **Heap Fetches**, cao thường nghĩa là bảng cần `VACUUM`.

MySQL `EXPLAIN` in dạng bảng, các cột cần nhìn: `type` (cách truy cập), `key` (index được chọn), `rows` (ước lượng số dòng phải xét), `Extra`. Cùng ba bước trên (*minh hoạ*):

| Bước | `type` | `key` | `rows` | `Extra` |
|---|---|---|---|---|
| Chưa index | `ALL` (full scan) | NULL | ~1000000 | Using where |
| Index `(customer_id)` | `ref` | idx_orders_customer | 20 | |
| Index `(customer_id, total)` | `ref` | idx_orders_cust_total | 20 | Using index |

`type` hay gặp khác: `const` (tra PK/unique bằng hằng số, tối đa một dòng), `range` (`BETWEEN`, `>`, `IN`). `Using index` = chỉ đọc index, không chạm bảng.

## 4. Vì sao planner bỏ qua index của bạn

```mermaid
flowchart TD
  Q[Query có WHERE] --> U{"Index dùng được cho điều kiện này?"}
  U -- "Không: hàm, ép kiểu, LIKE '%x'" --> S[Seq Scan]
  U -- Có --> E{"Ước lượng bao nhiêu dòng?"}
  E -- "Rất ít" --> I[Index Scan]
  E -- "Vừa phải" --> B[Bitmap Heap Scan]
  E -- "Phần lớn bảng" --> S
```

1. **Khớp quá nhiều dòng.** Tài liệu PostgreSQL có ví dụ: `unique1 < 7000` trên bảng 10.000 dòng ra Seq Scan, `< 100` ra Bitmap, `= 42` ra Index Scan.
2. **Statistics cũ.** Planner ước lượng từ **statistics**. Chúng không cập nhật theo từng lần ghi mà do `ANALYZE` (thủ công hoặc auto-analyze nền) thu thập. Sau khi nạp hàng loạt, `rows=` ước lượng có thể lệch xa actual: chạy `ANALYZE orders;`.
3. **Hàm bọc cột**: `WHERE date(created_at) = '2026-12-01'`. Viết lại thành range `created_at >= ... AND created_at < ...`, hoặc tạo expression index.
4. **Ép kiểu ngầm** (MySQL): `WHERE phone = 912345678` với `phone` là `VARCHAR` không dùng được index, vì nhiều chuỗi khác nhau (`'1'`, `' 1'`, `'1a'`) cùng đổi ra một số. Truyền đúng kiểu: `'912345678'`.
5. **`LIKE '%abc'`**: B-tree sắp theo ký tự đầu, wildcard ở đầu thì không biết bắt đầu từ đâu. `LIKE 'abc%'` dùng được (trong PostgreSQL, nếu locale không phải C cần index với operator class `text_pattern_ops`).
6. **`OR` giữa hai cột**: `WHERE email = ? OR phone = ?`. Một B-tree không phục vụ được cả hai cột. PostgreSQL có thể ghép hai index riêng bằng `BitmapOr`; thiếu một cái thì quay về Seq Scan.

Khi query chậm: `EXPLAIN ANALYZE` → tìm node tốn thời gian nhất → `rows` ước lượng lệch actual thì `ANALYZE` → kiểm tra hàm/ép kiểu/wildcard → cuối cùng mới thêm index, nhớ cái giá ở phần 1.
