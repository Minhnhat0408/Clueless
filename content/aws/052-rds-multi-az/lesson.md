---
id: aws-052-rds-multi-az
domain: aws
title: "RDS Multi-AZ: Instance vs Cluster Deployments"
order: 52
section: "Relational Database Service (RDS)"
sources:
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Concepts.MultiAZSingleStandby.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Concepts.MultiAZ.Failover.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Concepts.MultiAZ.Migrating.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/multi-az-db-clusters-concepts.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/multi-az-db-clusters-concepts-failover.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/multi-az-db-clusters-concepts-connection-management.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Concepts.RDS_Fea_Regions_DB-eng.Feature.MultiAZDBClusters.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_CreateSnapshot.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_UpgradeDBInstance.Maintenance.html
preQuestions:
  - "An RDS for MySQL Multi-AZ DB instance is CPU-bound from reporting queries. A colleague suggests pointing the reports at the standby, since it's \"just sitting there\". Will that work?"
  - "During an RDS Multi-AZ failover, does the application need a new connection string, or does the same endpoint name keep working?"
---
# RDS Multi-AZ: Instance vs Cluster Deployments

## The problem

An RDS DB instance runs in **one subnet, in one AZ** ([[aws-051-rds-architecture|RDS architecture]]). If that host, its storage or the whole AZ fails, a Single-AZ instance is down until RDS can recover it or you restore from a backup. For a production database that is usually unacceptable. You want a **second copy, already up to date, in another AZ, that takes over automatically**.

RDS calls that **Multi-AZ**, and it comes in two flavours:

- the classic **Multi-AZ DB instance**: one primary and one hidden standby;
- the **Multi-AZ DB cluster**: one writer and two readable readers.

Older exam questions and course material often describe only the first. Both are **high availability inside one Region**. Neither is a backup, and neither protects you from a Region outage ([[aws-002-ha-ft-dr|HA vs FT vs DR]]).

## Mechanism 1: Multi-AZ DB instance

```mermaid
flowchart LR
    app["App"] -->|"endpoint DNS name"| p["Primary<br/>AZ a"]
    p -->|"synchronous block-level replication"| s["Standby<br/>AZ b, no connections"]
    p -.->|"on failure, DNS record flips<br/>typically 60-120 s"| s
```

