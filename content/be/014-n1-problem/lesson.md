---
id: be-014-n1-problem
domain: be
title: "N+1 query: vì sao 1 trang gọi 101 câu SQL"
order: 14
section: Relational Databases
roadmap: https://roadmap.sh/backend
sources:
  - https://guides.rubyonrails.org/active_record_querying.html#eager-loading-associations
  - https://docs.djangoproject.com/en/5.2/ref/models/querysets/#select-related
  - https://docs.djangoproject.com/en/5.2/ref/models/querysets/#prefetch-related
  - https://github.com/graphql/dataloader
  - https://www.postgresql.org/docs/current/runtime-config-logging.html
  - https://docs.djangoproject.com/en/5.2/faq/models/
  - https://docs.djangoproject.com/en/5.2/topics/testing/tools/
preQuestions:
  - "Trang danh sách hiện 100 bài viết kèm tên tác giả. Code ORM chỉ có một vòng `for` và một dòng `post.author.name`. Nó gửi bao nhiêu câu SQL xuống database: 1, 2 hay 101?"
  - "Mỗi câu SQL chỉ mất 0,2 ms trong database. Vậy 101 câu đó có nhanh không, nếu mỗi lần đi-về mạng giữa app và database tốn 1 ms?"
---
# N+1 query: vì sao 1 trang gọi 101 câu SQL

## Vấn đề: một dòng code vô hại

**ORM** (Object-Relational Mapper: thư viện ánh xạ bảng thành object, như ActiveRecord, Django ORM, Hibernate, GORM, Prisma; xem [[be-058-orms|bài ORM]]) cho phép viết `book.author.last_name` như thể `author` là một field có sẵn trong RAM. Thực ra phần lớn ORM mặc định **lazy loading**: chỉ khi code *chạm* vào `book.author`, ORM mới gửi một câu SQL để lấy author đó.

Ví dụ chính thức trong Rails Guides:

```ruby
books = Book.limit(10)
books.each do |book|
  puts book.author.last_name
end
```

Câu đầu lấy 10 book. Rồi mỗi vòng lặp chạm `book.author` một lần ⇒ thêm 10 câu. Rails Guides ghi rõ: tổng cộng **1 + 10 = 11 query**. Tổng quát: lấy danh sách N phần tử (1 query) rồi lấy dữ liệu liên quan của từng phần tử (N query) ⇒ **N+1**. Thực ra nên đọc là "1 + N" nhưng tên gọi đã thành quen.

```mermaid
sequenceDiagram
  participant App
  participant DB
  App->>DB: SELECT books LIMIT 10
  DB-->>App: 10 rows
  loop mỗi book
    App->>DB: SELECT author WHERE id = book.author_id
    DB-->>App: 1 row
  end
```

## Vì sao nó chậm: round-trip, không phải SQL

Mỗi câu SQL riêng lẻ trong N+1 thường **rất nhanh**: tra theo primary key, có sẵn B-tree index, vài page. Cái chậm là **round-trip**: một lần app gửi query qua mạng, database parse, lên plan, chạy, gửi kết quả về, app nhận và giải mã. Các query trong vòng lặp chạy **tuần tự**: câu sau chỉ gửi khi câu trước đã về.

Phép tính minh hoạ, với **giả định** mỗi round-trip tốn khoảng 1 ms (con số thật tuỳ mạng và hạ tầng):

| Cách | Số query | Thời gian ước tính |
|---|---|---|
| N+1, N = 10 | 11 | ~11 ms |
| N+1, N = 100 | 101 | ~101 ms |
| N+1, N = 1.000 | 1.001 | ~1 giây |
| Batch (2 query) | 2 | ~2 ms, gần như không đổi theo N |

Ba điểm rút ra:

1. Chi phí **tăng tuyến tính theo N**. Lúc dev với 5 dòng seed thì không ai thấy; lên production với 1.000 dòng thì trang chậm hẳn.
2. Database bị **gánh số lượng câu**, không phải độ khó của câu: 100 user cùng mở trang = 100 × 101 query.
3. **N+1 lồng nhau** còn tệ hơn: post → comments → author của mỗi comment là 1 + N + (N × M) query.

