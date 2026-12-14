---
id: aws-101-dax-elasticache
domain: aws
title: "In-Memory Caching: DynamoDB Accelerator (DAX) & ElastiCache"
order: 101
section: "NoSQL Databases & DynamoDB"
sources:
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/DAX.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/DAX.concepts.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/DAX.consistency.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/DAX.concepts.cluster.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/V2globaltables_HowItWorks.html
  - https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/WhatIs.html
  - https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/SelectEngine.html
  - https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/Strategies.html
  - https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/Replication.html
  - https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/Redis-Global-Datastore.html
  - https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/VPCs.html
  - https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/in-transit-encryption.html
  - https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/at-rest-encryption.html
  - https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/auth.html
  - https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/Clusters.RBAC.html
  - https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/auth-iam.html
  - https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/in-transit-encryption-enable.html
  - https://aws.amazon.com/about-aws/whats-new/2022/11/amazon-elasticache-supports-iam-authentication-redis-clusters/
  - https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/User-Secrets-Manager.html
preQuestions:
  - "An app reads the same DynamoDB items thousands of times per second, and the team puts DAX in front of the table. One request type uses strongly consistent reads. Does DAX make that request faster?"
  - "A product page shows prices read through a cache that fills itself on a miss and keeps entries for an hour. An admin changes a price in the database. When does the page show the new price?"
---
# In-Memory Caching: DynamoDB Accelerator (DAX) & ElastiCache

## The problem: the same reads, over and over

Most read-heavy systems ask for the same few things again and again: the same product page, the same user profile, the same leaderboard. Each repeat costs a database read.

- In DynamoDB, a read costs **read capacity** and takes single-digit milliseconds.
- In RDS or Aurora, a read costs **CPU and connections** on an instance you have to scale.

A **cache** keeps recent answers in RAM, so a repeat is served in microseconds to sub-milliseconds and never reaches the database. AWS gives you two managed caches with different shapes:

- **DynamoDB Accelerator (DAX)** is a cache built *for DynamoDB only*. It speaks the DynamoDB API.
- **Amazon ElastiCache** is a general in-memory store (Valkey, Redis OSS or Memcached) that you can put in front of anything. It speaks its own protocol, so **your code decides** what goes into it.

## The mechanism of DAX

DAX is a **cluster in your VPC**. Your app swaps the DynamoDB SDK client for the **DAX client** and keeps making the same `GetItem`, `Query` and `PutItem` calls. The client sends them to the cluster, which either answers or **passes them through** to DynamoDB.

