---
id: aws-054-rds-read-replicas
domain: aws
title: "RDS Read Replicas"
order: 54
section: "Relational Database Service (RDS)"
sources:
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_ReadRepl.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_ReadRepl.Create.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_ReadRepl.Promote.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_ReadRepl.Overview.Differences.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_ReadRepl.XRgn.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/CHAP_Limits.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_WorkingWithAutomatedBackups.BackupRetention.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_PIOPS.Autoscaling.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/Aurora.Integrating.AutoScaling.html
preQuestions:
  - "Your RDS primary fails, and you have a read replica in another AZ. Does RDS switch the application over to the replica automatically, the way Multi-AZ would?"
  - "A user updates their profile, and the very next page load reads it from a read replica. Is the new value guaranteed to be there?"
---
# RDS Read Replicas

## The problem

One DB instance has a ceiling: so many vCPUs and so much memory and I/O. Many applications are **read-heavy**: product pages, reports and dashboards issue far more `SELECT`s than writes. Scaling the instance up gets expensive and eventually stops. [[aws-052-rds-multi-az|Multi-AZ]] doesn't help either, because the instance flavour's standby serves no traffic.

What you want is **more copies that can answer reads**, possibly closer to users in other Regions, and possibly usable as a disaster-recovery copy. RDS calls these **read replicas**.

## The mechanism

