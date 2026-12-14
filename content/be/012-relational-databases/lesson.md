---
id: be-012-relational-databases
domain: be
title: "Relational databases: tables, keys, normalization and JOINs"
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
  - "The `orders` table stores `customer_city` in every order. Customer Anna has 500 orders and then moves: how many rows must be updated, and what happens if one is missed?"
  - "`customers` has 3 people and `orders` has 3 orders, but the third person hasn't bought anything. How many rows does `customers JOIN orders` return, and how many does `LEFT JOIN` return?"
---
# Relational databases: tables, keys, normalization and JOINs

## The problem: repeated data drifts apart

Try storing orders in a single table with columns `customer_name`, `customer_city`, `total`. If customer Anna has 500 orders, Anna's city is copied 500 times; when Anna moves, you have to update 500 rows. Miss one and the database "says" two contradictory things about the same person, and nobody knows which row is right. This is called an **update anomaly**.

A **relational database** (PostgreSQL, MySQL, SQLite, Oracle, SQL Server) solves this with one very simple idea: **store each fact in exactly one place**, and let those places point to each other with **keys**.

## The basic concepts

- A **table** (a *relation* in theory) is made of **rows** (one entity, such as customer Anna) and **columns** (one attribute with a fixed type, such as `city TEXT`).
- **Schema**: the description of which tables have which columns, of which types, with which constraints. The database **enforces** the schema: inserting text into an `INTEGER` column is rejected (engine-dependent: SQLite is looser about types, and MySQL outside strict mode coerces with a warning).
- **Primary key (PK)**: the column (or group of columns) that uniquely identifies each row. Per the PostgreSQL docs, a PK requires values to be both **unique** and **not null**, and declaring one **automatically creates a unique B-tree index** on it. That's why lookups by id are always fast: see [[be-01-database-indexes|the Index & B-tree lesson]].
- **Foreign key (FK)**: a column in one table whose value must match a row that actually exists in another table. PostgreSQL calls this maintaining **referential integrity**: you can't have `orders.customer_id = 99` if customer 99 doesn't exist.

```mermaid
flowchart LR
  C["customers: id PK, name, city"]
  O["orders: id PK, customer_id FK, total"]
  O -->|"customer_id points to customers.id"| C
```

The relationship above is **one-to-many**: one customer has many orders, each order belongs to exactly one customer. The FK always lives on the "many" side. A **many-to-many** relationship (one order has many products, one product appears in many orders) needs a junction table, e.g. `order_items(order_id, product_id, qty)`, whose PK is the pair `(order_id, product_id)`.

### What does an FK do when the parent row is deleted?

When you delete a customer who still has orders, PostgreSQL lets you choose the behavior with `ON DELETE`:

| Option | What happens |
|---|---|
| `NO ACTION` (default) | Error if child rows remain, but if the FK is declared `DEFERRABLE` the check can be postponed to the end of the transaction |
| `RESTRICT` | Error immediately, cannot be deferred |
| `CASCADE` | Also deletes that customer's orders |
| `SET NULL` / `SET DEFAULT` | Sets the orders' `customer_id` to NULL / its default value |

A common trap: PostgreSQL **does not automatically index the FK column** (`orders.customer_id`). Yet every time a customer is deleted, the database must find the orders pointing to it; without an index, that means scanning the whole `orders` table. So you almost always create an index on FK columns yourself.

## Normalization: 1NF → 3NF through one example

**Normalization** is the process of splitting tables to remove repeated data and "misplaced" dependencies. One term you need: a **functional dependency** `A → B` means that knowing A determines exactly one B (knowing `customer_id` tells you `city`). William Kent's (1983) mantra: every non-key column must be about **"the key, the whole key, and nothing but the key"**.

**Starting table (unnormalized):**

| order_id | customer_id | customer_city | items |
|---|---|---|---|
| 10 | 1 | Hanoi | "Pen x2, Notebook x3" |

**1NF: every cell holds one atomic value, no repeating groups.** The `items` column crams several products into one string: you can't do `WHERE product = 'Notebook'` or a proper `SUM(qty)`. Split each product into its own row:

| order_id | product_id | customer_id | customer_city | product_name | qty |
|---|---|---|---|---|---|
| 10 | P1 | 1 | Hanoi | Pen | 2 |
| 10 | P2 | 1 | Hanoi | Notebook | 3 |

The key of this table is now the pair `(order_id, product_id)`.

**2NF: no column depends on only part of a composite key.** `product_name` depends only on `product_id`; `customer_id` and `customer_city` depend only on `order_id`. That's a **partial dependency**, violating "the whole key". Split:

- `order_items(order_id, product_id, qty)`: `qty` depends on the whole pair, so it's in the right place.
- `products(product_id, product_name)`
- `orders(order_id, customer_id, customer_city)`

