---
id: be-013-migrations
domain: be
title: "Database migration: schema là code có version"
order: 13
section: Relational Databases
roadmap: https://roadmap.sh/backend
sources:
  - https://guides.rubyonrails.org/active_record_migrations.html
  - https://documentation.red-gate.com/fd/migrations-271585107.html
  - https://www.red-gate.com/hub/product-learning/flyway/exploring-the-flyway-schema-history-table/
  - https://www.postgresql.org/docs/current/sql-altertable.html
  - https://www.postgresql.org/docs/current/explicit-locking.html
  - https://www.postgresql.org/docs/current/sql-createindex.html
  - https://www.postgresql.org/docs/current/runtime-config-client.html
  - https://www.postgresql.org/docs/current/functions-info.html
  - https://wiki.postgresql.org/wiki/Transactional_DDL_in_PostgreSQL:_A_Competitive_Analysis
  - https://dev.mysql.com/doc/refman/8.4/en/innodb-online-ddl-operations.html
  - https://dev.mysql.com/doc/refman/8.4/en/innodb-online-ddl-performance.html
  - https://dev.mysql.com/doc/refman/8.4/en/implicit-commit.html
  - https://martinfowler.com/bliki/ParallelChange.html
preQuestions:
  - "Bạn đổi tên cột `name` thành `full_name` bằng một lệnh `ALTER TABLE ... RENAME COLUMN` rồi deploy code mới. Trong vài phút rolling deploy, các instance còn chạy code cũ sẽ ra sao?"
  - "Trên PostgreSQL, một `ALTER TABLE` mất 0,1 giây nhưng bảng đang có một transaction mở từ 10 phút trước chưa commit. `ALTER TABLE` chạy ngay, hay phải chờ? Và trong lúc đó các `SELECT` mới vào bảng ra sao?"
---
# Database migration: schema là code có version

## Vấn đề: schema cũng thay đổi, và có nhiều bản database

Code thay đổi qua commit, nhưng **schema** (cấu trúc bảng, cột, index, constraint) nằm trong database. Bạn có database trên máy mình, của đồng nghiệp, staging, production. Nếu mỗi người tự gõ `ALTER TABLE` bằng tay, sẽ không ai biết chắc database nào đang ở "phiên bản" nào, và code mới có thể chạy trên schema cũ.

**Schema migration** giải quyết bằng cách coi mỗi thay đổi schema là **một file code có version**, commit vào Git cùng với code dùng nó, và để **công cụ** áp chúng theo đúng thứ tự trên mọi môi trường.

## Cơ chế: file có version + bảng ghi sổ

Mỗi migration là một file có **version** tăng dần trong tên. Rails dùng timestamp UTC, ví dụ `20261212090000_add_email_to_users.rb`. Flyway dùng `V1__create_users.sql`, `V2__add_email.sql`. Thứ tự version chính là thứ tự chạy.

Mấu chốt nằm ở **bảng ghi sổ** trong chính database đó: Rails dùng bảng `schema_migrations` (cột `version`), Flyway dùng `flyway_schema_history` (version, mô tả, **checksum**, thời điểm, người chạy, thành công hay không). Khi bạn chạy lệnh migrate:

1. Công cụ đọc danh sách file migration trong repo.
2. Đọc bảng ghi sổ để biết version nào **đã chạy** trên database này.
3. Chạy lần lượt các file **chưa chạy** (pending) theo thứ tự version.
4. Sau mỗi file thành công, **ghi version đó vào bảng ghi sổ**.

```mermaid
flowchart LR
  F["Thư mục migrations: V1 V2 V3 V4"] --> T["Tool migrate"]
  H["Bảng ghi sổ: V1 V2 đã chạy"] --> T
  T -->|"chạy V3 rồi V4"| DB[("Database")]
  T -->|"ghi V3 V4"| H
```

Hệ quả quan trọng:

- Cùng một bộ file, database nào cũng tiến tới cùng một schema, dù đang ở version nào.
- **Đừng sửa một migration đã chạy.** Bảng ghi sổ chỉ nhớ *version*, nên file đã sửa sẽ không chạy lại trên database đã có version đó. Flyway còn tính lại checksum của mọi file đã áp và báo lỗi nếu file bị sửa. Muốn đổi gì, hãy viết **migration mới**.

## Up, down và rollback

Một migration thường có hai chiều: **up** áp thay đổi, **down** hoàn tác. Rails yêu cầu: chạy `up` rồi `down` thì schema phải trở về như cũ; nhiều thao tác (như `add_column`) Rails tự suy ra chiều ngược nên chỉ cần viết `change`. `bin/rails db:rollback` chạy `down` của migration mới nhất.

