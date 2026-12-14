---
id: aws-057-aurora-global-multi-master
domain: aws
title: "Aurora Global Database & Multi-Master"
order: 57
section: "Relational Database Service (RDS)"
sources:
  - https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/aurora-global-database.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/aurora-global-database.configuration.requirements.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/aurora-global-database-disaster-recovery.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/aurora-global-database-write-forwarding.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/Aurora.Overview.Endpoints.html
  - https://aws.amazon.com/rds/aurora/faqs/
  - https://aws.amazon.com/about-aws/whats-new/2025/05/amazon-aurora-global-database-support-10-secondary-region-clusters/
  - https://aws.amazon.com/about-aws/whats-new/2019/08/amazon-aurora-multimaster-now-generally-available/
preQuestions:
  - "Your Aurora global database's primary Region goes down. Does Aurora automatically promote a secondary Region, and can you get back every committed transaction?"
  - "An app in eu-west-1 connects to the local secondary cluster of an Aurora global database and runs an INSERT. Where is that row actually written first?"
---
# Aurora Global Database & Multi-Master

## The problem: one Region is still one failure domain

An Aurora cluster keeps six copies of its data across three AZs ([[aws-056-aurora-architecture-serverless|Aurora architecture]]), but all of them are in **one Region**. That leaves two gaps:

- **Distance.** Users in Singapore reading from `us-east-1` pay a cross-Pacific round trip on every query.
- **Regional disasters.** If the Region becomes unavailable, Multi-AZ doesn't help, because every AZ is in that Region.

Ordinary cross-Region read replicas use the database engine's own replication (MySQL binlog, for example). That work runs on the database instances and competes with your queries, and the lag grows with the write rate. **Aurora Global Database** moves the replication down into the storage layer.

## The mechanism: storage-level replication between Regions

A global database is a group of Aurora clusters:

- **One primary cluster** in one Region. It has the only writer, plus up to 15 replicas, as usual.
- **Up to 10 secondary clusters**, each in a different Region. They are **read-only**. Because a secondary has no writer, it can hold up to **16** read-only instances. Each secondary added costs the primary one reader slot, so the primary may have at most **15 − s** replicas, where *s* is the number of secondary Regions.

```mermaid
flowchart LR
  APP1["Apps in us-east-1"] --> GW["Global writer endpoint"]
  GW --> P["Primary cluster us-east-1: writer + replicas"]
  P --> V1["Primary cluster volume"]
  V1 -->|"storage-level replication, lag typically under 1 s"| V2["Secondary volume eu-west-1"]
  V1 -->|"storage-level replication"| V3["Secondary volume ap-southeast-1"]
  V2 --> S1["Secondary cluster: up to 16 readers"]
  V3 --> S2["Headless secondary: storage only"]
  APP2["Apps in Europe"] --> S1
```

Aurora ships changes from the primary volume to each secondary volume over **dedicated infrastructure**, with latency **typically under a second**. The instances in the primary cluster are not involved, so replication has **little performance impact** on your workload. Each secondary Region then serves **local-latency reads**.

A **headless secondary** is a secondary cluster with **no DB instances**, only the replicated storage. It is a cheap warm standby: you pay for storage and replication but no compute. Before you can switch over or fail over to it, **you must add an instance**.

**Exam era vs 2026.** On the exam and in older AWS pages, a global database has up to **5** secondary Regions. As of May 2025, it supports up to **10**. Use 5 only if a question depends on that limit.