![Application with DAX client calls a DAX cluster in a VPC in front of DynamoDB](https://docs.aws.amazon.com/images/amazondynamodb/latest/developerguide/images/dax_high_level.png)
*Figure: app, DAX client and DAX cluster. Source: [DynamoDB guide: DAX concepts](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/DAX.concepts.html)*

```mermaid
flowchart LR
  App["App with DAX client"] --> D{"DAX cluster"}
  D -->|"eventually consistent read, hit"| App
  D -->|"miss: fetch, then cache"| T["DynamoDB table"]
  D -->|"strongly consistent read: pass-through, not cached"| T
  D -->|"PutItem or UpdateItem: write-through"| T
  G["Global table replication"] -->|"writes around DAX"| T
```

### Two separate caches

- **Item cache.** Holds results of `GetItem` and `BatchGetItem`, keyed by primary key. Its default TTL is **5 minutes**, configurable when you create the cluster. It also evicts least-recently-used items when it is full.
- **Query cache.** Holds result *sets* of `Query` and `Scan`, keyed by the request parameters.

The two caches don't share entries. A `Scan` does not warm the item cache.

### Reads and writes

- **Eventually consistent reads** (the DynamoDB default) are served from cache when possible. Latency drops from single-digit milliseconds to **microseconds**.
- **Strongly consistent reads** are **passed through** to DynamoDB, and the result is not cached. That answers the first pre-question: DAX adds a network hop and helps nothing.
- **Writes are write-through.** `PutItem`, `UpdateItem`, `DeleteItem` and `BatchWriteItem` go to DynamoDB first and then into the item cache. The call succeeds only if both succeed.

### Where it goes stale

- **The query cache is not invalidated by writes.** After you update an item, a cached `Query` result that includes it keeps the old value until that entry expires.
- **Writes that don't go through DAX are invisible to it.** That includes another app using the plain SDK, and replicated writes from a global table ([[aws-100-dynamodb-streams-global-tables|global tables]]). DAX serves the old item until its TTL expires.
- **Negative caching.** A "not found" result is cached too.

### Cluster shape

A DAX cluster has a **primary node** and up to **10 read replicas**, so **11 nodes** at most. The primary node handles writes to DynamoDB. Add replicas to scale reads. If the primary fails, a replica is promoted. AWS recommends **at least 3 nodes in different AZs** for production. Clients must be able to reach the VPC: a Lambda function needs to be attached to that VPC.

## The mechanism of ElastiCache

ElastiCache runs **Valkey**, **Redis OSS** or **Memcached**, either as a **serverless cache** with no capacity planning, or as a **node-based cluster** where you choose node types and counts. It is not transparent: the application calls the cache, and you pick a **caching strategy**.

- **Lazy loading (cache-aside).**
  1. Read the cache.
  2. On a **miss**, read the database and write the result into the cache.
  - Only requested data is cached, and losing a node only causes misses.
  - The cost is a miss penalty of three round trips, and **stale data**: a database update doesn't touch the cache. That answers the second pre-question: the page shows the old price until the one-hour TTL expires, unless the admin path also updates or deletes the key.
- **Write-through.** On every database write, also write the cache.
  - The cache is never stale.
  - Every write costs more, and the cache fills with data that may never be read.
- **TTL.** Add an expiry to every key to cap staleness and memory. AWS's guidance is to add a TTL to every write, so you keep most of the benefits of both strategies while capping staleness and clutter.

### Engines

| | Memcached | Valkey / Redis OSS |
|---|---|---|
| Data types | simple values | strings, hashes, lists, sets, **sorted sets**, geospatial |
| Threads | **multithreaded** | not multithreaded |
| Replication and automatic failover | no | yes, with Multi-AZ |
| Backup and restore | serverless caches only | yes |
| Pub/Sub | no | yes |
| Partitioning | yes | yes, in cluster mode enabled |

In Valkey or Redis OSS, a **shard** is one primary plus up to **5 read replicas**.

- **Cluster mode disabled** means one shard: scale reads with replicas and memory with a bigger node.
- **Cluster mode enabled** partitions data across shards and supports online resharding. The limit is **500 nodes per cluster** (a raisable quota, 90 by default), so a cluster can range from **83 shards with 5 replicas each** to **500 single-node shards**.
- Replication is **asynchronous**, so a failover can lose the last few writes.
- **Global Datastore** adds read-only replica clusters in other Regions, for low-latency reads and DR, and lets you promote a secondary. It is available on node-based clusters only.

![Global Datastore: primary Region takes reads and writes, secondary Region serves reads over a cross-Region link](https://docs.aws.amazon.com/images/AmazonElastiCache/latest/dg/images/Global-DataStore.png)
*Figure: a primary and a secondary Region (older labels such as "master" and "TLS 1.2"). Source: [ElastiCache guide: Global Datastore](https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/Redis-Global-Datastore.html)*

### Securing a cache

- **Network.** A node-based cluster or a serverless cache lives in your VPC, behind **security groups** that allow only your application's security group.
- **Encryption in transit.** **TLS** protects client connections and node-to-node traffic. Serverless caches always have it. **On the exam**, a node-based cluster got TLS only when you created it. **As of 2026**, Valkey 7.2+ and Redis OSS 7+ replication groups can also be changed later: set the transit encryption mode to `preferred`, migrate the clients, then set it to `required`.
- **Encryption at rest.** On-disk data and S3 backups are encrypted, with a service key or your own **KMS key**. Serverless caches always have it. On a node-based cluster it is a **creation-time** choice: to add it later you back up, restore into a new cluster and delete the old one.
- **Authentication.** Exam material mostly teaches the **AUTH token**: one shared password per cluster, which requires TLS and gives every authenticated client full access. **RBAC** (Redis OSS 6 and later) is the better answer for per-user control, and serverless caches must use it. RBAC users have their own passwords and an **access string** that limits commands and keys, and Secrets Manager can rotate those passwords ([[aws-091-secrets-manager|Secrets Manager]]). **IAM authentication**, added in late 2022, is the other option: a client sends a short-lived IAM token, valid for 15 minutes, instead of a password, and requires TLS plus Valkey 7.2 or Redis OSS 7 or later.

**Exam era vs 2026.**

- **Names.** Exam stems say "ElastiCache for Redis". As of 2026 the docs say "Valkey or Redis OSS", and Valkey is an open-source, Redis-compatible engine.
- **Reachability.** On the exam, ElastiCache is reachable **only from inside a VPC**. As of 2026, a serverless cache on Valkey 9.0 or later can have a **public endpoint**, which requires IAM authentication and TLS 1.3.
- **Durability.** On the exam, ElastiCache is "just a cache" whose data can be lost. As of 2026, node-based Valkey 9.0 or later in cluster mode can enable **durability**: a Multi-AZ transaction log that survives the loss of every node.

## DAX or ElastiCache?

| Situation | Choose |
|---|---|
| DynamoDB, read-heavy, eventually consistent, **minimal code change**, microseconds | **DAX** |
| Caching RDS or Aurora query results, API responses or computed pages | **ElastiCache** |
| Leaderboards, rate limiting, pub/sub | **ElastiCache (Valkey/Redis OSS)** |
| Strongly consistent reads, or a write-heavy workload | **neither**: DAX passes them through, and a cache doesn't speed up writes |

To offload an RDS database while still running SQL that must be fresh, read replicas are the other option ([[aws-054-rds-read-replicas|read replicas]]). Caches trade freshness for speed.

## Worked scenario: a flash sale

A shop's `Products` table on DynamoDB gets 50,000 eventually consistent `GetItem` calls per second during a one-day sale, mostly for 20 hot items. Without a cache, every read costs capacity and the hot items' partitions throttle.

With a 3-node DAX cluster across three AZs:

- the app swaps in the DAX client, a one-line change;
- hot items are served from the item cache, and repeat reads cost **no read capacity**;
- `UpdateItem` calls for stock levels write through, so later `GetItem` calls see them.

The trap is the **category page**, which uses `Query`. Its cached result keeps showing the old stock count until the query-cache entry expires, because writes don't invalidate the query cache. Set a short query-cache TTL, or read stock with `GetItem`. Rates are illustrative.

## Exam tips & traps

- **"DynamoDB, microsecond reads"**, **"read-heavy DynamoDB with minimal application changes"** or **"hot keys during a sale"** → **DAX**.
- **"Cache query results from RDS/Aurora"** → **ElastiCache**. The classic wrong answer is DAX in front of RDS, which can't work because DAX is DynamoDB-only.
- **"Strongly consistent reads must be faster"** → DAX doesn't help, because it passes them through.
- **"Cache must survive a node failure"**, **"sorted sets / leaderboard"** or **"pub/sub"** → **Valkey/Redis OSS** with Multi-AZ replicas, not Memcached.
- **"Simplest cache, multithreaded, data loss acceptable"** → **Memcached**.
- **"Never serve stale data"** → **write-through**. **"Only cache what is actually requested"** → **lazy loading**.
- **"Cross-Region cache replicas for DR"** → **Global Datastore**. **"No capacity planning"** → **ElastiCache Serverless**.
- **"Encrypt the cache at rest and in transit"**, **"each app must authenticate separately"** → TLS, at-rest encryption chosen at creation, and **RBAC** (or IAM authentication) on Valkey/Redis OSS. A security group alone never authenticates anyone, and an AUTH token is one shared password.
- Numbers: DAX item-cache TTL **5 min** default. **1 primary + 10 replicas**. **3+ nodes** across AZs for production. Valkey/Redis shard: **1 primary + up to 5 replicas**, up to **500 nodes** per cluster (83 shards with 5 replicas each, up to 500 shards with none).
