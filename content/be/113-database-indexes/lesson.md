---
id: be-01-database-indexes
domain: be
title: "Index & B-tree từ con số 0"
order: 113
section: "Scaling Databases"
roadmap: https://roadmap.sh/backend
sources:
  - https://www.postgresql.org/docs/18/btree.html
  - https://www.postgresql.org/docs/current/storage-page-layout.html
  - https://dev.mysql.com/doc/refman/8.4/en/innodb-physical-structure.html
  - https://use-the-index-luke.com/sql/anatomy/the-leaf-nodes
  - https://use-the-index-luke.com/sql/anatomy/the-tree
preQuestions:
  - "Bảng 10 triệu dòng, không có index — câu `WHERE email = '...'` phải làm gì để tìm ra một dòng?"
  - "Bảng 100 triệu dòng, cột `email` có B-tree index — tìm một email cần đọc khoảng bao nhiêu page: 3, 1.000 hay 1 triệu?"
---
# Index & B-tree từ con số 0

## Vấn đề: không có index thì phải đọc hết

Database không đọc từng dòng một từ đĩa. Nó đọc theo **page** (còn gọi block): một khối kích thước cố định, là đơn vị nhỏ nhất mà engine đọc/ghi và giữ trong bộ nhớ đệm (buffer cache). PostgreSQL dùng page **8 KB** (đổi được khi biên dịch server), InnoDB của MySQL mặc định **16 KB** (đặt bằng `innodb_page_size` khi khởi tạo instance). Mỗi page chứa nhiều dòng.

Không có index, `WHERE email = 'an@x.vn'` chỉ có một cách: **full table scan** (EXPLAIN của PostgreSQL ghi `Seq Scan`, MySQL ghi `type: ALL`), đọc *mọi* page của bảng và kiểm tra từng dòng. Giả định để ước lượng: bảng 100 triệu dòng, mỗi page 8 KB chứa ~100 dòng ⇒ ~1 triệu page ⇒ ~8 GB phải đọc để tìm *một* dòng. Chi phí tăng tuyến tính theo số dòng: bảng to gấp đôi, scan lâu gấp đôi.

Ý tưởng của index giống **mục lục cuối sách**: các từ khoá được *sắp xếp*, mỗi từ khoá kèm số trang. Bạn không lật 800 trang, bạn tra mục lục rồi nhảy thẳng tới trang cần. Index là một cấu trúc riêng, tách khỏi bảng, chứa giá trị cột đã sắp xếp kèm "địa chỉ" của dòng.

## Cơ chế: B-tree là cây của các page

Hầu hết index trong PostgreSQL và InnoDB là **B-tree** (chính xác hơn là biến thể B+tree, xem phần cuối). Mấy thuật ngữ cần nắm:

- **Node**: tên chung cho *mọi* ô trong cây. Root, internal và leaf bên dưới là ba **loại** node, phân theo vị trí. Trong B-tree của database, **mỗi node, kể cả root, chính là đúng một page** trên đĩa. Một node chứa *nhiều* key đã sắp xếp, không phải một key như cây nhị phân.
- **Root**: node trên cùng, điểm bắt đầu của mọi lần tìm.
- **Internal node** (còn gọi branch node): node ở giữa. Nó chỉ chứa các key làm **separator** (vạch phân chia) và con trỏ xuống page con. Nó không chứa dữ liệu, chỉ làm "biển chỉ đường".
- **Leaf**: node ở tầng thấp nhất. Leaf chứa key thật kèm thứ dẫn tới dòng dữ liệu. Dòng dữ liệu thật sự nằm ở đâu thì tuỳ engine, xem [[be-02-clustered-index|bài 2]].

```mermaid
flowchart TD
  R["Tầng 1, root, page 1: 40 | 80"] -->|"< 40"| A["Tầng 2, internal, page 2: 15 | 28"]
  R -->|"40 đến 79"| B["Tầng 2, internal, page 3: 52 | 66"]
  R -->|">= 80"| C["Tầng 2, internal, page 4: 91"]
  B -->|"< 52"| L1["Tầng 3, leaf, page 7: 40 42 47"]
  B -->|"52 đến 65"| L2["Tầng 3, leaf, page 8: 52 58 61"]
  B -->|">= 66"| L3["Tầng 3, leaf, page 9: 66 70 75"]
```

Mỗi ô là một node, tức một page riêng. Tầng 2 có ba page internal riêng biệt. Để hình gọn, chỉ vẽ leaf dưới page 3, các page khác cũng có leaf riêng. Các leaf cạnh nhau còn được nối với nhau, xem phần B+tree.

### Đi từ root xuống leaf: tìm key 42

Quy ước trong ví dụ: separator `k` nghĩa là "nhỏ hơn `k` đi nhánh trái, lớn hơn hoặc bằng đi nhánh phải".

