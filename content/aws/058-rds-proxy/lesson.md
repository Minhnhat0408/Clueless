---
id: aws-058-rds-proxy
domain: aws
title: "RDS Proxy"
order: 58
section: "Relational Database Service (RDS)"
sources:
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/rds-proxy.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/rds-proxy.howitworks.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/rds-proxy-planning.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/rds-proxy-pinning.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/rds-proxy-connections.html
  - https://aws.amazon.com/rds/proxy/pricing/
preQuestions:
  - "A Lambda function that queries RDS for MySQL scales to 2,000 concurrent executions during a sale, and the database starts refusing connections. Would a larger DB instance class be the best fix? What would you put in between?"
  - "An RDS Multi-AZ instance fails over. A Java app caches DNS results for 60 seconds. Roughly how long is the app blind to the new primary, and how could a proxy shorten that?"
---
# RDS Proxy

## The problem: connections are expensive, and serverless opens lots of them

Opening a database connection is not free. The client and server do a TCP handshake, usually a **TLS handshake**, then **authentication** and capability negotiation. After that, the database keeps per-connection memory and, on MySQL, a thread for as long as the connection stays open. Every engine has a `max_connections` limit derived from the instance's memory.

Classic app servers hide this cost with a **connection pool** inside each process. **AWS Lambda** can't really do that ([[aws-068-lambda|Lambda]]):

- Each concurrent execution environment is a separate process with its own connection.
- During a spike, thousands of environments start at once, and each opens a new connection.
- Environments are frozen and destroyed unpredictably, which leaves idle or half-dead connections behind.

The result is the classic **"too many connections"** error, plus CPU and memory burned on handshakes. Small instance classes, such as **T2 and T3**, can even run out of memory. A bigger instance only raises the ceiling: the next spike hits it again, and you pay for capacity you don't need the rest of the time.

## The mechanism: a managed pool in front of the database

**Amazon RDS Proxy** is a fully managed, highly available proxy that runs **in your VPC**, between the clients and an RDS or Aurora database. Clients connect to the **proxy endpoint** instead of the database endpoint. Usually that endpoint string is the only change to the app.

```mermaid
flowchart LR
  L["2,000 Lambda executions"] -->|"many short client connections"| P["RDS Proxy: pool, multiplex, queue"]
  E["ECS tasks"] --> P
  P -->|"few long-lived connections"| W["Writer instance"]
  P -.->|"read-only endpoint, Aurora"| R["Readers"]
```

Inside the proxy:

1. **Connection pool.** The proxy keeps a set of **long-lived connections** open to the database. Handshakes and authentication against the database happen rarely, not per client.
2. **Multiplexing.** By default, the proxy **reuses a database connection after each transaction**. While client A is idle between transactions, its database connection can run client B's transaction. Thousands of client connections can therefore share a few dozen database connections. AWS calls taking a connection from the pool **borrowing**.
3. **Protection.** You set a maximum share of the database's connections that the proxy may use. When the pool can't serve a request immediately, the proxy **queues or throttles** it. Latency rises, but the database isn't overwhelmed. Beyond the limits you configure, the proxy **rejects** connections, which AWS calls shedding load.

