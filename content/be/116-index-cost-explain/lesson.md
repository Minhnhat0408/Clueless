---
id: be-04-index-cost-explain
domain: be
title: "The cost of indexes & reading EXPLAIN"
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
  - "The `orders` table has 6 indexes. An `UPDATE` changes only the `note` column (which isn't in any index). Does PostgreSQL have to write to any index?"
  - "You run `EXPLAIN ANALYZE DELETE FROM orders WHERE id = 1` to look at the plan. Does the row actually get deleted?"
---
# The cost of indexes & reading EXPLAIN

Two questions: **what does an index cost**, and **how do you know whether the database uses it**.

A quick recap from [[be-01-database-indexes|lesson 1]]: a **page** is the fixed-size block a database reads/writes in one go (8 KB in PostgreSQL, 16 KB by default in InnoDB). A B-tree index is a tree of pages: the **root** at the top, **leaves** at the bottom holding sorted keys. Finding a key = walking from root to leaf, a few page reads.

## 1. Every write has to write the indexes too

An index is a **sorted copy** of a few columns. A table with 6 indexes stores every row in 7 places (the table + 6 trees):

- **`INSERT`**: write the row into the table (PostgreSQL: find a heap page with room; InnoDB: the table is itself a tree, see lesson 2), then for **each** index walk from the root to the right leaf to insert the key in its sorted position.
- **`DELETE`**: PostgreSQL only marks the row as dead in the table; the index entries are cleaned up later by VACUUM. InnoDB delete-marks the entries and purge cleans them up later. No immediate cost, but it leaves garbage to clean up.
- **`UPDATE`**: InnoDB delete-marks the old entry and inserts a new one in the secondary indexes whose columns changed. PostgreSQL creates a new row version, so unless it's a HOT update (below), **every** index gets a new entry, even indexes that don't contain the changed column.

**Page split**: if the leaf to insert into is full, it's split into two pages and the parent node must add a pointer, possibly rippling up to the root. Every split means extra I/O (why random PKs make splits worse: [[be-02-clustered-index|lesson 2]]).

Three more hidden costs:
- **Disk space**: each index is a separate tree on disk.
- **Buffer cache**: the RAM holding "hot" pages is shared between the table and every index; surplus indexes push useful pages out of the cache.
- **WAL / redo log**: every page change is logged first (for crash recovery and replication). Index changes generate log too, and replicas have to replay it.

### Two mechanisms that reduce the cost

**HOT update (PostgreSQL).** As above, an ordinary update gives every index a new entry. The exception is a **HOT update**:

- Conditions: the `UPDATE` **changes no indexed column**, and **the page holding the old row has enough room** for the new version.
- Then no new index entry is needed: the index still points to the old location and is forwarded. So changing `note` usually touches no index; but if the page is already full, that update isn't HOT and **all 6 indexes** get a new entry.
- Lowering `fillfactor` to leave free space on pages makes HOT happen more often; the `n_tup_hot_upd` column in `pg_stat_user_tables` shows the rate. An index on a frequently updated column **costs you HOT** for those updates.

**Change buffer (InnoDB).** InnoDB can buffer changes to **secondary index** pages that aren't in the buffer pool and merge them later, to avoid random disk reads. But MySQL 8.4 defaults to `innodb_change_buffering = none`, i.e. it's off.

## 2. When NOT to add an index

- **Small tables**: with a few pages, reading everything is cheaper than walking a tree.
- **Poorly selective conditions** (selectivity, see lesson 1, is the fraction of rows a condition keeps): if `status = 'active'` matches 60% of the table, going through the index still touches almost every page; reading sequentially is cheaper.
- **Write-heavy, read-light tables** (logs, events): every index multiplies the cost of each write.
- **Queries that wrap the column in a function or cast it**: an index on `email` doesn't help `WHERE lower(email) = ?`. You need an **expression index** on `(lower(email))`, and that expression has to be recomputed on every insert and every non-HOT update.
- **Duplicate or unused indexes**: an index on `(a)` is redundant when `(a, b)` exists (unless `(a)` is UNIQUE; leftmost prefix, see [[be-03-composite-covering-index|lesson 3]]). Find dead indexes with `pg_stat_user_indexes.idx_scan` (how many times the index was scanned) or MySQL's `sys.schema_unused_indexes` view. Only trust them once the server has run long enough under real workload.

```sql
-- PostgreSQL: indexes never scanned since the last stats reset
SELECT relname, indexrelname, idx_scan
FROM pg_stat_user_indexes
WHERE idx_scan = 0;
```

## 3. Reading EXPLAIN

The **planner** estimates the cost of several ways to run a query (scan the whole table, use index A, index B…) and picks the cheapest. `EXPLAIN` prints the chosen plan.

- `EXPLAIN query`: **plans only**, doesn't run anything. All numbers are estimates.
- `EXPLAIN ANALYZE query`: **actually runs it**, then also prints real timings and row counts. With `INSERT/UPDATE/DELETE`, data **really is modified**. To stay safe: `BEGIN; EXPLAIN ANALYZE ...; ROLLBACK;`
- `BUFFERS`: the number of pages found in cache (`shared hit`) and read from outside (`read`). Since PostgreSQL 18, `EXPLAIN ANALYZE` includes `BUFFERS` automatically.

