---
id: be-012-relational-databases
domain: be
title: "Relational Database: bảng, khoá, chuẩn hoá và JOIN"
order: 12
section: Relational Databases
roadmap: https://roadmap.sh/backend
sources:
  - https://www.postgresql.org/docs/current/ddl-constraints.html
  - https://www.postgresql.org/docs/current/queries-table-expressions.html
  - https://www.postgresql.org/docs/current/planner-optimizer.html
  - https://en.wikipedia.org/wiki/Third_normal_form
  - https://learn.microsoft.com/en-us/office/troubleshoot/access/database-normalization-description
preQuestions:
  - "Bảng `orders` lưu luôn `customer_city` trong mỗi đơn. Khách An có 500 đơn rồi chuyển nhà: phải sửa bao nhiêu dòng, và nếu sửa sót một dòng thì sao?"
  - "`customers` có 3 người, `orders` có 3 đơn nhưng người thứ ba chưa mua gì. `customers JOIN orders` trả về mấy dòng, còn `LEFT JOIN` trả về mấy dòng?"
---
# Relational Database: bảng, khoá, chuẩn hoá và JOIN

## Vấn đề: dữ liệu lặp lại thì sẽ lệch nhau

Thử lưu đơn hàng trong một bảng duy nhất có cột `customer_name`, `customer_city`, `total`. Khách An có 500 đơn thì thành phố của An bị chép 500 lần; An chuyển nhà là phải sửa 500 dòng. Sửa sót một dòng là database "nói" hai điều trái ngược nhau về cùng một người, và không ai biết dòng nào đúng. Đây gọi là **update anomaly** (dị thường khi cập nhật).

**Relational database** (PostgreSQL, MySQL, SQLite, Oracle, SQL Server) giải quyết bằng một ý rất đơn giản: **mỗi sự thật chỉ lưu đúng một chỗ**, và các chỗ đó trỏ tới nhau bằng **khoá**.

## Các khái niệm nền

- **Table** (lý thuyết gọi là *relation*) gồm các **row** (một thực thể, như khách An) và **column** (một thuộc tính có kiểu cố định, như `city TEXT`).
- **Schema**: bản mô tả bảng nào có cột nào, kiểu gì, ràng buộc gì. Database **cưỡng chế** schema: chèn chữ vào cột `INTEGER` sẽ bị từ chối (tuỳ engine: SQLite lỏng hơn về kiểu, MySQL ngoài strict mode thì ép kiểu kèm warning).
- **Primary key (PK)**: cột (hoặc nhóm cột) định danh duy nhất mỗi dòng. Theo tài liệu PostgreSQL, PK đòi hỏi giá trị vừa **unique** vừa **not null**, và khai báo PK sẽ **tự tạo một unique B-tree index** trên cột đó. Đó là lý do tìm theo id luôn nhanh: xem [[be-01-database-indexes|bài Index & B-tree]].
- **Foreign key (FK)**: cột ở bảng này phải khớp giá trị của một dòng có thật ở bảng khác. PostgreSQL gọi đây là giữ **referential integrity** (toàn vẹn tham chiếu): không thể có `orders.customer_id = 99` nếu không có customer 99.

```mermaid
flowchart LR
  C["customers: id PK, name, city"]
  O["orders: id PK, customer_id FK, total"]
  O -->|"customer_id trỏ tới customers.id"| C
```

Quan hệ trên là **one-to-many**: một customer có nhiều order, mỗi order thuộc đúng một customer. FK luôn nằm ở phía "many". Quan hệ **many-to-many** (một order nhiều sản phẩm, một sản phẩm trong nhiều order) cần một bảng trung gian, ví dụ `order_items(order_id, product_id, qty)`, với PK là cặp `(order_id, product_id)`.

### FK làm gì khi xoá dòng cha?

Khi xoá một customer còn order, PostgreSQL cho chọn hành vi qua `ON DELETE`:

| Tuỳ chọn | Điều xảy ra |
|---|---|
| `NO ACTION` (mặc định) | Báo lỗi nếu còn dòng con, nhưng nếu FK khai báo `DEFERRABLE` thì việc kiểm tra có thể hoãn tới cuối transaction |
| `RESTRICT` | Báo lỗi ngay, không cho hoãn |
| `CASCADE` | Xoá luôn các order của customer đó |
| `SET NULL` / `SET DEFAULT` | Đặt `customer_id` của order về NULL / giá trị mặc định |

Bẫy hay gặp: PostgreSQL **không tự tạo index cho cột FK** (`orders.customer_id`). Nhưng mỗi lần xoá customer, database phải tìm các order trỏ tới nó; không có index thì phải scan cả bảng `orders`. Nên gần như luôn tự tạo index cho cột FK.

## Chuẩn hoá (normalization): 1NF → 3NF qua một ví dụ

**Normalization** là quá trình tách bảng để loại bỏ dữ liệu lặp và các phụ thuộc "sai chỗ". Thuật ngữ cần biết: **functional dependency** `A → B` nghĩa là biết A thì suy ra đúng một B (biết `customer_id` thì biết `city`). Câu thần chú của William Kent (1983): mỗi cột không phải khoá phải nói về **"the key, the whole key, and nothing but the key"**.

**Bảng gốc (chưa chuẩn):**

| order_id | customer_id | customer_city | items |
|---|---|---|---|
| 10 | 1 | Hà Nội | "Bút x2, Vở x3" |

**1NF: mỗi ô một giá trị nguyên tử, không có nhóm lặp.** Cột `items` nhét nhiều sản phẩm vào một chuỗi: không thể `WHERE product = 'Vở'` hay `SUM(qty)` cho tử tế. Tách mỗi sản phẩm thành một dòng:

| order_id | product_id | customer_id | customer_city | product_name | qty |
|---|---|---|---|---|---|
| 10 | P1 | 1 | Hà Nội | Bút | 2 |
| 10 | P2 | 1 | Hà Nội | Vở | 3 |

Khoá của bảng này giờ là cặp `(order_id, product_id)`.

**2NF: không cột nào phụ thuộc vào chỉ một phần của khoá ghép.** `product_name` chỉ phụ thuộc `product_id`; `customer_id` và `customer_city` chỉ phụ thuộc `order_id`. Đó là **partial dependency**, vi phạm "the whole key". Tách ra:

- `order_items(order_id, product_id, qty)`: `qty` phụ thuộc cả cặp, đúng chỗ.
- `products(product_id, product_name)`
- `orders(order_id, customer_id, customer_city)`

**3NF: không cột nào phụ thuộc vào khoá *qua trung gian* một cột không phải khoá.** Trong `orders`, `order_id → customer_id → customer_city`: thành phố là sự thật về *khách*, không phải về *đơn*. Đó là **transitive dependency**, vi phạm "nothing but the key". Tách tiếp:

- `orders(order_id, customer_id)`
- `customers(customer_id, customer_city)`

Giờ An chuyển nhà = sửa **một** dòng trong `customers`. Hết update anomaly. Tài liệu Microsoft nhận xét 3NF thường là mức cao nhất cần cho hầu hết ứng dụng, và tách quá nhiều bảng nhỏ cũng có giá về hiệu năng. Các dạng cao hơn (BCNF, 4NF, 5NF) và khi nào cố ý *denormalize* được bàn ở [[be-060-normalization|bài Normalization]].

## JOIN: ghép lại những gì đã tách

Tách bảng xong thì khi đọc phải ghép lại bằng **JOIN**. Định nghĩa của PostgreSQL, theo từng bước logic:

1. **CROSS JOIN**: mọi tổ hợp dòng của T1 và T2 (tích Descartes). T1 có N dòng, T2 có M dòng ⇒ N × M dòng.
2. **INNER JOIN ... ON điều kiện**: với mỗi dòng R1 của T1, kết quả có một dòng cho **mỗi** dòng của T2 khớp điều kiện với R1. Hiểu như "cross join rồi lọc theo `ON`". Dòng không khớp thì biến mất.
3. **LEFT OUTER JOIN**: làm inner join trước, rồi với mỗi dòng của T1 không khớp dòng nào ở T2, thêm một dòng với **NULL** ở các cột của T2. Vì vậy mỗi dòng của T1 luôn có ít nhất một dòng trong kết quả.

