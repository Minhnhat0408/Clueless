---
id: be-02-clustered-index
domain: be
title: "Clustered vs secondary index: where the real data lives"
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
  - "A MySQL InnoDB table declares no PRIMARY KEY and has no UNIQUE index either. In what order do you think its rows are stored on disk?"
  - "Change the primary key of `orders` from `BIGINT AUTO_INCREMENT` to a random UUID (v4). Do INSERTs get faster, slower, or stay the same? Is it the same in MySQL and PostgreSQL?"
---
# Clustered vs secondary index: where the real data lives

In [[be-01-database-indexes|lesson 1]] we built the B+tree. A quick reminder of three words used throughout this lesson:

- **Page**: the fixed-size block a database reads/writes in one go. InnoDB defaults to 16 KB, PostgreSQL to 8 KB.
- **Node**: one page in the tree. The root is the topmost node; internal nodes hold only keys for routing.
- **Leaf**: the bottom level of nodes, where "the thing you're actually looking for" lives.

This lesson's question sits exactly in that phrase "the thing you're actually looking for": **does the leaf contain the whole data row, or just a pointer to it?** The answer differs between MySQL InnoDB and PostgreSQL, and it explains why the same schema performs differently on each.

## InnoDB: the table *is* a B+tree

In InnoDB there is no "table storage area" separate from the indexes. The table is stored as a B+tree sorted by the **primary key**, and **the leaves of that tree contain the entire row** (every column). This tree is called the **clustered index**: "clustered" because rows with nearby PKs sit next to each other in the same page.

Consequence: every InnoDB table has **exactly one** clustered index, because a data row can only live in one place. InnoDB chooses it in this order:

1. There is a `PRIMARY KEY` → use the PK.
2. No PK → use **the first `UNIQUE` index whose columns are all `NOT NULL`**.
3. Neither → InnoDB creates a hidden index `GEN_CLUST_INDEX` on a **monotonically increasing 6-byte row ID**, so rows are stored in insertion order. You can't query this column, but it's there.

Every other index you create (`CREATE INDEX idx_email ...`) is a **secondary index**. A secondary index's leaf does **not** contain the row, nor a physical address. It contains the indexed column value **plus the primary key value**.

Why store the PK rather than a page address? Because in a clustered index rows **move**: pages split and merge, and rows are shifted to other pages to keep the order. If secondary indexes stored page addresses, every move would require updating every secondary index. Storing the PK gives a "logical" address that never changes.

The price: a lookup through a secondary index has to **walk two trees**. For example `WHERE email = 'an@x.vn'`:

1. Walk from the root down to a leaf of `idx_email` → get `id = 42`.
2. Walk from the root down to a leaf of the clustered index with `id = 42` → get the whole row.

Each walk is a few page reads (lesson 1: a tree is usually only about 3–5 levels, depending on table size and key length). A PK lookup needs only walk 2, so **looking up by PK is the fastest path** in InnoDB.

## PostgreSQL: a heap + TID pointers

PostgreSQL does the opposite. Table data lives in a **heap**: a sequence of pages **not sorted by any key**. A new row goes into whichever page has room.

Each row has a physical address called a **TID** (also `ctid`), made of **page number + item number within the page**, e.g. `(42,3)`. Every index, including the primary key's, lives **separately** from the heap and its leaves store `key → TID`. The PostgreSQL docs say it outright: **all indexes in PostgreSQL are secondary indexes**. The PK is just an ordinary unique B-tree; it doesn't decide where rows live.

Looking up `WHERE email = 'an@x.vn'`:

1. Walk the `email` index tree → get TID `(42,3)`.
2. Read heap page 42, item 3 directly → get the row. No second tree to walk.

But step 2 is **random access**: matching entries sit next to each other in the index, while the corresponding rows may be scattered all over the heap. On top of that, PostgreSQL uses **MVCC**: it keeps several versions of a row, and each transaction sees only the version appropriate to it. **Visibility** information (may the current transaction see this version?) lives only in the heap, not in the index. So an index scan usually still has to touch the heap.

```mermaid
flowchart LR
  subgraph InnoDB
    S1["idx_email leaf: email → id 42"] --> C1["clustered index lookup id 42"]
    C1 --> R1["clustered leaf: whole row"]
  end
  subgraph PostgreSQL
    S2["idx_email leaf: email → TID 42,3"] --> H2["heap page 42, item 3: whole row"]
  end
```

