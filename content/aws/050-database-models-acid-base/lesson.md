---
id: aws-050-database-models-acid-base
domain: aws
title: "Database Models, ACID vs BASE & Databases on EC2"
order: 50
section: "Relational Database Service (RDS)"
sources:
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Welcome.html
  - https://docs.aws.amazon.com/decision-guides/latest/databases-on-aws-how-to-choose/databases-on-aws-how-to-choose.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/transaction-apis.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/HowItWorks.ReadConsistency.html
  - https://aws.amazon.com/compare/the-difference-between-acid-and-base-database/
  - https://docs.aws.amazon.com/timestream/latest/developerguide/AmazonTimestreamForLiveAnalytics-availability-change.html
preQuestions:
  - "A team runs MySQL on a single EC2 instance because \"it's cheaper than RDS\". The AZ that instance lives in has an outage. Who built the failover that brings the database back, and where does the database come back?"
  - "An app must deduct stock from one DynamoDB item and add an order item in another table, all-or-nothing. Does it have to move to a relational database to get that guarantee?"
---
# Database Models, ACID vs BASE & Databases on EC2

## The problem

SAA-C03 rarely asks "what is a database". It asks which database fits a workload, written as a paragraph: *"millions of users, single-digit millisecond lookups by user ID, flexible attributes"*, or *"complex reporting queries across years of sales data"*. To answer, you need three things in your head:

1. the **data models** and the AWS service that implements each one;
2. the two **consistency philosophies**, ACID and BASE, and what they cost you;
3. what it really means to **run a database yourself on EC2** instead of using a managed service.

## The mechanism: data models

A **data model** is the shape of the data and the way you query it. Each model is optimised for one **access pattern**: the questions the application asks most often.

```mermaid
flowchart TB
    q["What does the app ask most often?"] --> rel["Joins, transactions, fixed schema<br/>RDS, Aurora"]
    q --> kv["Get or put by key at huge scale<br/>DynamoDB"]
    q --> doc["Nested JSON documents<br/>DocumentDB"]
    q --> wc["Cassandra-style wide rows<br/>Keyspaces"]
    q --> gr["Walk relationships<br/>Neptune"]
    q --> ts["Measurements over time<br/>Timestream"]
    q --> mem["Microsecond reads from RAM<br/>ElastiCache, MemoryDB"]
    q --> olap["Aggregate billions of rows<br/>Redshift"]
```

- **Relational (SQL).** Tables with a **schema** (columns and types) defined before you write. Rows link through keys, and you combine them at query time with joins. This model is strongest when the questions are unknown in advance, because SQL can join anything to anything. On AWS this is **RDS** and **Aurora**.
- **Key-value.** You read and write an item by its key. There are no joins, but because every request names its key, the data can be spread over many partitions. On AWS this is **DynamoDB**.
- **Document.** Each record is a JSON-like document with nested fields, and the schema can differ per document. **DocumentDB** is the MongoDB-compatible service.
- **Wide-column.** Each row has a partition key and a flexible set of columns, built for very high write throughput. **Amazon Keyspaces** is the managed Apache Cassandra-compatible service.
- **Graph.** The data is nodes and edges, and queries walk the relationships ("friends of friends who bought X"). This is **Neptune**.
- **Time-series.** Timestamped measurements queried by time window, such as IoT sensors or metrics. On the exam this is **Timestream**. As of 2026, Timestream for LiveAnalytics is closed to new customers (since 20 June 2025), and AWS points new builds to **Timestream for InfluxDB**.
- **In-memory.** Data lives in RAM for microsecond reads. **ElastiCache** is usually a cache in front of another database. **MemoryDB** is a durable in-memory primary database.

**Row store vs column store.** The relational engines in RDS keep each **row** together on disk. Reading or writing one order touches one place, which is ideal for **OLTP** (online transaction processing: many small reads and writes). **Redshift** keeps each **column** together. `SUM(price)` over a billion rows then reads one column and skips the rest, which is ideal for **OLAP** (online analytical processing: few, huge, aggregate queries). The exam keywords are "data warehouse", "BI" or "analytics" for Redshift, and "transactions" or "orders" for RDS and Aurora.

## The mechanism: ACID vs BASE

A **transaction** is a group of reads and writes that the database treats as one unit of work.

**ACID** is the promise relational databases make about transactions:

- **Atomicity**: all steps commit, or none do.
- **Consistency**: every transaction moves the data from one valid state (all constraints hold) to another.
- **Isolation**: concurrent transactions don't see each other's half-finished work. It looks as if they ran one after another.
- **Durability**: once committed, a change survives crashes.

The cost is coordination. To keep isolation, the database **locks** or versions the records a transaction touches, and other writers wait. Spreading one table over many servers would mean coordinating those locks across the network on every write. That is why AWS describes ACID systems as scaling mainly **vertically**: you buy a bigger server.

**BASE** stands for **B**asically **A**vailable, **S**oft state, **E**ventually consistent:

- The system always answers.
- A record can be in a transitional state while updates propagate.
- All copies **converge** over time.