Lưu ý quan trọng với outer join: điều kiện trong `ON` được xét **trước** khi join, còn `WHERE` xét **sau**. Với `LEFT JOIN`, viết `WHERE o.total > 100` sẽ loại luôn các dòng NULL, biến nó thành inner join mà bạn không hề hay biết.

"Cross join rồi lọc" chỉ là **ngữ nghĩa**, không phải cách database thật sự chạy. Planner của PostgreSQL chọn một trong ba chiến lược vật lý:

- **Nested loop**: với mỗi dòng bên trái, quét bảng bên phải. Chậm nếu quét cả bảng, nhưng rất tốt nếu bên phải có index trên cột join (mỗi dòng trái = một lần tra B-tree).
- **Hash join**: đọc bảng bên phải vào một hash table theo cột join, rồi duyệt bảng trái và tra hash.
- **Merge join**: sắp xếp cả hai bên theo cột join (hoặc đọc theo index đã sắp), rồi đi song song như trộn hai danh sách; mỗi bảng chỉ quét một lần.

## Vì sao SQL là declarative

Bạn viết `SELECT ... FROM customers JOIN orders ON ...`, tức là mô tả **kết quả muốn có**, chứ không viết "mở bảng nào trước, dùng vòng lặp hay hash, đi index nào". Đó là **declarative** (khai báo), đối lập với **imperative** (ra lệnh từng bước) như code Java/Go. Tài liệu PostgreSQL mô tả: nếu khả thi về tính toán, optimizer sẽ xem xét từng execution plan có thể có, rồi chọn plan **ước tính chạy nhanh nhất**.

Hệ quả: cùng một câu SQL, plan có thể đổi khi dữ liệu đổi mà bạn không sửa một chữ. Muốn biết planner đã chọn gì thì dùng `EXPLAIN` (xem [[be-04-index-cost-explain|bài EXPLAIN]]). Đây cũng là lý do một vòng `for` gọi query trong code ứng dụng thường thua một câu JOIN: bạn tự làm planner, và làm dở hơn (xem [[be-014-n1-problem|N+1]]).

Relational database còn một trụ cột nữa là **transaction** và ACID, để nhiều thay đổi trên nhiều bảng xảy ra "tất cả hoặc không gì cả": xem [[be-059-acid|bài ACID]].

## Ví dụ chạy được

Chạy bằng `sqlite3` (có sẵn trên macOS), dán vào `sqlite3 -header -column :memory:`:

```sql
PRAGMA foreign_keys = ON;   -- SQLite tắt FK mặc định, PostgreSQL thì luôn bật
CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT NOT NULL, city TEXT);
CREATE TABLE orders (
  id INTEGER PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  total INTEGER NOT NULL
);
INSERT INTO customers VALUES (1,'An','Hà Nội'), (2,'Bình','Đà Nẵng'), (3,'Chi','Huế');
INSERT INTO orders VALUES (10,1,120), (11,1,80), (12,2,200);

SELECT c.name, o.id AS order_id FROM customers c JOIN orders o ON o.customer_id = c.id;
SELECT c.name, o.id AS order_id FROM customers c LEFT JOIN orders o ON o.customer_id = c.id;
INSERT INTO orders VALUES (13, 99, 50);
```

Kết quả (minh hoạ, chạy thật trên sqlite3):

```text
name  order_id        <- INNER JOIN: 3 dòng, Chi biến mất
An    10
An    11
Bình  12
name  order_id        <- LEFT JOIN: 4 dòng, Chi có order_id NULL
An    10
An    11
Bình  12
Chi
... FOREIGN KEY constraint failed   <- không có customer 99
```

## Roadmap.sh

> Relational databases organize data into structured tables with rows and columns, using SQL for querying. Enforce data integrity through keys and constraints, handle complex queries and transactions efficiently. Examples: MySQL, PostgreSQL, Oracle. Used for structured data storage and strong consistency.

— roadmap.sh, Backend roadmap.