| | InnoDB | PostgreSQL |
|---|---|---|
| Rows live in | clustered index leaves (by PK) | the heap, unsorted |
| Secondary index leaf stores | indexed columns + **PK** | indexed columns + **TID** |
| Lookup via secondary | 2 tree walks | 1 tree walk + 1 heap read |
| UPDATE / rows moving | secondary indexes unchanged when a row moves (page split) | UPDATE creates a new version (new TID): every index gets a new entry, except for HOT updates ([[be-04-index-cost-explain|lesson 4]]) |

### PostgreSQL's `CLUSTER` command is not a clustered index

`CLUSTER orders USING orders_created_at_idx;` rewrites the heap in that index's order **once**. Rows inserted/updated afterwards are **not** kept in order; to keep it you must re-run it periodically (and the command takes an `ACCESS EXCLUSIVE` lock, blocking both reads and writes while it runs).

## UUIDv4 as the primary key: why InnoDB suffers

In InnoDB, the primary key decides **which page a new row is written to**.

- **Increasing PK** (`AUTO_INCREMENT`): new rows always land in the rightmost leaf. When a page fills up, a new page is opened next to it. The MySQL docs: sequential inserts leave pages about **15/16** full (InnoDB leaves 1/16 for future updates). The "hot" pages are just the last few, which always stay in the buffer pool (the RAM area that caches pages).
- **Random PK** (an application-generated UUIDv4, 122 random bits): each new row lands in **an arbitrary leaf** of the tree. Consequences:
  - The target page has to be read into the buffer pool. If the table is larger than RAM, many inserts each cost a disk read.
  - A leaf in the middle of the tree that's already full has to **page split**: it becomes two half-full pages, and the parent node is updated.
  - The MySQL docs: random inserts leave pages **from 1/2 to 15/16** full. Same number of rows, but more pages, and less effective caching.
  - The buffer pool constantly has to evict pages to load others, and pages modified all over the place have to be flushed to disk all over the place.

There's more: **every secondary index carries the PK**. A `BIGINT` PK is 8 bytes; a UUID stored as binary is 16 bytes, and stored as a `CHAR(36)` string it's even bigger. A table with 5 secondary indexes has all 5 trees bloat accordingly.

The fix: use **time-ordered** ids. **UUIDv7** (RFC 9562) puts a millisecond Unix timestamp in the first 48 bits and fills the rest randomly. Consecutive values are close together, so inserts once again pile up at the end of the tree. ULID follows the same idea. PostgreSQL 18 ships a built-in `uuidv7()` function. Note that MySQL's `UUID()` generates **version 1** UUIDs (time-based), and `UUID_TO_BIN(uuid, 1)` swaps the time parts to the front so they index better. That swap only helps with v1 UUIDs.

**What about PostgreSQL?** The heap isn't sorted by key, so a random PK does **not** scramble where rows are placed. But the PK's B-tree (and any other index on a UUID column) still gets random inserts: it still splits and still wastes cache, it just doesn't drag whole data rows along.

## Choosing a primary key

- **Short**: because it's copied into every secondary index (InnoDB).
- **Stable, never updated**: changing a PK in InnoDB means moving the row elsewhere in the tree and fixing every secondary index that points to it.
- **Increasing**: `BIGINT AUTO_INCREMENT`/`IDENTITY`, or UUIDv7 if you need client-generated ids or don't want the count to be guessable.

The reasons for wanting UUIDs (public ids, merging data from many places) are still valid. Just pick a time-ordered kind.

## Example

```sql
-- MySQL InnoDB
CREATE TABLE users (
  id    BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, -- clustered index
  email VARCHAR(255) NOT NULL,
  name  VARCHAR(100),
  INDEX idx_email (email)        -- leaf: (email, id)
);
SELECT name FROM users WHERE email = 'an@x.vn';
-- idx_email -> id -> clustered index -> name: 2 tree walks

-- PostgreSQL: see a row's physical address
SELECT ctid, id, email FROM users WHERE id = 42;
-- illustrative: ctid = (0,3) means page 0, item 3
```

The `SELECT name` above has to walk the second tree only because it needs `name`. If the index already contained every column the query needs, that step could be skipped. That's a **covering index**; see [[be-03-composite-covering-index|lesson 3]].