![Many Lambda and EC2 connections enter RDS Proxy, which keeps fewer database connections](https://docs.aws.amazon.com/images/AmazonRDS/latest/UserGuide/images/Proxy-Overview.png)
*Figure: RDS Proxy turns many client connections into fewer pooled database connections. Source: [Amazon RDS User Guide: Amazon RDS Proxy](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/rds-proxy.html)*

### Pinning: when multiplexing stops

Multiplexing is only safe if a transaction doesn't depend on session state left behind by earlier statements. When a client changes that state, the proxy **pins** the client to one database connection until the session ends. Examples:

- `SET` of a session variable that the proxy doesn't track (it tracks common ones such as `time_zone`, `sql_mode` and `autocommit`);
- temporary tables, prepared statements, and table locks;
- any statement whose text is larger than **16 KB**.

A pinned session gets no multiplexing benefit. Watch the CloudWatch metric `DatabaseConnectionsCurrentlySessionPinned`. If every session runs the same `SET` statements at the start, move them into the proxy's **initialization query**, which the proxy applies to each new database connection, and remove them from the app.

## Faster, quieter failover

Without a proxy, a Multi-AZ failover ([[aws-052-rds-multi-az|RDS Multi-AZ]]) works through **DNS**: the endpoint's record is changed to the standby's address. The app's view depends on:

- **DNS propagation** and the record's TTL;
- **local DNS caching**. A JVM that caches lookups keeps sending traffic to the dead address for the whole cache period, which answers the second pre-question;
- **connection timeouts**, while the app waits for replies from a writer that died without closing its sockets.

With RDS Proxy, the client talks to the proxy, and **the proxy endpoint's IP doesn't change**. The proxy itself tracks which instance is the writer. During failover it:

- **keeps idle client connections open**. Only connections in the middle of a transaction or statement are cancelled;
- **queues** new requests while no writer is available;
- sends traffic to the new primary as soon as it is ready.

AWS says this **bypasses DNS caches and reduces failover times by up to 66%** for RDS Multi-AZ DB instances. The same idea helps **Blue/Green Deployments**: the proxy redirects to the green environment at switchover without waiting for DNS.

## Security

- **Client to proxy:** database credentials, or **IAM authentication**. The proxy can **enforce IAM** for clients even if the database itself only uses passwords. TLS **1.0–1.3** is supported, and the proxy presents **ACM certificates**, so clients don't need the RDS CA bundle.
- **Proxy to database:** credentials from **Secrets Manager**, up to **200 secrets** per proxy. Alternatively, on supported engines, **end-to-end IAM authentication**, where the proxy's role needs `rds-db:connect` and no secrets are stored. IAM authentication itself is covered in [[aws-055-rds-security-custom|RDS security]].
- **Network:** the proxy must be in the **same VPC as the database**, and it is **never publicly accessible**, even when the database is. A laptop or an on-premises app needs a VPN or Direct Connect path into the VPC.

## Limits and boundaries

- **One target per proxy:** one RDS DB instance, or one Aurora or Multi-AZ cluster. Several proxies can point at the same database.
- For RDS instances in a **replication** setup, a proxy can attach only to the **writer**, not to a read replica. For Aurora, add **read-only proxy endpoints** to reach the readers.
- **Quotas:** **20 proxies** per account per Region (adjustable), and **20 additional endpoints** per proxy.
- **Engines:** RDS for MySQL, MariaDB, PostgreSQL and SQL Server, and Aurora MySQL and PostgreSQL. **Not** self-managed databases on EC2, and not RDS Custom for SQL Server.
- **Not a cache.** It pools connections, not query results. Caching repeated reads is ElastiCache's job.
- **Pricing:** per **vCPU-hour** of the target database for provisioned instances (minimum **2 vCPUs**), or per **ACU-hour** for Aurora Serverless (minimum **8 ACUs**). Per-second billing applies, with a **10-minute minimum** after creating, starting or modifying.

## When to use it, and when not

**Use it** for:

- Lambda or other bursty clients;
- apps that open and close many connections without their own pooling;
- SaaS apps that hold many idle connections;
- failover-sensitive apps, especially ones with sticky DNS caches;
- enforcing IAM in front of a password-based database.

**Skip it** when a few long-running app servers already pool well and the database is far from its connection limit. The proxy then adds cost and a small latency hop for little gain.

## Worked scenario: a flash sale on Lambda

An orders API on Lambda talks to an RDS for MySQL `db.r6g.large` with two vCPUs. During a sale, 2,000 concurrent executions each open a connection, and MySQL returns `Too many connections`.

1. Create a proxy in the database's VPC and private subnets, with a Secrets Manager secret for `orders_app`. Set the **maximum connections** to **75%** of the database's `max_connections`, leaving room for admin tools.
2. Allow the Lambda security group to reach the proxy on 3306, and the proxy security group to reach the database.
3. Change the Lambda environment variable `DB_HOST` from the instance endpoint to the proxy endpoint. Every function runs `SET SESSION group_concat_max_len = 1000000` on connect, which the proxy doesn't track and which pins each session. Move it into the proxy's initialization query.

Illustrative result: thousands of client connections map to a few dozen database connections. Requests above capacity wait briefly in the proxy queue instead of failing. Cost is roughly 2 vCPU-hours of proxy time per hour, at Region-dependent rates.

## Exam tips & traps

- **"Lambda exhausts database connections"**, **"too many connections"** or **"high CPU from opening connections"** → **RDS Proxy**. A bigger instance, read replicas or ElastiCache are the classic wrong answers.
- **"Reduce failover time, transparent to the app"** → RDS Proxy: same endpoint IP, idle connections kept, **up to 66%** faster on Multi-AZ instances.
- **"Enforce IAM authentication, keep credentials in Secrets Manager"** → RDS Proxy with IAM auth for clients.
- Trap: the proxy is **VPC-only and never public**. "Connect from the internet through RDS Proxy" is wrong.
- Trap: **one database per proxy**, and on RDS replication **only the writer** can be a target.
- Trap: the proxy pools **connections**. It doesn't cache data or add compute.
- Numbers: **20** proxies per Region, **20** extra endpoints, **200** secrets, **16 KB** statement pins, **66%** faster failover.