Each node shows `cost=A..B rows=N width=W`. `A` is the **startup cost** (before the first row is returned), `B` the **total cost** (running to completion). The units are arbitrary, by convention 1 = one sequential page read (`seq_page_cost`). A parent node's cost includes its children's costs. `rows` is the **estimated** number of rows the node returns; compare it with `actual ... rows=` to see whether the planner guessed right.

### One query through three plans

The `orders` table has about 1 million rows. The query:

```sql
SELECT id, total FROM orders WHERE customer_id = 42;
```

**Plan 1, no index yet** (*illustrative, not real measurements*):

```text
Seq Scan on orders  (cost=0.00..20834.00 rows=20 width=12) (actual time=0.9..85.1 rows=18 loops=1)
  Filter: (customer_id = 42)
  Rows Removed by Filter: 999982
```

**Seq Scan** = read every page of the table and filter every row (in practice you'll often see `Gather` + `Parallel Seq Scan`).

**Plan 2, after `CREATE INDEX idx_orders_customer ON orders (customer_id);`** (*illustrative*):

```text
Bitmap Heap Scan on orders  (cost=4.6..80.3 rows=20 width=12) (actual time=0.03..0.09 rows=18 loops=1)
  Recheck Cond: (customer_id = 42)
  ->  Bitmap Index Scan on idx_orders_customer  (cost=0.00..4.6 rows=20 width=0)
        Index Cond: (customer_id = 42)
```

The **Bitmap Index Scan** walks the index and collects the locations of matching rows; the **Bitmap Heap Scan** sorts those locations into physical order before reading the table, so each page is read only once instead of jumping back and forth. When only 1 row matches you'll see an **Index Scan**: walk the index and read the table immediately, in index order.

**Plan 3, add a covering index `CREATE INDEX idx_orders_customer_cov ON orders (customer_id) INCLUDE (id, total);`** (*illustrative*):

```text
Index Only Scan using idx_orders_customer_cov on orders  (cost=0.42..4.8 rows=20 width=12) (actual time=0.02..0.03 rows=18 loops=1)
  Index Cond: (customer_id = 42)
  Heap Fetches: 0
```

**Index Only Scan**: every column the query needs is in the index ([[be-03-composite-covering-index|lesson 3]]). Pages not yet marked all-visible in the visibility map still require reading the table; that count shows up as **Heap Fetches**, and a high number usually means the table needs a `VACUUM`.

MySQL's `EXPLAIN` prints a table; the columns to look at: `type` (access method), `key` (chosen index), `rows` (estimated rows to examine), `Extra`. The same three steps (*illustrative*):

| Step | `type` | `key` | `rows` | `Extra` |
|---|---|---|---|---|
| No index | `ALL` (full scan) | NULL | ~1000000 | Using where |
| Index `(customer_id)` | `ref` | idx_orders_customer | 20 | |
| Index `(customer_id, total)` | `ref` | idx_orders_cust_total | 20 | Using index |

Other common `type` values: `const` (PK/unique lookup by a constant, at most one row), `range` (`BETWEEN`, `>`, `IN`). `Using index` = only the index is read, the table isn't touched.

## 4. Why the planner ignores your index

```mermaid
flowchart TD
  Q[Query with WHERE] --> U{"Can an index serve this condition?"}
  U -- "No: function, cast, LIKE '%x'" --> S[Seq Scan]
  U -- Yes --> E{"How many rows estimated?"}
  E -- "Very few" --> I[Index Scan]
  E -- "Moderate" --> B[Bitmap Heap Scan]
  E -- "Most of the table" --> S
```

1. **Too many matching rows.** The PostgreSQL docs have an example: `unique1 < 7000` on a 10,000-row table gives a Seq Scan, `< 100` gives a Bitmap scan, `= 42` gives an Index Scan.
2. **Stale statistics.** The planner estimates from **statistics**. They aren't updated on every write but are collected by `ANALYZE` (manual or background auto-analyze). After a bulk load, estimated `rows=` can be far off from actual: run `ANALYZE orders;`.
3. **A function wrapping the column**: `WHERE date(created_at) = '2026-12-01'`. Rewrite it as a range `created_at >= ... AND created_at < ...`, or create an expression index.
4. **Implicit casts** (MySQL): `WHERE phone = 912345678` with `phone` a `VARCHAR` can't use the index, because many different strings (`'1'`, `' 1'`, `'1a'`) convert to the same number. Pass the right type: `'912345678'`.
5. **`LIKE '%abc'`**: a B-tree is sorted by leading characters, so with a leading wildcard it doesn't know where to start. `LIKE 'abc%'` works (in PostgreSQL, with a non-C locale you need an index with the `text_pattern_ops` operator class).
6. **`OR` across two columns**: `WHERE email = ? OR phone = ?`. One B-tree can't serve both columns. PostgreSQL can combine two separate indexes with `BitmapOr`; if one is missing, it falls back to a Seq Scan.

When a query is slow: `EXPLAIN ANALYZE` → find the node that takes the most time → if estimated `rows` is far from actual, `ANALYZE` → check for functions/casts/wildcards → only then add an index, remembering the costs from section 1.
