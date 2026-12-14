---
id: be-014-n1-problem
domain: be
title: "The N+1 query problem: why one page sends 101 SQL queries"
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
  - "A list page shows 100 posts with their author names. The ORM code has just one `for` loop and one line `post.author.name`. How many SQL queries does it send to the database: 1, 2 or 101?"
  - "Each SQL query takes only 0.2 ms inside the database. Are those 101 queries fast, if each network round trip between the app and the database costs 1 ms?"
---
# The N+1 query problem: why one page sends 101 SQL queries

## The problem: one harmless-looking line of code

An **ORM** (Object-Relational Mapper: a library that maps tables to objects, such as ActiveRecord, Django ORM, Hibernate, GORM, Prisma; see [[be-058-orms|the ORM lesson]]) lets you write `book.author.last_name` as if `author` were a field already sitting in RAM. In reality, most ORMs default to **lazy loading**: only when the code *touches* `book.author` does the ORM send a SQL query to fetch that author.

The official example from the Rails Guides:

```ruby
books = Book.limit(10)
books.each do |book|
  puts book.author.last_name
end
```

The first query fetches 10 books. Then each loop iteration touches `book.author` once ⇒ 10 more queries. The Rails Guides spell it out: **1 + 10 = 11 queries** in total. In general: fetch a list of N items (1 query), then fetch related data for each item (N queries) ⇒ **N+1**. Strictly it should read "1 + N", but the name has stuck.

```mermaid
sequenceDiagram
  participant App
  participant DB
  App->>DB: SELECT books LIMIT 10
  DB-->>App: 10 rows
  loop each book
    App->>DB: SELECT author WHERE id = book.author_id
    DB-->>App: 1 row
  end
```

## Why it's slow: round trips, not SQL

Each individual SQL query in an N+1 is usually **very fast**: a primary-key lookup, an existing B-tree index, a few pages. What's slow is the **round trip**: the app sends a query over the network, the database parses it, plans it, runs it, sends the result back, and the app receives and decodes it. The queries in the loop run **sequentially**: the next one is sent only after the previous one returns.

An illustrative calculation, **assuming** each round trip costs about 1 ms (the real number depends on your network and infrastructure):

| Approach | Queries | Estimated time |
|---|---|---|
| N+1, N = 10 | 11 | ~11 ms |
| N+1, N = 100 | 101 | ~101 ms |
| N+1, N = 1,000 | 1,001 | ~1 second |
| Batch (2 queries) | 2 | ~2 ms, nearly constant in N |

Three takeaways:

1. The cost **grows linearly with N**. In development with 5 seed rows nobody notices; in production with 1,000 rows the page gets clearly slow.
2. The database is burdened by the **number of queries**, not their difficulty: 100 users opening the page at once = 100 × 101 queries.
3. **Nested N+1** is even worse: post → comments → each comment's author is 1 + N + (N × M) queries.

## How to see it: read the query log

N+1 raises no error; the only way to find it is to **count queries**. The telltale sign in the log: **the same SQL statement repeating over and over, differing only in its parameters**.

- **ORM logs**: Rails prints every SQL statement to the log in development; Django has `connection.queries` when `DEBUG=True` (a list of every SQL statement with its timing).
- **Database logs**: in PostgreSQL, `log_statement = 'all'` logs every statement (the default is `none`), and `log_min_duration_statement = 0` logs the duration of every statement (the default `-1` disables it). Both need superuser or the appropriate `SET` privilege. Only enable them on a dev machine or temporarily: logging every statement in production is very heavy.
- **Block it at the source**: Rails has `strict_loading`; when enabled, touching an association that wasn't loaded raises `ActiveRecord::StrictLoadingViolationError` instead of silently querying.

An illustrative N+1 log (not real output):

```text
SELECT * FROM books LIMIT 10
SELECT * FROM authors WHERE id = 3 LIMIT 1
SELECT * FROM authors WHERE id = 7 LIMIT 1
SELECT * FROM authors WHERE id = 3 LIMIT 1   <- duplicate, still asked again
... (7 more nearly identical queries)
```

## Fix 1: JOIN (eager loading in one query)

Combine everything into **one** query with a JOIN (for how JOINs work, see [[be-012-relational-databases|the Relational Databases lesson]]):

