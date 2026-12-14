---
id: be-013-migrations
domain: be
title: "Database migrations: schema as versioned code"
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
  - "You rename column `name` to `full_name` with a single `ALTER TABLE ... RENAME COLUMN` and deploy the new code. During the few minutes of a rolling deploy, what happens to the instances still running the old code?"
  - "On PostgreSQL, an `ALTER TABLE` takes 0.1 seconds, but the table has a transaction that was opened 10 minutes ago and hasn't committed. Does the `ALTER TABLE` run immediately or wait? And meanwhile, what happens to new `SELECT`s on that table?"
---
# Database migrations: schema as versioned code

## The problem: the schema changes too, and there are many copies of the database

Code changes through commits, but the **schema** (the structure of tables, columns, indexes, constraints) lives in the database. There's a database on your machine, on your colleagues' machines, on staging, on production. If everyone types `ALTER TABLE` by hand, nobody knows for sure which "version" each database is at, and new code may end up running against an old schema.

**Schema migrations** solve this by treating each schema change as **a versioned code file**, committed to Git together with the code that uses it, and letting a **tool** apply them in the right order in every environment.

## Mechanism: versioned files + a ledger table

Each migration is a file with an increasing **version** in its name. Rails uses a UTC timestamp, e.g. `20261212090000_add_email_to_users.rb`. Flyway uses `V1__create_users.sql`, `V2__add_email.sql`. Version order is execution order.

The key is a **ledger table** inside that very database: Rails uses the `schema_migrations` table (a `version` column), Flyway uses `flyway_schema_history` (version, description, **checksum**, timestamp, who ran it, success or not). When you run the migrate command:

1. The tool reads the list of migration files in the repo.
2. It reads the ledger table to learn which versions **have already run** on this database.
3. It runs the files that **haven't run yet** (pending), in version order.
4. After each file succeeds, it **records that version in the ledger table**.

```mermaid
flowchart LR
  F["migrations folder: V1 V2 V3 V4"] --> T["migrate tool"]
  H["ledger table: V1 V2 already run"] --> T
  T -->|"run V3 then V4"| DB[("Database")]
  T -->|"record V3 V4"| H
```

Important consequences:

- Given the same set of files, every database converges to the same schema, whatever version it starts at.
- **Don't edit a migration that has already run.** The ledger only remembers the *version*, so the edited file will never re-run on a database that already has that version. Flyway also recomputes the checksum of every applied file and errors if a file was changed. To change something, write a **new migration**.

## Up, down and rollback

A migration usually has two directions: **up** applies the change, **down** undoes it. Rails requires that running `up` then `down` returns the schema to where it was; for many operations (like `add_column`) Rails infers the reverse itself, so you only write `change`. `bin/rails db:rollback` runs the `down` of the latest migration.

Not everything is reversible. `DROP COLUMN` deletes data; `down` can only recreate an *empty column*. Such a migration should be declared **irreversible** (Rails: raise `ActiveRecord::IrreversibleMigration` in `down`). In practice, people rarely run `down` on production: fixing forward with a new migration is safer.

**Transactions around migrations** depend on the database:

- **PostgreSQL** supports DDL inside transactions: `BEGIN; CREATE TABLE ...; ROLLBACK;` and the table is gone. A migration that fails halfway is cleanly undone. (Exception: a few commands such as `CREATE INDEX CONCURRENTLY` can't run inside a transaction block.)
- **MySQL**: `ALTER TABLE`, `CREATE TABLE` and `CREATE INDEX` cause an **implicit commit**. If a 3-statement migration fails on the 3rd statement, the first 2 stay applied; you have to clean up yourself. The Rails guide says so explicitly: on databases without transactional DDL, the parts that succeeded are not rolled back.

## The dangerous part: locks during ALTER TABLE

A migration isn't just right or wrong; it can also **freeze production**.

**PostgreSQL.** Per the docs (version 19), `ALTER TABLE` takes an **ACCESS EXCLUSIVE** lock unless noted otherwise. That lock conflicts with **every** mode, including the ACCESS SHARE a plain `SELECT` takes: while it's held, even reads are blocked. How long depends on the work involved:

| Operation (PostgreSQL) | Cost per the docs |
|---|---|
| `ADD COLUMN` with no default, or a **non-volatile** default | Metadata-only change, very fast even on large tables |
| `ADD COLUMN ... DEFAULT clock_timestamp()` (volatile) | **Rewrites** the whole table and its indexes |
| `ALTER COLUMN ... TYPE` | Usually **rewrites** the table and indexes, may need double the disk space |
| `ADD CONSTRAINT ... CHECK` / `SET NOT NULL` | **Scans** the whole table to verify (no rewrite) |
| Plain `CREATE INDEX` | Blocks **writes** (reads still work) for the whole build |

Even a "fast" command first has to **wait to acquire the lock**. If an old transaction has read the table and hasn't committed, `ALTER TABLE` waits. By default PostgreSQL waits forever (`lock_timeout` defaults to 0, meaning disabled). Worse: while it waits, the ACCESS EXCLUSIVE request sits in the lock queue, and every later statement that conflicts with it (including a plain `SELECT`) has to queue **behind** it. The PostgreSQL docs (`pg_blocking_pids`) call this a *soft block*. One forgotten uncommitted transaction + a "0.1-second" ALTER = the whole table frozen, just like the MySQL trap below. So set a limit, and retry when the command gets canceled:

```sql
SET lock_timeout = '3s';   -- cancel the statement if waiting for the lock takes over 3s, instead of hanging
ALTER TABLE users ADD COLUMN email text;
```

**MySQL (InnoDB 8.4)** has online DDL with `ALGORITHM`: `INSTANT` (metadata-only, the default where supported, e.g. adding or dropping a column), `INPLACE` (adding a secondary index, allows concurrent writes), `COPY` (changing a column's data type: copies the table, **no** concurrent DML). But even online DDL needs an **exclusive metadata lock** (MDL: a lock on the table's *definition*; every statement accessing the table takes a shared MDL) briefly. MySQL has the same trap, and its docs describe it plainly: session 1 opens a transaction that has `SELECT`ed the table; session 2 runs `ALTER TABLE` and must wait; session 3, merely running a `SELECT`, is **blocked** behind session 2's pending lock request (`Waiting for table metadata lock`). One forgotten uncommitted transaction + a "fast" migration = the whole table frozen.

Safer approaches for heavy operations:

```sql
-- PostgreSQL: an index that doesn't block writes (can't run inside a transaction)
CREATE INDEX CONCURRENTLY idx_users_email ON users (email);

-- PostgreSQL: NOT NULL without a scan under a heavy lock
ALTER TABLE users ADD CONSTRAINT users_email_nn
  CHECK (email IS NOT NULL) NOT VALID;        -- only checks new rows
ALTER TABLE users VALIDATE CONSTRAINT users_email_nn;  -- SHARE UPDATE EXCLUSIVE
ALTER TABLE users ALTER COLUMN email SET NOT NULL;     -- a valid CHECK exists, so the scan is skipped
-- PG 18+: you can ADD CONSTRAINT ... NOT NULL email NOT VALID, then VALIDATE
```

In exchange, `CREATE INDEX CONCURRENTLY` scans the table twice and waits for old transactions; if it fails, it leaves behind an **INVALID** index that you must `DROP` and redo.

## Zero downtime: expand – contract

Back to the opening question: `RENAME COLUMN` then deploy. During a **rolling deploy** (instances are replaced one by one, so old and new code run side by side for a few minutes), old instances still `SELECT name` ⇒ errors as soon as the migration runs. The ALTER isn't slow; the problem is that **old code and the new schema are incompatible**.

The **expand – contract** pattern (Martin Fowler calls it *parallel change*) splits a breaking change into three phases, one deploy each:

```mermaid
flowchart LR
  E["1 Expand: add full_name column, code writes both columns"] --> M["2 Migrate: backfill old data, code switches to reading full_name"]
  M --> C["3 Contract: nobody uses name anymore, DROP column name"]
```

1. **Expand**: add the new thing *next to* the old one. Migration `ADD COLUMN full_name` (fast). New code writes both `name` and `full_name`, still reads `name`. Old code doesn't know about `full_name` but keeps working.
2. **Migrate**: backfill old data in **small batches** (`UPDATE ... WHERE id BETWEEN ...`) so no lock is held for long, then deploy code that reads `full_name`.
3. **Contract**: once you're sure no instance uses `name` anymore, migration `DROP COLUMN name`.

At every point in time, **both version N and version N+1 of the code work on the current schema**. The price: three deploys instead of one, and you must remember to clean up in phase 3.

## When you need to be this careful

- Small table, internal system, a maintenance window available: one straightforward migration is enough.
- Large table, continuous traffic, rolling deploys: check each statement for **which lock it takes and whether it rewrites or scans**, set `lock_timeout`, and split breaking changes with expand – contract.
- Migrations usually run automatically as a step in the deploy pipeline, see [[be-056-ci-cd|CI/CD]]. ORMs often generate the migration files for you, see [[be-058-orms|ORM]].

## Summary you should be able to explain back

- Migration = a versioned schema-change file living in Git; a ledger table in the DB remembers which versions have run.
- Don't edit a migration that has run; write a new one. `down` can't bring back deleted data.
- PostgreSQL has transactional DDL; MySQL DDL causes an implicit commit.
- On PostgreSQL, `ALTER TABLE` takes ACCESS EXCLUSIVE by default, blocking even `SELECT`, **even while it's still waiting for the lock**; heavy commands also rewrite or scan the table. Always set `lock_timeout`.
- Breaking change ⇒ expand, migrate, contract, so old and new code can both run.

## Roadmap.sh

> Database migrations are structured scripts that incrementally update a database schema to a new version. They provide a controlled and repeatable way to evolve the database structure as an application changes, ensuring data integrity and consistency across different environments. These scripts typically include instructions for creating, altering, or deleting tables, columns, indexes, and other database objects.
>
> — roadmap.sh/backend, node "Migrations"

Links: https://en.wikipedia.org/wiki/Schema_migration · https://www.dbvis.com/thetable/introduction-to-database-migration-a-beginners-guide/
