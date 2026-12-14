---
id: be-03-composite-covering-index
domain: be
title: "Composite & covering indexes: column order decides everything"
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
  - "The orders table has an index on (customer_id, created_at). Will the query `WHERE created_at > '2026-01-01'` (no filter on customer_id) read a small slice of the index or almost all of it?"
  - "Given two indexes, (created_at, customer_id) and (customer_id, created_at), which is better for `WHERE customer_id = 42 AND created_at > '2026-01-01'`? Guess before reading."
---
# Composite & covering indexes: column order decides everything

A quick recap from [[be-01-database-indexes|lesson 1]]: a B-tree index is a tree of **nodes**, each node being one **page** (the fixed-size block a database reads/writes in one go: 8 KB in PostgreSQL, 16 KB by default in InnoDB). Walking from the **root** (top node) down to a **leaf** (bottom-level node) costs a few page reads. The **entries** (key + pointer-to-row pairs) in the leaves are **sorted** and the leaves are linked, so reading a contiguous range is very cheap.

When an index has **several columns**, what does "sorted" mean, and why can only some queries use it?

## The problem

An `orders` table with tens of millions of rows. The most common query:

```sql
SELECT id, total FROM orders
WHERE customer_id = 42 AND status = 'paid' AND created_at > '2026-01-01'
ORDER BY created_at;
```

We want **one** index that lets the database go straight to exactly the slice it needs, in exactly the `ORDER BY` order, and ideally without opening the table at all.

## The mechanism: a composite index is sorted like a phone book

A **composite index** (a multi-column index; use-the-index-luke calls it a *concatenated index*) `(a, b, c)` is still **one** B-tree. Each entry's key is the tuple `(a, b, c)`, and the tree sorts by comparing left to right: compare `a` first; only if `a` is equal compare `b`; only if `b` is also equal compare `c`.

It's like a paper phone book sorted by `(last name, first name, district)`. These are consecutive entries in a leaf of the index `(last_name, first_name, district)`:

| # | last_name | first_name | district |
|---|---|---|---|
| 1 | Jones | Anna | 1 |
| 2 | Jones | Ben | 3 |
| 3 | Smith | Anna | 7 |
| 4 | Smith | Anna | 10 |
| 5 | Smith | Ben | 1 |
| 6 | Smith | Chloe | 5 |
| 7 | Taylor | Anna | 2 |

It follows that:

- `last_name = 'Smith'` → rows 3–6 **sit together**. Walk the tree to row 3, read until "Smith" ends.
- `last_name = 'Smith' AND first_name = 'Anna'` → rows 3–4, also together, an even narrower slice.
- `first_name = 'Anna'` alone → rows 1, 3, 4, 7: **scattered across** the index. `first_name` is only sorted *within* each `last_name` group, so there's no start/end point to walk the tree to.

That's the **leftmost prefix** rule: the index `(a, b, c)` can be used to search by `(a)`, `(a, b)`, `(a, b, c)` — a *left prefix* of its column list. It isn't a rule someone decreed; it's a **consequence of the sort order**.

```mermaid
flowchart TD
  Q["Does WHERE have a condition on a?"] -->|no| S["No contiguous slice: full index scan, seq scan or skip scan"]
  Q -->|"a = constant"| B["b = ?"]
  Q -->|"a > constant"| R["Slice bounded by a only, b just filters each entry"]
  B -->|yes| C["Slice bounded by a and b, consider c next"]
  B -->|"b > constant"| D["Slice bounded by a and b, stop at b"]
  B -->|no| E["Slice bounded by a only"]
```

## Equality first, range last

What happens with a **range** condition (`>`, `<`, `BETWEEN`)? Back to the phone book:

- `a = ? AND b > ?`: within a fixed `a` group, `b` is sorted → still one contiguous slice. Both columns **bound the slice**.
- `a > ? AND b = ?`: the rows with `a > ?` are contiguous, but within that slice `b` repeats for every value of `a` (just as `first_name = 'Anna'` appears under every surname). Only **`a` bounds the slice**; `b` is checked on every entry read.

The PostgreSQL docs put it precisely: equality (`=`) constraints on the leading columns, plus any inequality constraint on **the first column that has no `=` constraint**, limit the portion of the index that is scanned. Conditions on columns to the right of these are still checked *in the index* (saving visits to the table for non-matching rows), but they **don't necessarily reduce** the portion that has to be scanned. use-the-index-luke calls these **access predicates** (the start/end points) and **filter predicates** (filtering along the way).

Hence the rule: **equality columns first, range column last**. For the opening query, `(customer_id, status, created_at)` bounds the slice with all three columns; put `created_at` first and you'd read the orders of every customer after that date and then filter.