![Source DB instance replicating asynchronously to a read replica in another AZ that serves reads](https://docs.aws.amazon.com/images/AmazonRDS/latest/UserGuide/images/read-replica.png)
*Figure: A read replica receives asynchronous replication from the source and serves read-only traffic. Source: [Amazon RDS User Guide: Working with DB instance read replicas](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_ReadRepl.html)*

```mermaid
flowchart LR
    app["App writes and fresh reads"] --> p["Primary<br/>us-east-1a"]
    p -->|"async replication"| r1["Replica 1<br/>us-east-1b, own endpoint"]
    p -->|"async, cross-Region"| r2["Replica 2<br/>eu-west-1, own endpoint"]
    rep["Reports, dashboards"] --> r1
    eu["EU users, reads"] --> r2
```

**Creating a replica:**

1. **Prerequisite.** The source must have **automated backups enabled**, meaning a retention period other than 0. The same applies to a replica that will itself be a source.
2. RDS **takes a snapshot** of the source, which causes a very brief I/O suspension, typically about **one second**. If the source is **Multi-AZ**, RDS snapshots the standby instead and the primary doesn't pause.
3. RDS builds a **read-only DB instance** from that snapshot. It then uses the **engine's native asynchronous replication** to stream every subsequent change. All databases on the source are replicated.
4. The replica gets **its own endpoint**. RDS does **not** split traffic for you: the application, a proxy or a DNS layer must send reads to the replica endpoints.

**Asynchronous** means the primary commits without waiting for the replica. Writes stay fast, but the replica is always slightly behind. That delay is **replica lag**, shown by the CloudWatch metric `ReplicaLag`. A read from a replica is **eventually consistent**: right after a write it may return the old value. Reads that must see the latest write go to the primary.

**Limits and rules:**

- **Quota.** Up to **15 read replicas per source**, an adjustable quota. For Oracle, AWS recommends at most 5, to limit lag.
- **Location.** A replica can be in the same AZ, another AZ, or **another Region**. Within a Region, AWS strongly recommends the **same VPC** as the source.
- **Cross-Region.** RDS can't guarantee more than **five** cross-Region replicas per source, because of ACL entry limits in the source VPC.
- **No autoscaling.** RDS doesn't add or remove replicas as load changes. You create and delete them yourself (Aurora differs, see [[aws-056-aurora-architecture-serverless|Aurora]]).
- **Accounts.** You can't create a replica directly in another AWS account.
- **Encryption.** An encrypted replica needs an **encrypted source**. A cross-Region encrypted replica uses a KMS key in the **destination** Region.
- **Cost.** A replica is billed like any DB instance of its class. Replication traffic **within a Region is free**. **Cross-Region** replication traffic is charged as data transfer out of the source Region.

![Source DB instance in one Region replicating asynchronously to a read replica in another Region](https://docs.aws.amazon.com/images/AmazonRDS/latest/UserGuide/images/read-replica-cross-region.png)
*Figure: A cross-Region read replica. Source: [Amazon RDS User Guide: Creating a read replica in a different AWS Region](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_ReadRepl.XRgn.html)*

**Engine differences that matter:**

| Engine | Replication | Readable? | Replica of a replica |
|---|---|---|---|
| MySQL, MariaDB | Logical (binary log) | Yes, and can even be made writable | Yes |
| PostgreSQL | Physical | Yes | Yes, on certain versions |
| Oracle | Physical | Yes, or "mounted" mode for DR only | No |
| SQL Server | Physical | Yes | No |
| Db2 | Physical | Yes, or "standby" mode for DR only | No |

Oracle **mounted** replicas and Db2 **standby** replicas accept **no user connections**. They exist for cross-Region disaster recovery, not for reads.

## Promotion: turning a replica into a database

**Promoting** a replica (console or `promote-read-replica`) does this:

- Replication **stops**, the instance **reboots**, and it becomes a **standalone, writable DB instance**. This takes several minutes or longer, depending on size.
- It keeps its own parameter and option groups. You can then take PITR backups from it and create replicas of it.
- It is **one-way**. A promoted instance can never become a replica again.
- Promoting one replica **doesn't affect** the source's other replicas.

Why promote?

- **Disaster recovery.** The primary or its Region is gone, so you promote a replica and point the app at its endpoint. Because replication was asynchronous, the replica has only what had **arrived before the failure**: RPO is above zero.
- **Heavy DDL** on MySQL or MariaDB, such as rebuilding indexes on a replica: wait until it is in sync, then promote it and switch the app over.
- **Sharding**, **storage file-system upgrades**, and **migrating to another Region**.

**Deleting the source:**

- Same-Region replicas are **promoted automatically**.
- Cross-Region replicas are promoted for Db2, MariaDB, MySQL, Oracle and SQL Server.
- A cross-Region **PostgreSQL** replica instead goes to replication status `terminated`, and you promote or delete it yourself.

## Consequences and trade-offs

| | Read replica | Multi-AZ DB instance |
|---|---|---|
| Purpose | Read scaling, DR | High availability |
| Replication | Asynchronous | Synchronous |
| Readable | Yes | No |
| Failover | **Manual** promotion; app must repoint to a **new endpoint** | **Automatic**; same endpoint name |
| Cross-Region | Yes | No |

The two are complementary, not alternatives:

- A primary can be Multi-AZ **and** have read replicas.
- A replica can itself be created as **Multi-AZ**, so it survives an AZ failure too.
- For RDS (not Aurora), a **cross-Region replica** is the fastest way back after a Region outage. The RTO is roughly the promotion time, far less than restoring a backup in the new Region.

## When to use them, and when not

- **Use** them for read-heavy workloads, isolating reporting from production, serving reads near users in another Region, and warm cross-Region DR.
- **Don't** use them as the HA mechanism (no automatic failover), for reads that must see the latest write, or to scale **writes**. Every replica still has to apply every write.

## Worked scenario: cutting cross-Region transfer cost

An RDS for MySQL primary in us-east-1 needs **three** read replicas in eu-west-1 for EU reporting.

- **Naive:** create all three from the primary. Every change crosses the Atlantic **three times**, and each crossing is billed as data transfer out of us-east-1.
- **Better:** create one cross-Region replica, then create the other two **from that replica** in eu-west-1:

```bash
aws rds create-db-instance-read-replica \
  --region eu-west-1 \
  --db-instance-identifier rpt-eu-1 \
  --source-db-instance-identifier arn:aws:rds:us-east-1:111122223333:db:shop-db

aws rds modify-db-instance --region eu-west-1 \
  --db-instance-identifier rpt-eu-1 --backup-retention-period 1 --apply-immediately

aws rds create-db-instance-read-replica \
  --region eu-west-1 \
  --db-instance-identifier rpt-eu-2 \
  --source-db-instance-identifier rpt-eu-1
# repeat for rpt-eu-3, also from rpt-eu-1
```

Now only the hop to `rpt-eu-1` is charged. The two cascaded replicas replicate within eu-west-1, which is free. The cost is extra lag on `rpt-eu-2` and `rpt-eu-3`, because each change passes through two hops. Backups were turned on for `rpt-eu-1` because it is now a source. For MySQL, you enable backups after creating the replica.

## Exam tips & traps

- **"Read-heavy app, primary CPU high from SELECT or reporting queries"** → **read replicas**, with reads sent to the replica endpoints.
- **"Low-latency reads for users in another Region"** or **"warm DR in another Region for RDS"** → **cross-Region read replica**, promoted on disaster.
- **"Automatic failover within the Region"** → Multi-AZ, **not** read replicas.
- **"Can't create a read replica"** → turn on **automated backups** (retention > 0) on the source.
- **Trap: "Replicas scale automatically under load."** RDS has **no replica autoscaling**.
- **Trap: "Replication is synchronous, so replica reads are always current."** It is **asynchronous**. Read-your-writes needs the primary.
- **Trap: "A promoted replica can rejoin."** Promotion is **one-way**.
- **Numbers:** **15** replicas per source (adjustable) · creation I/O pause about **1 s**, none if the source is Multi-AZ · same-Region replication traffic **free**.