1. Đọc **page 1** (root): separator `40 | 80`. 42 nằm trong khoảng 40–79 ⇒ đi xuống page 3.
2. Đọc **page 3** (internal): separator `52 | 66`. 42 < 52 ⇒ đi xuống page 7.
3. Đọc **page 7** (leaf): tìm thấy 42 cùng con trỏ tới dòng.

Ba lần đọc page index (cộng thêm việc lấy dòng, tuỳ engine, xem bài 2), bất kể bảng có bao nhiêu dòng nằm ở các nhánh khác. Việc so sánh key *bên trong* một page diễn ra trong RAM nên rất rẻ. Thứ tốn kém là đọc một page mới, nên chi phí của B-tree được đo bằng **số page phải đọc = số tầng của cây** (tính cả tầng root và tầng leaf).

## Vì sao B-tree luôn cân bằng

"Cân bằng" ở đây nghĩa là **mọi leaf đều ở cùng một độ sâu**: từ root xuống bất kỳ leaf nào cũng đi qua đúng bấy nhiêu tầng. B-tree giữ được điều này nhờ cách nó lớn lên:

- Khi một leaf đầy mà có key mới chen vào, engine làm **page split**: chuyển khoảng một nửa key sang một page mới, rồi thêm một separator trỏ tới page mới vào node cha.
- Nếu node cha cũng đầy, nó cũng split, và việc này có thể lan dần lên trên.
- Khi chính **root** không còn chỗ, engine tạo một **root mới ở phía trên** root cũ. Theo tài liệu PostgreSQL, thao tác root split "thêm một tầng mới cho cây bằng cách tạo root page mới cao hơn root cũ một tầng".

Cây chỉ cao thêm **ở đỉnh**, nên mọi nhánh cùng dài thêm đúng một tầng cùng lúc. Không có nhánh nào bị "thòng" xuống sâu hơn nhánh khác.

So sánh với **cây nhị phân tìm kiếm (BST) thường**, loại không tự cân bằng: mỗi node chỉ có 1 key và 2 con, key mới được gắn vào *đáy* cây. Chèn `1, 2, 3, 4, 5` theo thứ tự tăng dần (chuyện rất hay gặp với id tự tăng hay `created_at`) thì key nào cũng lớn hơn key trước nên luôn rẽ phải:

```mermaid
flowchart TD
  N1["1"] --> N2["2"]
  N2 --> N3["3"]
  N3 --> N4["4"]
  N4 --> N5["5"]
```

Cái "cây" đó thực chất là một **linked list**: chiều cao bằng n, tìm key cuối phải đi qua cả n node, quay về O(n) như full scan.

## Vì sao chỉ vài tầng (3–5): fan-out

**Fan-out** (ký hiệu m) là số con trỏ một internal page chứa được. Vì một page rộng 8–16 KB còn mỗi entry (key + con trỏ) chỉ vài chục byte, m thường lên tới **hàng trăm**.

Ước lượng (giả định để tính, không phải con số của engine nào): key `bigint` 8 byte cộng con trỏ và header, khoảng 20–30 byte mỗi entry ⇒ page 16 KB chứa cỡ **500** entry. Khi đó:

| Số tầng | Số page leaf tới được | Số key (nếu leaf cũng chứa ~500 key) |
|---|---|---|
| 1 (chỉ root) | 1 | 500 |
| 2 | 500 | 250.000 |
| 3 | 250.000 | 125 triệu |
| 4 | 125 triệu | 62,5 tỷ |

Vì sao cây cân bằng thì log(n)? Đọc ngược bảng trên. Mỗi tầng nhân số page tới được lên m lần, nên cây h tầng chứa được khoảng m^h key. Muốn chứa n key thì cần m^h ≥ n, tức **h ≈ log_m(n)**: chiều cao là số lần phải nhân m để vượt n. Phép tính đúng nhờ hai điều: cây cân bằng nên mọi đường đi dài đúng h, và split chỉ chia đôi page nên page vừa tách vẫn còn khoảng nửa đầy, cơ số thực tế ít nhất cỡ m/2 (vẫn hàng trăm) chứ không tụt về 2. Với 100 triệu dòng: log₂ ≈ 27 tầng (cây nhị phân), còn log₅₀₀ ≈ **3** tầng. Thực tế key dài hơn (chuỗi `email`) và page không đầy hoàn toàn, nên use-the-index-luke ghi nhận index hàng triệu dòng thường sâu **4–5** tầng. Tóm lại: **khoảng 3–5 tầng** (tính ra ~3, thực tế 4–5), vẫn là vài page thay vì một triệu.