## ORDER BY for free

Entries are already sorted, so reading the index in order gives sorted results for free. With `ORDER BY … LIMIT n`, an index that matches the order lets you take the first n rows without reading the rest.

- `WHERE customer_id = 42 AND status = 'paid' ORDER BY created_at` → within the fixed group, `created_at` is already ordered: **no sort step needed**.
- `WHERE customer_id > 40 ORDER BY created_at` → `created_at` is only ordered within each `customer_id`; merging several groups means sorting again.
- An index can be read backwards for `DESC`, but `ORDER BY x ASC, y DESC` needs an index declared `(x ASC, y DESC)` (or both reversed).

## Choosing column order: right prefix first, selectivity second

**Selectivity** (recall lesson 1) is the fraction of rows a condition keeps: the smaller the fraction, the more *selective* the condition; **cardinality** is the number of distinct values in a column. Priorities:

1. **Which queries need which prefix.** use-the-index-luke: the most important thing is choosing an order so the index can be used *as often as possible*. Is there a query that filters only on `customer_id`? Put it first so one index serves both.
2. **Equality first, range last** (above).
3. **Selectivity is only a tie-breaker.** When every column is compared by equality, changing the order doesn't change the number of entries read — it's the same slice, just in a different place. The leading column's cardinality only matters when some query filters on the leading column *alone* (e.g. with `is_active` first, `WHERE is_active = true` still matches half the table).

## Covering indexes and index-only scans

Having found the entries, the database usually still has to **open the table** to fetch the remaining columns, and each row may sit on a different page. If every column the query needs is already in the index, you have a **covering index**, and the plan is an **index-only scan**: the table isn't read.

**PostgreSQL.** The table is a **heap** (rows stored in no particular order). There are two ways for an index to "cover":

```sql
-- total, id only ride along in the leaves, they aren't keys
CREATE INDEX orders_cust_status_created
  ON orders (customer_id, status, created_at) INCLUDE (total, id);
```

`INCLUDE` (available since PostgreSQL 11) adds **non-key** columns: they aren't used for searching, don't take part in uniqueness, and just sit in the leaves to be read out. You must include `id` too (the query needs it) because a Postgres index doesn't automatically contain the PK. An index can have at most 32 columns, `INCLUDE` columns counted. Beware of wide columns: the index bloats and searches can get slower.

A condition few people know: a Postgres index **stores no visibility information** (may the current transaction see this row?). An index-only scan checks the **visibility map** — one bit per heap page meaning "every row on this page is visible to every transaction". Bit set → skip the heap. Bit clear (the page was recently modified) → the heap must still be opened, no better than a regular index scan. **VACUUM** (PostgreSQL's periodic cleanup process, usually run automatically as autovacuum) is what sets these bits again, so on a write-heavy table where vacuum can't keep up, "index-only" is index-only in name only. Reading this number in `EXPLAIN ANALYZE` is saved for [[be-04-index-cost-explain|lesson 4]].

**MySQL InnoDB.** As [[be-02-clustered-index|lesson 2]] explained, every secondary index entry already contains **the primary key columns**. So with an index on `(customer_id)`, the query `SELECT id, customer_id FROM orders WHERE customer_id = 42` (`id` is the PK) is already covered without adding anything. InnoDB has no `INCLUDE`; to cover another column, put it into the key. When a query is covered, `EXPLAIN`'s `Extra` column says **`Using index`**: only the index tree is read, no extra row lookup.

## The exception: skip scan

Some engines "get around" the leftmost prefix with a **skip scan**: given an index `(a, b)` and `WHERE b = ?`, it jumps to each distinct value of `a` in turn and searches for `b` within that group. MySQL has had it since 8.0.13 (only when many conditions are met). PostgreSQL added B-tree skip scan in version 18, and the docs say it's usually only worthwhile when the leading column has **very few** distinct values. Don't design indexes around it.

## A complete example

```sql
CREATE INDEX orders_cust_status_created
  ON orders (customer_id, status, created_at) INCLUDE (total, id);

-- slice bounded by all 3 columns, no sort, can be index-only
SELECT id, total FROM orders
WHERE customer_id = 42 AND status = 'paid' AND created_at > '2026-01-01'
ORDER BY created_at;

-- only customer_id bounds the slice (barring skip scan); created_at filters each entry
SELECT id FROM orders WHERE customer_id = 42 AND created_at > '2026-01-01';

-- no prefix (barring skip scan)
SELECT id FROM orders WHERE status = 'paid';
```

The second query skips `status`, so `created_at` isn't contiguous within the `customer_id = 42` group; if that's a main query, add an index on `(customer_id, created_at)`.