A read just after a write may return the old value. In exchange, there is no global lock, so the data can be **partitioned across many nodes**, and capacity grows **horizontally**.

**DynamoDB blurs the line.** DynamoDB is the classic BASE example, and its default reads are eventually consistent. But `TransactWriteItems` groups up to **100 actions** on up to 100 items, across one or more tables in the same account and Region, into an **all-or-nothing** ACID operation. The items can total at most **4 MB**. Two details matter for design:

- **Cost.** DynamoDB performs **two** underlying reads or writes per item: one to prepare and one to commit. A transaction writing three items therefore consumes twice the write capacity of three plain writes.
- **Scope.** The ACID guarantee holds **only in the Region where the transaction ran**. With global tables, another Region can briefly observe a partially applied transaction while the changes replicate.

So the answer to "needs all-or-nothing changes across items, but at DynamoDB scale" is **DynamoDB transactions**, not a migration to RDS.

## Databases on EC2 vs a managed service

You can install MySQL or PostgreSQL on an EC2 instance yourself. AWS's own comparison shows what that means. With **RDS**, AWS handles:

- scaling and high availability;
- backups;
- database software install and patching;
- OS install and patching.

On **EC2**, all of that is yours. AWS only takes over the hardware, power and network. In both models, **application optimisation (query tuning) stays with you**: RDS will not fix a missing index.

AWS recommends RDS as the **default** for relational workloads, and warns that manual OS and database updates on EC2 make you "more prone to user errors" that cause downtime.

**Valid reasons to self-manage on EC2:**
- You need **OS or root access** to the database host, for agents or OS-level tuning.
- The vendor **requires** a specific OS, configuration or version that RDS doesn't offer.
- The **engine** isn't one RDS supports. As of 2026, RDS supports IBM Db2, MariaDB, Microsoft SQL Server, MySQL, Oracle and PostgreSQL. Aurora is a separate MySQL- and PostgreSQL-compatible service.
- You need a **replication topology** RDS doesn't provide.

**What you give up:**
- An EC2 instance lives in **one AZ**. If that AZ fails, the database is down until *your* replication and failover scripts bring up a copy elsewhere.
- You also lose managed backups and point-in-time restore, read replicas and storage autoscaling.

If you need OS access only for Oracle or SQL Server, **RDS Custom** is the middle ground. It is covered in [[aws-055-rds-security-custom|RDS security & RDS Custom]].

## When to use what

| The stem says… | Pick |
|---|---|
| "relational", "joins", "transactions", "least operational overhead" | RDS or Aurora |
| "key-value", "single-digit millisecond at any scale", "serverless" | DynamoDB |
| "all-or-nothing update of several items" + NoSQL scale | DynamoDB transactions |
| "data warehouse", "complex analytical queries", "BI" | Redshift |
| "relationships", "social graph", "fraud rings", "recommendations" | Neptune |
| "MongoDB-compatible" / "Cassandra-compatible" | DocumentDB / Keyspaces |
| "IoT sensor readings over time" | Timestream |
| "cache in front of a database", "session store" | ElastiCache |
| "custom OS agent", "unsupported engine or version" | Database on EC2, or RDS Custom |

## Worked scenario: splitting a WordPress monolith

A blog runs Apache, WordPress and MariaDB on **one** EC2 instance. Traffic grows, and the team wants an Auto Scaling group behind a load balancer.

1. **Why it can't scale yet.** Each new instance launched from the image would carry its own copy of the database. Posts written on instance A would be invisible on instance B. The app tier is **stateful** because the data is local.
2. **Step one: split the tiers.** Move MariaDB to its own place and point WordPress at it over TCP 3306:
   ```php
   // wp-config.php
   define('DB_HOST', 'blog-db.abc123xyz.us-east-1.rds.amazonaws.com');
   ```
3. **Step two: choose where the database lives.** A second EC2 instance works, but it is still one AZ, with your backups and your patching. Moving it into RDS (next lesson, [[aws-051-rds-architecture|RDS architecture]]) gives managed backups and patching, and an easy path to Multi-AZ.
4. **Result.** The web tier is now **stateless** and can scale horizontally. The database scales vertically, or with read replicas, as a separate decision.

## Exam tips & traps

- **"Least operational overhead" + relational** → RDS or Aurora, never a database on EC2.
- **"Needs OS access", "vendor-specific configuration" or "engine version RDS doesn't support"** → EC2. For Oracle or SQL Server, RDS Custom is the managed middle ground.
- **Trap: "RDS tunes my queries."** Query tuning is the customer's job on every model, including RDS.
- **Trap: "NoSQL can't do transactions."** DynamoDB transactions are ACID: up to 100 actions and 4 MB, at **2×** the read or write cost per item, within one Region.
- **Trap: Redshift for an order-processing app.** Redshift is a columnar OLAP warehouse. Transactional apps go to RDS or Aurora.
- **Trap: "A database on EC2 is highly available."** One instance is one AZ. High availability is your own engineering.
- **Scaling direction:** ACID systems traditionally scale **up** (bigger instance). BASE systems scale **out** (more partitions).