Không phải thứ gì cũng đảo ngược được. `DROP COLUMN` xoá dữ liệu; `down` chỉ tạo lại *cột rỗng*. Khi đó migration nên khai báo là **irreversible** (Rails: raise `ActiveRecord::IrreversibleMigration` trong `down`). Thực tế ở production, người ta hiếm khi chạy `down`: sửa lỗi bằng một migration mới đi *tới*, an toàn hơn.

**Transaction quanh migration** tuỳ database:

- **PostgreSQL** hỗ trợ DDL trong transaction: `BEGIN; CREATE TABLE ...; ROLLBACK;` thì bảng biến mất. Migration lỗi giữa chừng được hoàn tác sạch. (Ngoại lệ: vài lệnh như `CREATE INDEX CONCURRENTLY` không được chạy trong transaction block.)
- **MySQL**: `ALTER TABLE`, `CREATE TABLE`, `CREATE INDEX` gây **implicit commit**. Migration có 3 lệnh mà lỗi ở lệnh thứ 3 thì 2 lệnh đầu đã nằm lại; bạn phải tự dọn. Rails ghi rõ: trên database không hỗ trợ DDL transaction, phần đã thành công sẽ không được rollback.

## Phần nguy hiểm: lock khi ALTER TABLE

Migration không chỉ đúng hay sai; nó còn có thể **làm đứng production**.

**PostgreSQL.** Theo tài liệu (bản 19), `ALTER TABLE` lấy lock **ACCESS EXCLUSIVE** trừ khi ghi chú khác. Lock này xung đột với **mọi** mode, kể cả ACCESS SHARE mà một `SELECT` thường lấy: trong lúc nó được giữ, đến đọc cũng bị chặn. Bao lâu thì tuỳ việc phải làm:

| Thao tác (PostgreSQL) | Chi phí theo tài liệu |
|---|---|
| `ADD COLUMN` không default, hoặc default **non-volatile** | Chỉ sửa metadata, rất nhanh kể cả bảng lớn |
| `ADD COLUMN ... DEFAULT clock_timestamp()` (volatile) | **Rewrite** toàn bảng và index |
| `ALTER COLUMN ... TYPE` | Thường **rewrite** bảng và index, có thể cần gấp đôi dung lượng đĩa |
| `ADD CONSTRAINT ... CHECK` / `SET NOT NULL` | **Scan** toàn bảng để kiểm tra (không rewrite) |
| `CREATE INDEX` thường | Chặn **ghi** (đọc vẫn được) suốt quá trình build |

Ngay cả lệnh "nhanh" cũng phải **chờ lấy được lock** trước. Nếu một transaction cũ đang đọc bảng mà chưa commit, `ALTER TABLE` đứng chờ. Mặc định PostgreSQL chờ vô hạn (`lock_timeout` mặc định 0, nghĩa là tắt). Tệ hơn: trong lúc chờ, yêu cầu ACCESS EXCLUSIVE đứng trong hàng đợi lock, và mọi lệnh đến sau xung đột với nó (kể cả `SELECT` thường) phải xếp hàng **sau** nó. Tài liệu PostgreSQL (`pg_blocking_pids`) gọi đây là *soft block*. Một transaction quên commit + một ALTER "0,1 giây" = cả bảng đứng, giống bẫy MySQL bên dưới. Vì vậy đặt giới hạn rồi thử lại khi bị huỷ:

```sql
SET lock_timeout = '3s';   -- chờ lock quá 3s thì huỷ lệnh, không treo
ALTER TABLE users ADD COLUMN email text;
```

**MySQL (InnoDB 8.4)** có online DDL với `ALGORITHM`: `INSTANT` (chỉ đổi metadata, mặc định khi được hỗ trợ, ví dụ thêm hay xoá cột), `INPLACE` (thêm secondary index, cho phép ghi đồng thời), `COPY` (đổi kiểu dữ liệu cột: copy bảng, **không** cho DML đồng thời). Nhưng kể cả online DDL vẫn cần một **exclusive metadata lock** (MDL: lock trên *định nghĩa* bảng, mọi câu truy cập bảng đều phải lấy MDL dạng shared) trong chốc lát. MySQL có cùng cái bẫy, tài liệu mô tả rõ: session 1 mở transaction đã `SELECT` bảng; session 2 chạy `ALTER TABLE` phải chờ; session 3 chỉ `SELECT` thôi cũng **bị chặn** sau yêu cầu lock đang chờ của session 2 (`Waiting for table metadata lock`). Một transaction quên commit + một migration "nhanh" = cả bảng đứng.