- Rails: `Book.eager_load(:author)` generates `... FROM books LEFT OUTER JOIN authors ON authors.id = books.author_id`.
- Django: `select_related("author")`. The Django docs describe it: it creates an SQL join and includes the related object's columns in the `SELECT`, resulting in **a more complex single query**, but later FK access needs no further queries.

The trade-off: a JOIN over a **to-many** relationship (one author has many books) **bloats the result**: the author's data is repeated on every book row. That's exactly why Django **limits `select_related` to single-valued relationships** (foreign key and one-to-one).

## Fix 2: batch with `IN (...)`

Fetch the list first, collect all the related ids, then ask **once**:

```sql
SELECT * FROM books LIMIT 10;
SELECT * FROM authors WHERE id IN (1, 2, 3, 4, 5, 6, 7, 8, 9, 10);
```

This is exactly the SQL the Rails Guides show for `Book.includes(:author).limit(10)`: **2 queries instead of 11**. The ORM "stitches" the results together in memory by `author_id`.

- Rails: `preload` always uses a separate query per association; `includes` chooses between separate queries and a `LEFT OUTER JOIN` depending on the query.
- Django: `prefetch_related` does a separate lookup for each relationship and then **"joins" in Python**, which works for many-to-many and reverse FKs too. The Django docs' example: `Pizza.objects.prefetch_related("toppings")` goes from one query per pizza down to **2 queries**.

The query count is now **1 + the number of relationship types**, no longer dependent on N. For huge lists, a very long `IN` list has limits too (engine/driver-dependent); then split into batches or paginate.

## Fix 3: DataLoader, when you don't know up front what you'll need

In GraphQL (see [[be-018-graphql|the GraphQL lesson]]), every field has its own resolver: the `Book.author` resolver runs once per book, so N+1 arises naturally and the code has no overall view from which to call `includes`. **DataLoader** fixes this by batching:

1. Each resolver calls `authorLoader.load(id)` and gets a Promise back; no query yet.
2. DataLoader **collects every `load` call within the same "frame of execution"** (one tick of the event loop).
3. At the end of the tick, it calls the **batch function** once with the array of ids, e.g. `[3, 7, 9]`; the batch function runs `WHERE id IN (...)`.
4. The contract: the batch function takes an array of keys and returns a Promise of an array of values **of the same length and in the same order** as the keys.

DataLoader also **caches** by key: asking for author 3 twice costs only one fetch. That cache is **per-request** memoization: the docs recommend creating a new DataLoader for each request, because different users have different access permissions.

## Count the queries yourself: a runnable example

Python ships with `sqlite3`; `set_trace_callback` records every SQL statement, like a query log. Save as `n1.py` and run `python3 n1.py`:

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
db.set_trace_callback(queries.append)   # record every SQL statement sent

# N+1: 1 query for books, then 1 query per book
books = db.execute("SELECT id, title, author_id FROM books").fetchall()
for _, title, author_id in books:
    db.execute("SELECT name FROM authors WHERE id = ?", (author_id,)).fetchone()
print("N+1:", len(queries), "queries")

# Batch: 1 query for books, 1 IN (...) query for all authors
queries.clear()
books = db.execute("SELECT id, title, author_id FROM books").fetchall()
ids = sorted({a for _, _, a in books})
marks = ",".join("?" * len(ids))
authors = dict(db.execute(f"SELECT id, name FROM authors WHERE id IN ({marks})", ids).fetchall())
print("Batch:", len(queries), "queries")
```

Output (real run):

```text
N+1: 101 queries
Batch: 2 queries
```

SQLite runs inside the same process, so there's no network: here you only see the *number* of queries. With a database over the network, each of those 101 queries also adds a round trip.

## When to fix it, and with what

- Showing a list with to-one related data (book → author): JOIN or `includes` are both fine.
- To-many relationships (author → books) or several levels deep: batch with `IN` (`preload`/`prefetch_related`) to avoid bloated results.
- Independent resolvers (GraphQL, a service calling another service): DataLoader or a batch endpoint.
- Not every lazy load is a bug: fetching **one** object and touching one association is just 2 queries, with no N.

To be sure you've fixed it, **measure again**: count queries in the log before and after, or write a test asserting the query count (Django has `assertNumQueries`).

## Roadmap.sh

> The N+1 problem occurs when an application retrieves a list then performs additional queries for each item's related data. Results in inefficient query multiplication (1 + N queries instead of optimized joins). Severely impacts performance with larger datasets. Solved through query optimization, joins, or batching techniques.

— roadmap.sh, Backend roadmap.