Hệ quả phụ: gần như toàn bộ index là leaf. Tài liệu PostgreSQL ghi "thông thường hơn 99% số page là leaf page", nên vài tầng trên cùng nhỏ và thường nằm sẵn trong buffer cache.

## B+tree: leaf nối nhau cho range scan

Biến thể database dùng là **B+tree**: mọi key thật nằm ở leaf, và các leaf cùng tầng được **nối với nhau thành danh sách liên kết hai chiều**:

```mermaid
flowchart LR
  L7["leaf page 7: 40 42 47"] <--> L8["leaf page 8: 52 58 61"] <--> L9["leaf page 9: 66 70 75"]
```

Nhờ vậy, `WHERE created_at BETWEEN ... AND ...` hay `ORDER BY` chỉ cần:

1. Đi root → leaf để tìm điểm bắt đầu (vài page).
2. Đi ngang sang leaf kế bên, đọc key theo thứ tự cho tới khi vượt quá điểm cuối.

Không cần quay lại root cho mỗi key, và kết quả đã sẵn thứ tự, nên đọc xuôi hay ngược đều được.

### So với B-tree "cổ điển" trong sách

Sách cấu trúc dữ liệu định nghĩa **B-tree cổ điển** khác: *mọi* node, kể cả root và internal, đều giữ key thật kèm dữ liệu, và mỗi key xuất hiện đúng một lần trong cả cây.

```mermaid
flowchart TD
  R["root: 40* | 80*"] --> A["15* | 28*"]
  R --> B["52* | 66*"]
  R --> C["91*"]
```

Dấu `*` nghĩa là key thật, có con trỏ tới dòng. Tìm 40 thì dừng ngay ở root. Trong B+tree, 40 ở root chỉ là *bản sao* làm separator, key thật nằm ở leaf page 7, nên lần tìm nào cũng đi tới leaf. Xoá dòng có key 40 thì separator 40 ở root vẫn có thể ở lại, vì nó vẫn chia đúng hai nhánh.

| | B-tree cổ điển | B+tree |
|---|---|---|
| Dữ liệu nằm ở | mọi tầng | chỉ leaf |
| Range scan | phải đi lên xuống giữa các tầng | xuống leaf một lần rồi đi ngang |
| Fan-out internal | thấp hơn, vì page còn chứa dữ liệu | cao nhất, chỉ key + con trỏ |
| Chi phí mỗi lần tìm | có lúc dừng sớm | luôn đúng bằng chiều cao cây |

Lợi thế "dừng sớm" gần như vô nghĩa vì hơn 99% page là leaf. Lý do mạnh nhất nằm ở InnoDB: leaf của primary key chứa cả dòng, nếu internal cũng phải chứa dòng thì fan-out tụt mạnh và cây cao lên. Vì vậy khi tài liệu PostgreSQL hay MySQL nói "B-tree index", cấu trúc thật là B+tree.

```sql
CREATE INDEX idx_users_email ON users (email);
CREATE INDEX idx_orders_created ON orders (created_at);

-- Point lookup: root -> internal -> leaf, vài page
SELECT id, name FROM users WHERE email = 'an@x.vn';

-- Range scan: tìm leaf đầu tiên, rồi đi ngang qua các leaf kế tiếp
SELECT id, total FROM orders
WHERE created_at BETWEEN '2026-12-01' AND '2026-12-07'
ORDER BY created_at;
```

## Cái giá và giới hạn

Index không miễn phí: mỗi lần ghi thường phải cập nhật thêm các cây index, và index chiếm thêm đĩa lẫn buffer cache. **Selectivity** là tỉ lệ dòng một điều kiện giữ lại: tỉ lệ càng nhỏ, điều kiện càng *chọn lọc*. Điều kiện **kém chọn lọc** (như `is_active = true` khớp nửa bảng) thường bị **planner** (bộ phận chọn cách chạy query) bỏ qua. Chi tiết và cách đọc `EXPLAIN` ở [[be-04-index-cost-explain|bài 4]]. Index nhiều cột thì thứ tự cột quyết định index dùng được cho query nào, xem [[be-03-composite-covering-index|bài 3]].

## Tóm tắt để giải thích lại cho người khác

- Database đọc theo page, nên chi phí = số page phải đọc.
- B-tree là cây của các page: root → internal → leaf, mỗi page chứa hàng trăm key đã sắp xếp.
- Cây luôn cân bằng vì nó lớn bằng split và chỉ cao thêm ở root.
- Fan-out hàng trăm ⇒ m^h ≥ n ⇒ chiều cao ≈ log_m(n), khoảng 3–5 tầng cho hàng trăm triệu dòng.
- Leaf nối nhau ⇒ range scan và `ORDER BY` rẻ.
- "B-tree index" trong database thực chất là B+tree: dữ liệu chỉ ở leaf, root/internal chỉ là biển chỉ đường.