Cách làm an toàn hơn cho các thao tác nặng:

```sql
-- PostgreSQL: index không chặn ghi (không chạy được trong transaction)
CREATE INDEX CONCURRENTLY idx_users_email ON users (email);

-- PostgreSQL: NOT NULL mà không scan dưới lock nặng
ALTER TABLE users ADD CONSTRAINT users_email_nn
  CHECK (email IS NOT NULL) NOT VALID;        -- chỉ kiểm tra dòng mới
ALTER TABLE users VALIDATE CONSTRAINT users_email_nn;  -- SHARE UPDATE EXCLUSIVE
ALTER TABLE users ALTER COLUMN email SET NOT NULL;     -- có CHECK hợp lệ nên bỏ qua scan
-- PG 18+: có thể ADD CONSTRAINT ... NOT NULL email NOT VALID rồi VALIDATE
```

`CREATE INDEX CONCURRENTLY` đổi lại phải scan bảng hai lần và chờ các transaction cũ; nếu thất bại, nó để lại một index **INVALID** cần `DROP` rồi làm lại.

## Zero-downtime: expand – contract

Câu hỏi mở đầu: `RENAME COLUMN` rồi deploy. Trong lúc **rolling deploy** (thay instance lần lượt, nên code cũ và code mới chạy song song vài phút), instance cũ vẫn `SELECT name` ⇒ lỗi ngay khi migration chạy. Lệnh ALTER không chậm, nhưng **code cũ và schema mới không tương thích**.

Pattern **expand – contract** (Martin Fowler gọi là *parallel change*) tách thay đổi phá vỡ tương thích thành ba pha, mỗi pha một lần deploy:

```mermaid
flowchart LR
  E["1 Expand: thêm cột full_name, code ghi cả hai cột"] --> M["2 Migrate: backfill dữ liệu cũ, code chuyển sang đọc full_name"]
  M --> C["3 Contract: không còn ai dùng name, DROP cột name"]
```

1. **Expand**: thêm cái mới *bên cạnh* cái cũ. Migration `ADD COLUMN full_name` (nhanh). Code mới ghi cả `name` lẫn `full_name`, vẫn đọc `name`. Code cũ không biết `full_name` nhưng vẫn chạy.
2. **Migrate**: backfill dữ liệu cũ theo **từng lô nhỏ** (`UPDATE ... WHERE id BETWEEN ...`) để không giữ lock lâu, rồi deploy code đọc `full_name`.
3. **Contract**: khi chắc chắn không còn instance nào dùng `name`, migration `DROP COLUMN name`.

Ở mọi thời điểm, **cả code phiên bản N lẫn N+1 đều chạy được trên schema hiện tại**. Đổi lại: ba lần deploy thay vì một, và phải nhớ dọn pha 3.

## Khi nào cần cẩn thận đến mức này

- Bảng nhỏ, hệ thống nội bộ, có maintenance window: một migration thẳng là đủ.
- Bảng lớn, traffic liên tục, rolling deploy: kiểm tra từng lệnh xem nó **lấy lock gì, có rewrite hay scan không**, đặt `lock_timeout`, và tách thay đổi phá vỡ tương thích bằng expand – contract.
- Migration thường chạy tự động như một bước trong pipeline deploy, xem [[be-056-ci-cd|CI/CD]]. ORM thường sinh sẵn file migration, xem [[be-058-orms|ORM]].

## Tóm tắt để giải thích lại

- Migration = file thay đổi schema có version, nằm trong Git; bảng ghi sổ trong DB nhớ version nào đã chạy.
- Không sửa migration đã chạy; viết migration mới. `down` không cứu được dữ liệu đã xoá.
- PostgreSQL có DDL transaction; MySQL DDL implicit commit.
- `ALTER TABLE` trên PostgreSQL mặc định lấy ACCESS EXCLUSIVE, chặn cả `SELECT`, **kể cả khi nó còn đang chờ lock**; lệnh nặng còn rewrite hoặc scan bảng. Luôn đặt `lock_timeout`.
- Thay đổi phá vỡ tương thích ⇒ expand, migrate, contract để code cũ và mới cùng chạy được.

## Roadmap.sh

> Database migrations are structured scripts that incrementally update a database schema to a new version. They provide a controlled and repeatable way to evolve the database structure as an application changes, ensuring data integrity and consistency across different environments. These scripts typically include instructions for creating, altering, or deleting tables, columns, indexes, and other database objects.
>
> — roadmap.sh/backend, node "Migrations"

Links: https://en.wikipedia.org/wiki/Schema_migration · https://www.dbvis.com/thetable/introduction-to-database-migration-a-beginners-guide/