**3NF: no column depends on the key *through* another non-key column.** In `orders`, `order_id → customer_id → customer_city`: the city is a fact about the *customer*, not about the *order*. That's a **transitive dependency**, violating "nothing but the key". Split again:

- `orders(order_id, customer_id)`
- `customers(customer_id, customer_city)`

Now Anna moving = updating **one** row in `customers`. No more update anomaly. Microsoft's docs note that 3NF is usually the highest form most applications need, and that splitting into too many small tables also has a performance cost. Higher forms (BCNF, 4NF, 5NF) and when to *denormalize* on purpose are covered in [[be-060-normalization|the Normalization lesson]].

## JOIN: putting back together what you split

Once tables are split, reads have to recombine them with a **JOIN**. PostgreSQL's definition, step by logical step:

1. **CROSS JOIN**: every combination of rows from T1 and T2 (the Cartesian product). T1 has N rows, T2 has M rows ⇒ N × M rows.
2. **INNER JOIN ... ON condition**: for each row R1 of T1, the result has one row for **each** row of T2 that satisfies the condition with R1. Think of it as "cross join, then filter by `ON`". Rows that don't match disappear.
3. **LEFT OUTER JOIN**: do the inner join first, then for each row of T1 that matches no row in T2, add a row with **NULL** in T2's columns. So every row of T1 always appears at least once in the result.

An important point for outer joins: conditions in `ON` are evaluated **before** the join, while `WHERE` is evaluated **after**. With a `LEFT JOIN`, writing `WHERE o.total > 100` also drops the NULL rows, silently turning it into an inner join.

"Cross join then filter" is only the **semantics**, not how the database actually runs it. PostgreSQL's planner picks one of three physical strategies:

- **Nested loop**: for each row on the left, scan the right table. Slow if that means scanning the whole table, but excellent if the right side has an index on the join column (each left row = one B-tree lookup).
- **Hash join**: read the right table into a hash table keyed on the join column, then walk the left table and probe the hash.
- **Merge join**: sort both sides on the join column (or read them in index order), then walk them in parallel like merging two sorted lists; each table is scanned only once.

## Why SQL is declarative

You write `SELECT ... FROM customers JOIN orders ON ...`, i.e. you describe **the result you want**; you don't write "open this table first, use a loop or a hash, go through this index". That's **declarative**, as opposed to **imperative** (step-by-step instructions) like Java/Go code. The PostgreSQL docs describe it: if computationally feasible, the optimizer examines every possible execution plan and picks the one **expected to run fastest**.

Consequence: the same SQL statement can get a different plan when the data changes, without you editing a single character. To see what the planner chose, use `EXPLAIN` (see [[be-04-index-cost-explain|the EXPLAIN lesson]]). It's also why a `for` loop issuing queries in application code usually loses to one JOIN: you are doing the planner's job yourself, and doing it worse (see [[be-014-n1-problem|N+1]]).

Relational databases have one more pillar, **transactions** and ACID, so that several changes across several tables happen "all or nothing": see [[be-059-acid|the ACID lesson]].

## Runnable example

Run it with `sqlite3` (preinstalled on macOS), pasting into `sqlite3 -header -column :memory:`:

```sql
PRAGMA foreign_keys = ON;   -- SQLite has FKs off by default; PostgreSQL always enforces them
CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT NOT NULL, city TEXT);
CREATE TABLE orders (
  id INTEGER PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  total INTEGER NOT NULL
);
INSERT INTO customers VALUES (1,'Anna','Hanoi'), (2,'Binh','Da Nang'), (3,'Chi','Hue');
INSERT INTO orders VALUES (10,1,120), (11,1,80), (12,2,200);

SELECT c.name, o.id AS order_id FROM customers c JOIN orders o ON o.customer_id = c.id;
SELECT c.name, o.id AS order_id FROM customers c LEFT JOIN orders o ON o.customer_id = c.id;
INSERT INTO orders VALUES (13, 99, 50);
```

Output (illustrative, from a real sqlite3 run):

```text
name  order_id        <- INNER JOIN: 3 rows, Chi disappears
Anna  10
Anna  11
Binh  12
name  order_id        <- LEFT JOIN: 4 rows, Chi has a NULL order_id
Anna  10
Anna  11
Binh  12
Chi
... FOREIGN KEY constraint failed   <- there is no customer 99
```

## Roadmap.sh

> Relational databases organize data into structured tables with rows and columns, using SQL for querying. Enforce data integrity through keys and constraints, handle complex queries and transactions efficiently. Examples: MySQL, PostgreSQL, Oracle. Used for structured data storage and strong consistency.

— roadmap.sh, Backend roadmap.