## Cách thấy nó: đọc query log

N+1 không báo lỗi; cách duy nhất là **đếm query**. Dấu hiệu nhận ra trong log: **cùng một câu SQL lặp lại liên tục, chỉ khác tham số**.

- **Log của ORM**: Rails in mọi câu SQL ra log ở môi trường development; Django có `connection.queries` khi `DEBUG=True` (danh sách mọi câu SQL kèm thời gian).
- **Log của database**: trong PostgreSQL, `log_statement = 'all'` ghi mọi câu (mặc định là `none`), `log_min_duration_statement = 0` ghi thời gian của mọi câu (mặc định `-1` là tắt). Cả hai cần quyền superuser hoặc quyền `SET` phù hợp. Chỉ bật trên máy dev hoặc tạm thời: log mọi câu trên production rất nặng.
- **Chặn từ gốc**: Rails có `strict_loading`, khi bật thì chạm vào association chưa nạp sẽ ném `ActiveRecord::StrictLoadingViolationError` thay vì âm thầm query.

Log minh hoạ của một N+1 (không phải output thật):

```text
SELECT * FROM books LIMIT 10
SELECT * FROM authors WHERE id = 3 LIMIT 1
SELECT * FROM authors WHERE id = 7 LIMIT 1
SELECT * FROM authors WHERE id = 3 LIMIT 1   <- trùng, vẫn hỏi lại
... (thêm 7 câu gần như y hệt)
```

## Cách chữa 1: JOIN (eager loading trong một câu)

Gộp tất cả vào **một** query bằng JOIN (cơ chế JOIN xem [[be-012-relational-databases|bài Relational Database]]):

- Rails: `Book.eager_load(:author)` sinh `... FROM books LEFT OUTER JOIN authors ON authors.id = books.author_id`.
- Django: `select_related("author")`. Tài liệu Django mô tả: tạo SQL join, đưa cột của object liên quan vào `SELECT`, kết quả là **một query phức tạp hơn** nhưng về sau chạm FK không cần query nữa.

Trade-off: JOIN theo quan hệ **to-many** (một author có nhiều book) làm **phình kết quả**: dữ liệu của author bị lặp lại trên mỗi dòng book. Chính vì vậy Django **giới hạn `select_related` ở quan hệ single-valued** (foreign key và one-to-one).

## Cách chữa 2: batch bằng `IN (...)`

Lấy danh sách trước, gom mọi id liên quan, rồi hỏi **một lần**:

```sql
SELECT * FROM books LIMIT 10;
SELECT * FROM authors WHERE id IN (1, 2, 3, 4, 5, 6, 7, 8, 9, 10);
```

Đây chính là SQL mà Rails Guides cho thấy khi dùng `Book.includes(:author).limit(10)`: **2 query thay vì 11**. ORM tự "ghép" kết quả lại trong bộ nhớ theo `author_id`.

- Rails: `preload` luôn dùng query riêng cho mỗi association; `includes` tự chọn giữa query riêng và `LEFT OUTER JOIN` tuỳ query.
- Django: `prefetch_related` làm một lookup riêng cho mỗi quan hệ rồi **"join" trong Python**, dùng được cả many-to-many và reverse FK. Ví dụ trong tài liệu Django: `Pizza.objects.prefetch_related("toppings")` giảm từ một query mỗi pizza xuống **2 query**.

Số query bây giờ là **1 + số loại quan hệ**, không còn phụ thuộc N. Với danh sách cực lớn, danh sách `IN` rất dài cũng có giới hạn (tuỳ engine/driver), lúc đó chia batch hoặc phân trang.

## Cách chữa 3: DataLoader, khi không biết trước cần gì

