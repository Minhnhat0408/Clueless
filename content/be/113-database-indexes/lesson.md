---
id: be-01-database-indexes
domain: be
title: "Indexes & B-trees from scratch"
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
  - "A 10-million-row table with no index — what does `WHERE email = '...'` have to do to find one row?"
  - "A 100-million-row table with a B-tree index on `email` — roughly how many pages must be read to find one email: 3, 1,000 or 1 million?"
---
# Indexes & B-trees from scratch

## The problem: without an index you read everything

A database doesn't read rows from disk one at a time. It reads in **pages** (also called blocks): fixed-size chunks that are the smallest unit the engine reads/writes and keeps in its memory cache (the buffer cache). PostgreSQL uses **8 KB** pages (changeable when compiling the server); MySQL's InnoDB defaults to **16 KB** (set with `innodb_page_size` when the instance is initialized). Each page holds many rows.

Without an index, `WHERE email = 'an@x.vn'` has only one option: a **full table scan** (PostgreSQL's EXPLAIN shows `Seq Scan`, MySQL shows `type: ALL`), reading *every* page of the table and checking every row. An assumption for estimating: a 100-million-row table, each 8 KB page holding ~100 rows ⇒ ~1 million pages ⇒ ~8 GB to read to find *one* row. The cost grows linearly with the number of rows: double the table, double the scan time.

The idea behind an index is like **the index at the back of a book**: the keywords are *sorted*, and each keyword comes with page numbers. You don't flip through 800 pages; you look it up in the index and jump straight to the right page. A database index is a separate structure, apart from the table, holding the column's values in sorted order together with the "address" of each row.

## The mechanism: a B-tree is a tree of pages

Most indexes in PostgreSQL and InnoDB are **B-trees** (more precisely the B+tree variant, see the last section). A few terms to pin down:

- **Node**: the general name for *every* box in the tree. Root, internal and leaf below are three **kinds** of node, classified by position. In a database B-tree, **every node, including the root, is exactly one page** on disk. A node holds *many* sorted keys, not one key as in a binary tree.
- **Root**: the topmost node, the starting point of every search.
- **Internal node** (also called a branch node): a node in the middle. It holds only keys acting as **separators** (dividing lines) and pointers down to child pages. It holds no data; it's just a "signpost".
- **Leaf**: a node on the lowest level. A leaf holds the real keys plus whatever leads to the data row. Where the actual data row lives depends on the engine; see [[be-02-clustered-index|lesson 2]].

```mermaid
flowchart TD
  R["Level 1, root, page 1: 40 | 80"] -->|"< 40"| A["Level 2, internal, page 2: 15 | 28"]
  R -->|"40 to 79"| B["Level 2, internal, page 3: 52 | 66"]
  R -->|">= 80"| C["Level 2, internal, page 4: 91"]
  B -->|"< 52"| L1["Level 3, leaf, page 7: 40 42 47"]
  B -->|"52 to 65"| L2["Level 3, leaf, page 8: 52 58 61"]
  B -->|">= 66"| L3["Level 3, leaf, page 9: 66 70 75"]
```

Each box is a node, i.e. its own page. Level 2 has three separate internal pages. To keep the picture small, only the leaves under page 3 are drawn; the other pages have their own leaves too. Neighboring leaves are also linked to each other; see the B+tree section.

### Walking from root to leaf: finding key 42

Convention in this example: separator `k` means "less than `k` goes to the left branch, greater than or equal goes to the right".

1. Read **page 1** (root): separators `40 | 80`. 42 is in the range 40–79 ⇒ go down to page 3.
2. Read **page 3** (internal): separators `52 | 66`. 42 < 52 ⇒ go down to page 7.
3. Read **page 7** (leaf): find 42 along with the pointer to the row.

Three index page reads (plus fetching the row, which depends on the engine, see lesson 2), no matter how many rows sit in the other branches. Comparing keys *inside* a page happens in RAM and is very cheap. What's expensive is reading a new page, so the cost of a B-tree is measured in **pages read = the number of levels in the tree** (counting both the root level and the leaf level).

## Why a B-tree is always balanced

"Balanced" here means **every leaf is at the same depth**: going from the root to any leaf passes through exactly the same number of levels. A B-tree keeps this property because of how it grows:

- When a leaf is full and a new key has to go into it, the engine performs a **page split**: it moves roughly half the keys to a new page, then adds a separator pointing to the new page into the parent node.
- If the parent is also full, it splits too, and this can ripple upwards.
- When the **root** itself runs out of room, the engine creates a **new root above** the old one. In the PostgreSQL docs' words, a root split "adds a new level to the tree by creating a new root page one level above the original root".

The tree only grows taller **at the top**, so every branch gets exactly one level longer at the same moment. No branch ever "sags" deeper than another.

Compare an ordinary **binary search tree (BST)**, the non-self-balancing kind: each node has just 1 key and 2 children, and new keys are attached at the *bottom* of the tree. Insert `1, 2, 3, 4, 5` in ascending order (very common with auto-increment ids or `created_at`) and every key is larger than the one before, so it always goes right:

```mermaid
flowchart TD
  N1["1"] --> N2["2"]
  N2 --> N3["3"]
  N3 --> N4["4"]
  N4 --> N5["5"]
```

That "tree" is really a **linked list**: its height is n, finding the last key means walking all n nodes, back to O(n) like a full scan.

## Why only a few levels (3–5): fan-out

**Fan-out** (written m) is the number of pointers an internal page can hold. Because a page is 8–16 KB wide and each entry (key + pointer) is only a few dozen bytes, m is usually in the **hundreds**.

An estimate (an assumption for the calculation, not any particular engine's number): an 8-byte `bigint` key plus pointer and header, about 20–30 bytes per entry ⇒ a 16 KB page holds around **500** entries. Then:

| Levels | Leaf pages reachable | Keys (if leaves also hold ~500 keys) |
|---|---|---|
| 1 (root only) | 1 | 500 |
| 2 | 500 | 250,000 |
| 3 | 250,000 | 125 million |
| 4 | 125 million | 62.5 billion |

Why is a balanced tree log(n)? Read the table backwards. Each level multiplies the reachable pages by m, so a tree of h levels holds about m^h keys. To hold n keys you need m^h ≥ n, i.e. **h ≈ log_m(n)**: the height is the number of times you multiply by m to exceed n. The calculation holds for two reasons: the tree is balanced, so every path is exactly h long; and a split only halves a page, so freshly split pages are still about half full, keeping the effective base at least around m/2 (still hundreds) rather than dropping to 2. For 100 million rows: log₂ ≈ 27 levels (binary tree), while log₅₀₀ ≈ **3** levels. In practice keys are longer (an `email` string) and pages aren't completely full, so use-the-index-luke notes that indexes with millions of rows are typically **4–5** levels deep. In short: **about 3–5 levels** (~3 by calculation, 4–5 in practice), still a handful of pages instead of a million.

A side effect: almost the entire index is leaves. The PostgreSQL docs say "typically, more than 99% of all pages are leaf pages", so the few top levels are small and usually already sitting in the buffer cache.

## B+tree: linked leaves for range scans

The variant databases use is the **B+tree**: all real keys live in the leaves, and leaves on the same level are **linked into a doubly linked list**:

```mermaid
flowchart LR
  L7["leaf page 7: 40 42 47"] <--> L8["leaf page 8: 52 58 61"] <--> L9["leaf page 9: 66 70 75"]
```

Thanks to this, `WHERE created_at BETWEEN ... AND ...` or `ORDER BY` only needs to:

1. Walk root → leaf to find the starting point (a few pages).
2. Walk sideways to the next leaf, reading keys in order until passing the end point.

No need to go back to the root for each key, and the results are already in order, so reading forwards or backwards both work.

### Compared with the "classic" textbook B-tree

Data-structure textbooks define the **classic B-tree** differently: *every* node, including the root and internal nodes, holds real keys with their data, and each key appears exactly once in the whole tree.

```mermaid
flowchart TD
  R["root: 40* | 80*"] --> A["15* | 28*"]
  R --> B["52* | 66*"]
  R --> C["91*"]
```

The `*` marks a real key with a pointer to its row. Searching for 40 stops right at the root. In a B+tree, the 40 in the root is only a *copy* acting as a separator; the real key sits in leaf page 7, so every search goes all the way to a leaf. Delete the row with key 40 and the separator 40 in the root can stay, because it still divides the two branches correctly.

| | Classic B-tree | B+tree |
|---|---|---|
| Data lives in | every level | leaves only |
| Range scan | has to move up and down between levels | descend to a leaf once, then walk sideways |
| Internal fan-out | lower, because pages also hold data | highest, keys + pointers only |
| Cost per search | sometimes stops early | always exactly the tree height |

The "stop early" advantage is nearly meaningless since over 99% of pages are leaves. The strongest reason is in InnoDB: primary-key leaves hold the entire row, and if internal nodes had to hold rows too, fan-out would drop sharply and the tree would get taller. So when the PostgreSQL or MySQL docs say "B-tree index", the actual structure is a B+tree.

```sql
CREATE INDEX idx_users_email ON users (email);
CREATE INDEX idx_orders_created ON orders (created_at);

-- Point lookup: root -> internal -> leaf, a few pages
SELECT id, name FROM users WHERE email = 'an@x.vn';

-- Range scan: find the first leaf, then walk sideways through the following leaves
SELECT id, total FROM orders
WHERE created_at BETWEEN '2026-12-01' AND '2026-12-07'
ORDER BY created_at;
```

## The cost and the limits

An index isn't free: every write usually has to update the index trees as well, and indexes take extra disk and buffer cache. **Selectivity** is the fraction of rows a condition keeps: the smaller the fraction, the more *selective* the condition. A **poorly selective** condition (like `is_active = true` matching half the table) is usually ignored by the **planner** (the part that chooses how to run a query). Details and how to read `EXPLAIN` are in [[be-04-index-cost-explain|lesson 4]]. With a multi-column index, column order decides which queries can use it; see [[be-03-composite-covering-index|lesson 3]].

## Summary to explain it to someone else

- A database reads in pages, so cost = the number of pages read.
- A B-tree is a tree of pages: root → internal → leaf, each page holding hundreds of sorted keys.
- The tree is always balanced because it grows by splitting and only gets taller at the root.
- Fan-out in the hundreds ⇒ m^h ≥ n ⇒ height ≈ log_m(n), about 3–5 levels for hundreds of millions of rows.
- Linked leaves ⇒ range scans and `ORDER BY` are cheap.
- A database's "B-tree index" is really a B+tree: data only in the leaves, root/internal are just signposts.