![Primary instance replicating synchronously to a standby in another AZ that clients cannot read](https://docs.aws.amazon.com/images/AmazonRDS/latest/UserGuide/images/con-multi-AZ.png)
*Figure: Multi-AZ DB instance: synchronous replication to a standby that clients cannot read. Source: [Amazon RDS User Guide: Multi-AZ DB instance deployments](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Concepts.MultiAZSingleStandby.html)*

1. RDS keeps a **standby** in a different AZ of the same Region. For Db2, MariaDB, MySQL, Oracle and PostgreSQL it uses Amazon's own failover technology. SQL Server uses Database Mirroring or Always On Availability Groups.
2. Replication is **synchronous at the block level**. A write is acknowledged only once it is stored on **both** the primary and the standby, so a committed transaction is never lost in a failover. The cost is **higher write and commit latency** than Single-AZ, because every commit waits for a cross-AZ round trip.
3. The standby is **not readable**. You can't connect to it at all. AWS states plainly that this "isn't a scaling solution for read-only scenarios".
4. **Failover.** RDS changes the **DNS record of the endpoint** to point at the standby, which becomes the new primary.
   - Failover typically takes **60–120 seconds**, longer with large transactions or a lengthy recovery.
   - The endpoint **name stays the same**, but existing connections drop, so the app must **reconnect**.
   - AWS recommends a JVM DNS cache TTL of **no more than 60 seconds** so clients pick up the new IP.

**What triggers an automatic failover** (shown as reasons in the event log):

- OS patching in the maintenance window;
- the primary host is unhealthy or unreachable (network loss);
- the primary is busy and unresponsive;
- the primary's storage volume fails;
- a customer modification that requires it;
- a **Reboot with failover**, which is also how you **test** failover.

**Side benefits:**

- **Backups.** For MariaDB, MySQL, Oracle and PostgreSQL, snapshots are taken **from the standby**, so the primary sees no I/O suspension during backups. SQL Server still suspends briefly.
- **Maintenance.** RDS patches the standby first, promotes it, then patches the old primary, which becomes the new standby. Downtime shrinks to the failover.

### Converting Single-AZ to Multi-AZ

When you modify an instance to Multi-AZ, RDS:

1. snapshots the primary's EBS volumes;
2. creates the standby's volumes from that snapshot, which then initialise in the background;
3. turns on synchronous replication.

AWS describes this as avoiding downtime, but **performance can suffer**: the new volumes are still loading, and every write now waits for the standby. For a busy production database, AWS's recommended path is different:

1. create a read replica;
2. enable backups on it and convert it to Multi-AZ;
3. let its volumes load;
4. **promote** it to be the new primary.

## Mechanism 2: Multi-AZ DB cluster

```mermaid
flowchart TB
    ce["Cluster endpoint: writes"] --> w["Writer<br/>AZ a"]
    re["Reader endpoint: reads"] --> r1["Reader 1<br/>AZ b"]
    re --> r2["Reader 2<br/>AZ c"]
    w -->|"semisync, needs 1 ack"| r1
    w -->|"semisync"| r2
```

- **Shape:** one **writer** and **two readers**, in **three AZs** of one Region.
- **Engines:** **RDS for MySQL and RDS for PostgreSQL only**. Not Db2, MariaDB, Oracle or SQL Server.
- **Replication:** the engine's native replication, **semisynchronous**. A commit needs an acknowledgment from **at least one** reader. It doesn't wait for every reader to apply the change.
  - Commit latency is typically **lower** than a Multi-AZ DB instance.
  - Readers can still **lag** slightly behind the writer.
- **Readers serve reads.** Use the **reader endpoint** for queries. The **cluster (writer) endpoint** always points at the current writer. Each instance also has its own instance endpoint.
- **Failover** typically completes in **under 35 seconds**. RDS promotes the reader with the most recent change record. Replica lag lengthens failover, because outstanding transactions must be applied first:
  - **MySQL:** both remaining readers must catch up.
  - **PostgreSQL:** the reader with the lowest lag must catch up.
- **Hardware:** only instance classes with **local NVMe SSD** ("d" types such as `db.m6gd`, `db.r6gd`).
- **Not Aurora.** A Multi-AZ DB cluster is three RDS instances, each with its own storage and engine replication. An Aurora cluster shares one distributed storage volume ([[aws-056-aurora-architecture-serverless|Aurora architecture]]).

![Multi-AZ DB cluster with a writer and two readers in three AZs, readable by clients](https://docs.aws.amazon.com/images/AmazonRDS/latest/UserGuide/images/multi-az-db-cluster.png)
*Figure: Multi-AZ DB cluster: one writer and two readable standbys across three AZs. Source: [Amazon RDS User Guide: Multi-AZ DB cluster deployments](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/multi-az-db-clusters-concepts.html)*

## Comparison

| | Multi-AZ DB instance | Multi-AZ DB cluster |
|---|---|---|
| Copies | Primary + 1 standby | Writer + 2 readers |
| AZs | 2 | 3 |
| Replication | Synchronous | Semisynchronous (1 ack) |
| Standby readable | No | Yes, via the reader endpoint |
| Typical failover | 60–120 s | Under 35 s |
| Engines | All RDS engines | MySQL, PostgreSQL |

## Consequences and trade-offs

- **Synchronous means no committed-data loss, not no data loss.** A bad `DELETE` replicates to the standby within the same commit. Recovering from mistakes is the job of [[aws-053-rds-backups-restore|backups and PITR]].
- **You pay for the standby.** You pay for the standby's compute and storage even though, in the instance flavour, it serves no traffic.
- **Clients must behave.** Applications need **retry logic** and a short DNS cache. Otherwise a 60-second failover turns into a long outage for the clients that cached the old IP.
- **Read scaling** needs a cluster or read replicas, not the instance standby.

## When to use it, and when not

- **Use** a Multi-AZ DB instance for any production RDS database that must survive an AZ failure with automatic failover, on any engine.
- **Use** a Multi-AZ DB cluster when the engine is MySQL or PostgreSQL and you also want faster failover, readable standbys or lower commit latency.
- **Not** for Region-level disaster recovery. Use a cross-Region read replica or Aurora Global Database.
- **Not** for dev and test, where the doubled cost buys nothing.

## Worked scenario: testing failover

A team runs `orders-db` as a Multi-AZ PostgreSQL instance and wants to prove that the app survives a failover.

```bash
aws rds reboot-db-instance \
  --db-instance-identifier orders-db \
  --force-failover
```

What happens (timings illustrative):

1. RDS publishes the event `Multi-AZ instance failover started`.
2. The standby in AZ b is promoted, and the endpoint's DNS record now points at it.
3. Existing connections drop. Clients with a 30-second DNS TTL and retry logic reconnect to the **same endpoint name** and reach the new primary. A client that cached the old IP keeps failing until it re-resolves.
4. RDS publishes `Multi-AZ instance failover completed`, the authoritative signal. The console's AZ field can take several more minutes to update.
5. RDS re-establishes a standby in the other AZ, and the deployment is Multi-AZ again.

Subscribe to these RDS events through Amazon SNS or EventBridge so on-call engineers are told when failovers happen.

## Exam tips & traps

- **"Survive an AZ failure with automatic failover"** → **Multi-AZ**.
- **"Standby must also serve reads" or "failover in under 35 seconds"** (MySQL or PostgreSQL) → **Multi-AZ DB cluster**.
- **"Offload read traffic"** → read replicas or a Multi-AZ DB cluster. **Never** the Multi-AZ instance standby, which accepts no connections.
- **"How do you test failover?"** → **Reboot with failover**.
- **"App can't reconnect after failover"** → it cached DNS or pinned an IP. Use the endpoint name with a short TTL (≤ 60 s for the JVM).
- **Trap: "Multi-AZ protects against Region failure."** Multi-AZ stays inside **one Region**.
- **Trap: "Multi-AZ DB cluster on Oracle or SQL Server."** It is **MySQL and PostgreSQL only**.
- **Numbers:** instance failover **60–120 s** · cluster failover **< 35 s** · cluster = **3 AZs**, **1 ack**.