Trong GraphQL (xem [[be-018-graphql|bài GraphQL]]), mỗi field có resolver riêng: resolver `Book.author` chạy một lần cho mỗi book, nên N+1 xuất hiện tự nhiên và code không biết trước toàn cảnh để gọi `includes`. **DataLoader** chữa bằng cách gom lại:

1. Mỗi resolver gọi `authorLoader.load(id)` và nhận một Promise, chưa query ngay.
2. DataLoader **gom mọi lời gọi `load` trong cùng một "frame of execution"** (một tick của event loop).
3. Hết tick, nó gọi **batch function** một lần với mảng id, ví dụ `[3, 7, 9]`; batch function chạy `WHERE id IN (...)`.
4. Hợp đồng: batch function nhận mảng key, trả Promise của mảng value **cùng độ dài và cùng thứ tự** với mảng key.

DataLoader còn **cache** theo key: hỏi author 3 hai lần chỉ tốn một lần. Cache này là memoization **theo request**: tài liệu khuyên tạo DataLoader mới cho mỗi request, vì user khác nhau có quyền truy cập khác nhau.

## Tự đếm query: ví dụ chạy được

Python có sẵn `sqlite3`; `set_trace_callback` ghi lại mọi câu SQL, giống query log. Lưu thành `n1.py` rồi chạy `python3 n1.py`:

```python
import sqlite3
db = sqlite3.connect(":memory:")
db.executescript("""
CREATE TABLE authors (id INTEGER PRIMARY KEY, name TEXT);
CREATE TABLE books (id INTEGER PRIMARY KEY, title TEXT, author_id INTEGER REFERENCES authors(id));
""")
db.executemany("INSERT INTO authors VALUES (?, ?)", [(i, f"Author {i}") for i in range(1, 11)])
db.executemany("INSERT INTO books VALUES (?, ?, ?)", [(i, f"Book {i}", (i % 10) + 1) for i in range(1, 101)])

queries = []
db.set_trace_callback(queries.append)   # ghi lại mọi câu SQL được gửi

# N+1: 1 câu lấy books, rồi 1 câu cho mỗi book
books = db.execute("SELECT id, title, author_id FROM books").fetchall()
for _, title, author_id in books:
    db.execute("SELECT name FROM authors WHERE id = ?", (author_id,)).fetchone()
print("N+1:", len(queries), "queries")

# Batch: 1 câu lấy books, 1 câu IN (...) cho mọi author
queries.clear()
books = db.execute("SELECT id, title, author_id FROM books").fetchall()
ids = sorted({a for _, _, a in books})
marks = ",".join("?" * len(ids))
authors = dict(db.execute(f"SELECT id, name FROM authors WHERE id IN ({marks})", ids).fetchall())
print("Batch:", len(queries), "queries")
```

Output (chạy thật):

```text
N+1: 101 queries
Batch: 2 queries
```

SQLite chạy trong cùng process nên không có mạng: ở đây chỉ thấy *số* query. Với database qua mạng, mỗi query trong 101 câu kia còn cộng thêm một round-trip.

## Khi nào chữa, chữa bằng gì

- Hiển thị danh sách kèm dữ liệu liên quan to-one (book → author): JOIN hoặc `includes` đều ổn.
- Quan hệ to-many (author → books) hoặc nhiều tầng: batch `IN` (`preload`/`prefetch_related`) để tránh phình kết quả.
- Resolver độc lập (GraphQL, service gọi service khác): DataLoader hoặc endpoint batch.
- Không phải mọi lazy load là lỗi: lấy **một** object rồi chạm một association chỉ là 2 query, không có N.

Muốn chắc chắn đã chữa xong thì **đo lại**: đếm query trong log trước và sau, hoặc viết test assert số query (Django có `assertNumQueries`).

## Roadmap.sh

> The N+1 problem occurs when an application retrieves a list then performs additional queries for each item's related data. Results in inefficient query multiplication (1 + N queries instead of optimized joins). Severely impacts performance with larger datasets. Solved through query optimization, joins, or batching techniques.

— roadmap.sh, Backend roadmap.
