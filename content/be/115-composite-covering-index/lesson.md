---
id: be-03-composite-covering-index
domain: be
title: "Composite & covering index: thứ tự cột quyết định tất cả"
order: 115
section: "Scaling Databases"
roadmap: https://roadmap.sh/backend
sources:
  - https://www.postgresql.org/docs/18/indexes-multicolumn.html
  - https://www.postgresql.org/docs/current/indexes-ordering.html
  - https://www.postgresql.org/docs/18/indexes-index-only-scans.html
  - https://www.postgresql.org/docs/current/sql-createindex.html
  - https://www.postgresql.org/docs/current/routine-vacuuming.html
  - https://www.postgresql.org/docs/release/11.0/
  - https://www.postgresql.org/docs/18/release-18.html
  - https://dev.mysql.com/doc/refman/8.4/en/multiple-column-indexes.html
  - https://dev.mysql.com/doc/refman/8.4/en/range-optimization.html
  - https://dev.mysql.com/doc/refman/8.4/en/innodb-index-types.html
  - https://dev.mysql.com/doc/refman/8.4/en/explain-output.html
  - https://dev.mysql.com/doc/relnotes/mysql/8.0/en/news-8-0-13.html
  - https://use-the-index-luke.com/sql/where-clause/the-equals-operator/concatenated-keys
  - https://use-the-index-luke.com/sql/where-clause/searching-for-ranges/greater-less-between-tuning-sql-access-filter-predicates
preQuestions:
  - "Bảng orders có index (customer_id, created_at). Query `WHERE created_at > '2026-01-01'` (không lọc customer_id) sẽ đọc một đoạn nhỏ của index hay gần như toàn bộ?"
  - "Với hai index (created_at, customer_id) và (customer_id, created_at), cái nào tốt hơn cho `WHERE customer_id = 42 AND created_at > '2026-01-01'`? Đoán trước khi đọc."
---
# Composite & covering index: thứ tự cột quyết định tất cả

Nhắc nhanh từ [[be-01-database-indexes|bài 1]]: B-tree index là một cây gồm các **node**, mỗi node là một **page** (khối dữ liệu cố định mà database đọc/ghi một lần, 8 KB ở PostgreSQL, mặc định 16 KB ở InnoDB). Đi từ **root** (node gốc) xuống **leaf** (node lá, tầng cuối) mất vài lần đọc page. Các **entry** (cặp key + con trỏ tới dòng) trong leaf được **sắp xếp** và các leaf nối với nhau, nên đọc một khoảng liên tiếp rất rẻ.

Khi index có **nhiều cột**, "sắp xếp" nghĩa là gì, và vì sao chỉ một số query dùng được nó?

## Vấn đề

Bảng `orders` hàng chục triệu dòng. Query phổ biến nhất:

```sql
SELECT id, total FROM orders
WHERE customer_id = 42 AND status = 'paid' AND created_at > '2026-01-01'
ORDER BY created_at;
```

Ta muốn **một** index giúp database đi thẳng tới đúng đoạn cần đọc, theo đúng thứ tự `ORDER BY`, và lý tưởng là không phải mở bảng.

## Cơ chế: composite index được sắp xếp như danh bạ điện thoại

**Composite index** (index nhiều cột, use-the-index-luke gọi là *concatenated index*) `(a, b, c)` vẫn là **một** B-tree. Key của mỗi entry là bộ `(a, b, c)`, và cây sắp xếp theo kiểu so sánh từ trái qua: so `a` trước; nếu `a` bằng nhau mới so `b`; nếu `b` cũng bằng mới so `c`.

Giống danh bạ giấy sắp theo `(họ, tên, quận)`. Đây là các entry liền nhau trong leaf của index `(last_name, first_name, district)`:

| # | last_name | first_name | district |
|---|---|---|---|
| 1 | Lê | An | 1 |
| 2 | Lê | Bình | 3 |
| 3 | Nguyễn | An | 7 |
| 4 | Nguyễn | An | 10 |
| 5 | Nguyễn | Bình | 1 |
| 6 | Nguyễn | Chi | 5 |
| 7 | Trần | An | 2 |

Suy ra:

- `last_name = 'Nguyễn'` → các dòng 3–6 **nằm liền nhau**. Đi cây tới dòng 3, đọc tới khi hết "Nguyễn".
- `last_name = 'Nguyễn' AND first_name = 'An'` → dòng 3–4, cũng liền nhau, đoạn còn hẹp hơn.
- `first_name = 'An'` một mình → dòng 1, 3, 4, 7: **rải khắp** index. `first_name` chỉ được sắp *bên trong* từng nhóm `last_name`, nên không có điểm bắt đầu/kết thúc nào để đi cây tới.

Đó là quy tắc **leftmost prefix**: index `(a, b, c)` dùng được để tìm theo `(a)`, `(a, b)`, `(a, b, c)` — một *tiền tố bên trái* của danh sách cột. Nó không phải luật ai đặt ra mà là **hệ quả của thứ tự sắp xếp**.

```mermaid
flowchart TD
  Q["WHERE có điều kiện trên a?"] -->|không| S["Không có đoạn liền nhau: full index scan, seq scan hoặc skip scan"]
  Q -->|"a = hằng số"| B["b = ?"]
  Q -->|"a > hằng số"| R["Khoanh vùng chỉ bằng a, b chỉ lọc từng entry"]
  B -->|có| C["Khoanh vùng bằng a và b, xét tiếp c"]
  B -->|"b > hằng số"| D["Khoanh vùng bằng a và b, dừng ở b"]
  B -->|không| E["Khoanh vùng chỉ bằng a"]
```

## Equality trước, range sau

Điều gì xảy ra khi có điều kiện **range** (`>`, `<`, `BETWEEN`)? Xem lại danh bạ:

- `a = ? AND b > ?`: trong nhóm `a` cố định, `b` đã sắp xếp → vẫn là một đoạn liền nhau. Cả hai cột đều **khoanh vùng** được.
- `a > ? AND b = ?`: các dòng có `a > ?` liền nhau, nhưng trong đoạn đó `b` lặp lại theo từng giá trị `a` (giống `first_name = 'An'` xuất hiện trong mọi họ). Chỉ **`a` khoanh vùng**; `b` bị kiểm tra trên từng entry đã đọc.

PostgreSQL docs viết chính xác: điều kiện bằng (`=`) trên các cột đầu, cộng điều kiện không bằng trên **cột đầu tiên không có `=`**, sẽ giới hạn phần index phải quét. Điều kiện trên các cột bên phải vẫn được kiểm tra *trong index* (nên đỡ được việc mở bảng cho dòng không khớp), nhưng **không nhất thiết thu hẹp** đoạn phải quét. use-the-index-luke gọi đó là **access predicate** (điểm bắt đầu/kết thúc) và **filter predicate** (lọc trên đường đi).

Từ đó ra nguyên tắc: **cột so bằng đặt trước, cột range đặt cuối**. Với query đầu bài, `(customer_id, status, created_at)` khoanh vùng bằng cả ba cột; đặt `created_at` lên đầu thì phải đọc đơn của mọi khách sau ngày đó rồi lọc.

## ORDER BY miễn phí

Entry đã sắp xếp, nên đọc index theo thứ tự là có sẵn kết quả sắp xếp. Với `ORDER BY … LIMIT n`, index khớp thứ tự cho phép lấy n dòng đầu mà không đọc phần còn lại.

- `WHERE customer_id = 42 AND status = 'paid' ORDER BY created_at` → trong nhóm cố định, `created_at` đã có thứ tự: **không cần bước sort**.
- `WHERE customer_id > 40 ORDER BY created_at` → `created_at` chỉ có thứ tự trong từng `customer_id`; gộp nhiều nhóm thì phải sort lại.
- Index đọc ngược được cho `DESC`, nhưng `ORDER BY x ASC, y DESC` cần index khai báo `(x ASC, y DESC)` (hoặc ngược cả hai).

## Chọn thứ tự cột: đúng prefix trước, selectivity sau

**Selectivity** (nhắc lại bài 1) là tỉ lệ dòng một điều kiện giữ lại: tỉ lệ càng nhỏ, điều kiện càng *chọn lọc*; **cardinality** là số giá trị khác nhau của cột. Ưu tiên:

1. **Những query nào cần prefix nào.** use-the-index-luke: điều quan trọng nhất là chọn thứ tự sao cho index được dùng *càng thường càng tốt*. Có query chỉ lọc `customer_id`? Đặt nó đầu để một index phục vụ được cả hai.
2. **Equality trước, range cuối** (phần trên).
3. **Selectivity chỉ là tie-breaker.** Khi mọi cột đều so bằng, đổi thứ tự không đổi số entry phải đọc — cùng một đoạn, chỉ khác chỗ. Cardinality của cột đầu chỉ quan trọng khi có query lọc *chỉ* bằng cột đầu (vd `is_active` đứng đầu thì `WHERE is_active = true` vẫn khớp nửa bảng).

## Covering index và index-only scan

Tìm được entry rồi, database thường vẫn phải **mở bảng** lấy các cột còn lại, mỗi dòng có thể ở một page khác. Nếu mọi cột query cần đều nằm sẵn trong index, ta có **covering index**, và plan là **index-only scan**: không đọc bảng.

**PostgreSQL.** Bảng là **heap** (các dòng nằm không theo thứ tự). Có hai cách để index "cover":

```sql
-- total, id chỉ nằm kèm ở leaf, không phải key
CREATE INDEX orders_cust_status_created
  ON orders (customer_id, status, created_at) INCLUDE (total, id);
```

`INCLUDE` (có từ PostgreSQL 11) thêm cột **không phải key**: không dùng để tìm, không tham gia unique, chỉ nằm ở leaf để đọc ra. Phải kèm cả `id` (query cần nó) vì index Postgres không tự chứa PK. Một index tối đa 32 cột, tính cả cột `INCLUDE`. Cẩn thận với cột rộng: index phình to, tìm kiếm có thể chậm đi.

Điều kiện ít người biết: index Postgres **không lưu thông tin visibility** (dòng này transaction hiện tại có được thấy không). Index-only scan tra **visibility map** — mỗi page heap một bit "mọi dòng trên page này đều visible với mọi transaction". Bit bật → bỏ qua heap. Bit tắt (page vừa bị sửa) → vẫn phải mở heap, không lợi hơn index scan thường. **VACUUM** (tiến trình dọn dẹp định kỳ của PostgreSQL, thường chạy tự động là autovacuum) là thứ bật lại các bit này, nên bảng ghi nhiều mà vacuum không kịp thì "index-only" chỉ còn trên danh nghĩa. Cách đọc con số này trong `EXPLAIN ANALYZE` để dành cho [[be-04-index-cost-explain|bài 4]].

**MySQL InnoDB.** Như [[be-02-clustered-index|bài 2]] đã nói, mỗi entry của secondary index chứa sẵn **các cột primary key**. Vậy với index `(customer_id)`, query `SELECT id, customer_id FROM orders WHERE customer_id = 42` (`id` là PK) đã được cover mà không cần thêm gì. InnoDB không có `INCLUDE`; muốn cover thêm cột thì đưa nó vào key. Khi query được cover, cột `Extra` của `EXPLAIN` ghi **`Using index`**: chỉ đọc cây index, không tra thêm dòng.

## Ngoại lệ: skip scan

Một số engine "lách" leftmost prefix bằng **skip scan**: với index `(a, b)` và `WHERE b = ?`, nó lần lượt nhảy tới từng giá trị khác nhau của `a` rồi tìm `b` trong nhóm đó. MySQL có từ 8.0.13 (chỉ khi thoả nhiều điều kiện). PostgreSQL thêm B-tree skip scan ở bản 18, và docs nói nó thường chỉ đáng khi cột đầu có **rất ít** giá trị khác nhau. Đừng thiết kế index dựa vào nó.

## Ví dụ hoàn chỉnh

```sql
CREATE INDEX orders_cust_status_created
  ON orders (customer_id, status, created_at) INCLUDE (total, id);

-- khoanh vùng bằng cả 3 cột, không sort, có thể index-only
SELECT id, total FROM orders
WHERE customer_id = 42 AND status = 'paid' AND created_at > '2026-01-01'
ORDER BY created_at;

-- chỉ customer_id khoanh vùng (trừ skip scan); created_at lọc từng entry
SELECT id FROM orders WHERE customer_id = 42 AND created_at > '2026-01-01';

-- không có prefix (trừ skip scan)
SELECT id FROM orders WHERE status = 'paid';
```

Câu thứ hai bỏ qua `status`, nên `created_at` không liền nhau trong nhóm `customer_id = 42`; nếu đó là query chính, cần thêm index `(customer_id, created_at)`.
