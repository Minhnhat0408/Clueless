---
id: be-01-database-indexes
domain: be
title: "Database index hoạt động thế nào"
order: 1
roadmap: https://roadmap.sh/backend
sources:
  - https://www.postgresql.org/docs/current/indexes-types.html
  - https://use-the-index-luke.com/sql/anatomy
preQuestions:
  - "Nếu bảng có 10 triệu dòng và không có index, câu WHERE email = '...' phải làm gì?"
  - "Vì sao thêm index lại làm INSERT chậm hơn?"
---
# Database index hoạt động thế nào

Không có index, database phải **full table scan**: đọc từng page của bảng để tìm dòng khớp điều kiện. Chi phí tăng tuyến tính theo số dòng.

## B-tree: cấu trúc mặc định

Phần lớn index (PostgreSQL, MySQL InnoDB) là **B-tree**: cây cân bằng, mỗi node là một page chứa các key đã sắp xếp. Tìm một key chỉ cần đi từ root xuống leaf, khoảng `log(n)` lần đọc page. Các leaf node được nối với nhau nên **range scan** (`BETWEEN`, `ORDER BY`) chỉ cần đi tiếp sang leaf kế bên.

Node có n key thì có n + 1 con: key nhỏ hơn separator đi sang trái, lớn hơn hoặc bằng đi sang phải.

```mermaid
flowchart TD
  R[Root: 50] --> A[Branch: 20 / 35]
  R --> B[Branch: 70 / 85]
  A --> L1[Leaf: 10 15]
  A --> L2[Leaf: 20 25 30]
  A --> L3[Leaf: 35 40 45]
  B --> L4[Leaf: 50 55 60]
  B --> L5[Leaf: 70 75 80]
  B --> L6[Leaf: 85 90]
  L1 -.-> L2
  L2 -.-> L3
  L3 -.-> L4
  L4 -.-> L5
  L5 -.-> L6
```

## Cái giá phải trả

- Mỗi `INSERT` / `UPDATE` / `DELETE` phải cập nhật **mọi** index của bảng → write chậm hơn.
- Index chiếm thêm dung lượng đĩa và bộ nhớ (buffer cache).
- Index trên cột có **selectivity** thấp (ví dụ `is_active` chỉ có 2 giá trị) thường không giúp được gì: planner vẫn chọn scan.

## Composite index và thứ tự cột

Index `(last_name, first_name)` sắp xếp theo `last_name` trước. Nó dùng được cho `WHERE last_name = ?` nhưng **không** dùng hiệu quả cho `WHERE first_name = ?` một mình (quy tắc *leftmost prefix*).

```sql
CREATE INDEX idx_customers_name ON customers (last_name, first_name); -- leftmost prefix: last_name
SELECT * FROM customers WHERE last_name = 'O''Neil'; -- dùng được index
```

## Roadmap.sh

Node "Database Indexes" trong [roadmap Backend](https://roadmap.sh/backend).