![Primary Aurora cluster replicating its storage to a read-only secondary cluster in another Region](https://docs.aws.amazon.com/images/AmazonRDS/latest/AuroraUserGuide/images/aurora-global-databases-conceptual-illo.png)
*Figure: Aurora Global Database: the primary cluster's storage replicates to a read-only secondary Region. Source: [Amazon Aurora User Guide: Using Aurora Global Database](https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/aurora-global-database.html)*

### Writing from another Region: write forwarding

Secondaries are read-only, so an app in Europe would normally need a second connection to the primary for writes. With **write forwarding** enabled, the secondary accepts the write SQL and **forwards it to the primary**. The primary executes it, and the change then replicates back to every secondary. The primary stays the single source of truth, and the European app keeps one local endpoint, but every forwarded write still pays the cross-Region round trip. That answers the second pre-question: the row is written **in the primary Region first**.

### The global writer endpoint

The **global writer endpoint** is one DNS name that **always points to the current primary cluster**, including after a switchover or failover to another Region. Apps that use it don't change their connection strings. AWS recommends a low DNS cache TTL, such as **5 seconds**, so clients notice the change quickly.

## Moving the primary: switchover vs failover

**Aurora does not move the primary Region by itself.** The Aurora FAQ is explicit that it doesn't fail over automatically to a secondary Region. You, or your automation, run one of these operations:

| | **Switchover** | **Managed failover** |
|---|---|---|
| When | Planned: maintenance, Regional rotation, failing back | Unplanned: the primary Region is unavailable |
| Waits for full sync? | **Yes**, then makes the old primary read-only | **No**: `--allow-data-loss` |
| RPO | **0** | **Seconds**, the replication lag at the moment of failure |
| Topology afterwards | Same Regions, roles swapped | Old Region rejoins as a secondary when it recovers |

Switchover used to be called "managed planned failover". Both operations need matching major and minor engine versions in the clusters involved. When they don't match, the fallback is a **manual failover**: detach a secondary, promote it to a standalone cluster, and rebuild the global database around it.

During a managed failover, Aurora also:

- tries to **fence writes** on the old primary through the storage layer, to avoid **split brain**, where two Regions both accept writes;
- tries to take a **snapshot of the old primary volume** at the point of failure, so you can recover transactions that never replicated.

So the answer to the first pre-question: **no automatic promotion**, and an unplanned failover can lose the last **seconds** of commits. Only the snapshot of the old volume lets you dig them out later.

**Bounding the loss (Aurora PostgreSQL).** The `rds.global_db_rpo` parameter sets a maximum RPO. If **every** secondary lags beyond it, the primary **blocks commits** until at least one secondary catches up. You trade write availability for a guaranteed bound on data loss.

Other limits worth knowing: no **Backtrack** on a global database, no **Aurora Auto Scaling** in secondary clusters, and a restart or failover of the primary writer also restarts the readers in secondary Regions.

## Aurora multi-master: exam-era only

**On the exam (and in Cantrill's course),** you may meet **Aurora Multi-Master**. AWS launched it in 2019 for **Aurora MySQL 5.6**: several **read-write instances in one Region**, spread across AZs. If one writer failed, the others kept accepting writes, with **no failover** step. Note what it was not: it never spanned Regions.

**As of 2026,** AWS states that **Multi-Master is no longer available as of 28 February 2023**. Today's answers for the same needs:

- **Write availability in one Region:** a single writer with an Aurora Replica in another AZ, which fails over in under a minute, plus [[aws-058-rds-proxy|RDS Proxy]] to hide the failover from the app.
- **Multi-Region reads and DR:** Aurora Global Database, with write forwarding for occasional remote writes.
- **True multi-Region, multi-writer (active-active):** a NoSQL design with [[aws-100-dynamodb-streams-global-tables|DynamoDB global tables]], not Aurora.

## When to use it, and when not

Use a global database when the requirement says **cross-Region DR with an RPO of seconds**, or **low-latency reads on several continents** with one relational source of truth. For a lower bar, cheaper options exist:

- An RDS cross-Region read replica uses engine replication and needs a manual promotion ([[aws-054-rds-read-replicas|RDS read replicas]]).
- Cross-Region snapshot or backup copies leave an RPO of minutes to hours.

## Worked scenario: a Regional outage runbook

A payments service runs a global database: the primary in `us-east-1`, a secondary with two readers in `us-west-2`, and a headless secondary in `eu-west-1`. `us-east-1` becomes unavailable.

1. Check the `AuroraGlobalDBRPOLag` metric and choose the secondary with the least lag, here `us-west-2`.
2. Stop application writes that might still reach `us-east-1`, to avoid split brain.
3. Run a managed failover:

```bash
aws rds failover-global-cluster --region us-west-2 \
  --global-cluster-identifier payments-global \
  --target-db-cluster-identifier arn:aws:rds:us-west-2:111122223333:cluster:payments-usw2 \
  --allow-data-loss
```

4. Apps use the global writer endpoint, so with a 5-second DNS TTL they reconnect to `us-west-2` within a few minutes.
5. When `us-east-1` returns, it rejoins as a secondary. Inspect the snapshot Aurora took of its old volume for unreplicated payments. Later, **switch over** back with an RPO of 0.

The command is illustrative.

## Exam tips & traps

- **"Cross-Region DR, RPO in seconds, RTO in minutes, MySQL/PostgreSQL"** or **"low-latency global reads"** → Aurora Global Database.
- **"Planned Region move, no data loss"** → **switchover**. **"Region outage"** → **failover** (`--allow-data-loss`), with seconds of possible loss.
- **"No connection string changes after a Region failover"** → **global writer endpoint**.
- **"Cheapest standby Region"** → a **headless** secondary. Remember to add an instance before failing over.
- **"Apps in a secondary Region must sometimes write"** → **write forwarding**. The writes still execute in the primary Region.
- Trap: a secondary does **not** accept writes natively, and Aurora does **not** fail over across Regions automatically.
- Trap: **multi-master** was single-Region and is **discontinued**. For multi-Region active-active writes, think DynamoDB global tables.
- Numbers: **10** secondaries (5 in older material), **16** readers per secondary, lag **under 1 s**, switchover RPO **0**.
