---
id: aws-056-aurora-architecture-serverless
domain: aws
title: "Aurora Architecture & Aurora Serverless"
order: 56
section: "Relational Database Service (RDS)"
sources:
  - https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/Aurora.Overview.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/Aurora.Overview.StorageReliability.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/Concepts.AuroraHighAvailability.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/Aurora.Overview.Endpoints.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/Aurora.Integrating.AutoScaling.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/Aurora.Managing.Backups.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/AuroraMySQL.Managing.Backtrack.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/Aurora.Managing.Clone.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/aurora-serverless-v2.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/aurora-serverless-v2.how-it-works.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/CHAP_Limits.html
preQuestions:
  - "An Aurora MySQL cluster has exactly one DB instance and no replicas. The Availability Zone holding that instance's host fails. Is the data lost? How long until writes work again?"
  - "You add a third Aurora Replica to a 2 TiB cluster. Does Aurora copy 2 TiB to the new replica before it can serve reads?"
---
# Aurora Architecture & Aurora Serverless

## The problem: in RDS, every copy is a full copy

In RDS for MySQL or PostgreSQL, each DB instance owns its own EBS volume:

- A **Multi-AZ** standby keeps a second full copy, updated synchronously, and it cannot serve reads ([[aws-052-rds-multi-az|RDS Multi-AZ]]).
- Each **read replica** keeps yet another full copy, fed by the engine's asynchronous replication ([[aws-054-rds-read-replicas|RDS read replicas]]).

So more availability or more read capacity means more storage to provision, more replication lag, and a new replica that must be seeded from a snapshot before it is useful.

**Amazon Aurora** is AWS's MySQL- and PostgreSQL-compatible engine that breaks this link. It **separates compute from storage**.

## The mechanism: one cluster volume, many instances

An Aurora **DB cluster** has two layers:

- **The cluster volume.** One virtual, SSD-based volume that spans **three Availability Zones**. When the writer commits, Aurora synchronously writes the data to **six storage nodes** across those AZs. The volume **grows automatically** as data grows, up to **256 TiB** on recent engine versions (128 TiB on many others). On current versions, it also **shrinks** when you drop data, and you pay only for the space used.
- **DB instances.** Exactly **one writer** (primary), which performs every data modification, plus **up to 15 Aurora Replicas** (readers). The readers attach to the **same cluster volume**. They don't hold their own copy of the data.

```mermaid
flowchart TB
  CE["Cluster endpoint, writes"] --> W["Writer, AZ-a"]
  RE["Reader endpoint, reads"] --> R1["Replica, AZ-b, tier 0"]
  RE --> R2["Replica, AZ-c, tier 1"]
  W --> V["Cluster volume: 6 copies across 3 AZs"]
  R1 --> V
  R2 --> V
  V --> S3["Continuous backups to S3"]
```

This answers both pre-questions:

- **A single-instance cluster still keeps six copies in three AZs**, because the storage layer does the replication, not the instances. When the AZ fails, the data survives. However, there is no other instance to take over. Aurora recovers the primary **in the same AZ**, which typically takes **under 10 minutes**. If the whole AZ is down, you have to create an instance in another AZ yourself.
- **A new replica copies nothing.** It attaches to the existing volume, so it can serve reads as soon as the instance is up.

![Aurora writer and readers in three AZs share one six-copy volume backed up to S3](https://docs.aws.amazon.com/images/AmazonRDS/latest/AuroraUserGuide/images/aurora_architecture.png)
*Figure: Aurora separates compute from shared storage. All instances read the same cluster volume, so the arrows between instances do not mean a data copy per reader. Source: [Amazon Aurora User Guide: Amazon Aurora DB clusters](https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/Aurora.Overview.html)*

### Failover and endpoints

If the writer fails and replicas exist, Aurora **promotes a replica**. Service is typically restored in **under 60 seconds, often under 30**. You set the order with **promotion tiers** from **0 (highest)** to **15 (lowest)**. Within the same tier, the **largest** replica wins.

Applications don't connect to instances. They connect to **endpoints**, which are DNS names:

| Endpoint | Points to | Use |
|---|---|---|
| **Cluster (writer)** | The current writer, and it follows failover | All writes, DDL |
| **Reader** | Connection-balanced across the replicas | General read scaling |
| **Custom** | A subset you choose (default quota **5** per cluster) | For example, "the two big replicas for analytics" |
| **Instance** | One specific instance | Diagnosis, fine-grained tuning |

**Aurora Auto Scaling** adds and removes replicas with a target-tracking policy on a metric such as average reader CPU or connections, within a min/max of **0–15**. New replicas use the writer's instance class. It needs **at least one reader** already present before it can work.

### Backups, backtrack and clones

- **Automated backups** are continuous and incremental, go to S3, and **can't be disabled**. Retention is **1–35 days**. The default is 1 day from the CLI or API, and 7 days in the console. A point-in-time restore always creates a **new cluster**. Cluster snapshots you take manually **don't expire**.
- **Backtrack** (**Aurora MySQL only**) **rewinds the same cluster in place** to an earlier time, in minutes, with no new endpoint. You must enable it at **creation** or restore. The window is at most **72 hours**. AWS states it is **not a replacement for backups**.
- **Cloning** creates a new cluster that **shares pages with the source using copy-on-write**. Only pages that later change are copied, so a clone of a large database is fast and initially uses almost no extra storage. Clones stay in the **same Region**. Up to **15** copy-on-write clones per source, after which the next one is a full copy.

### Storage configuration: who pays for I/O

- **Aurora Standard:** you pay per I/O request. It is usually cheaper when I/O is **under 25%** of your Aurora spend.
- **Aurora I/O-Optimized:** no I/O charges, but higher instance and storage prices. It pays off when I/O is **25% or more** of the spend. You can switch to I/O-Optimized **once every 30 days**, and back to Standard at any time.

## Aurora Serverless: capacity that follows the load

With provisioned instances, scaling means changing the instance class or adding instances. **Aurora Serverless** (exam material calls it **v2**) replaces the instance class with a **capacity range** in **Aurora Capacity Units (ACUs)**. One ACU is about **2 GiB of memory**, plus matching CPU and networking.

- Each serverless writer or reader has a current capacity, **measured every second**. It **scales in steps as small as 0.5 ACU**, while statements are running and transactions are open, without a disruptive event.
- The range depends on the engine version: **0.5–128**, then **0–256**, and **0–384** on the newest engine and platform versions.
- **Minimum 0 ACU** enables **auto-pause**: an idle instance scales to zero, and you pay only for storage until the next connection resumes it.
- It is the same Aurora: the same cluster volume and the same up-to-15 readers. You can **mix** serverless and provisioned instances in one cluster.
- **Promotion tier matters.** Readers in tiers **0–1** keep at least the writer's capacity, so they are ready to take over in a failover. Readers in tiers **2–15** scale independently, which suits a reporting reader that idles most of the day.

**Exam era vs 2026.** **Serverless v1** was an earlier product with a different architecture: it scaled by doubling or halving capacity and had to wait for a quiet point to scale. As of 2026 it has reached **end of life**, and AWS describes it as a deprecated product. On the exam, "serverless relational database that scales automatically" means Aurora Serverless, and in 2026 that is always the v2 design.

## When to use what

- **Aurora provisioned** fits steady production load with high availability needs, many readers, or fast failover.
- **Aurora Serverless** fits spiky or unpredictable traffic, dev/test, rarely used apps, and new apps with unknown load.
- **Plain RDS** is the cheaper choice for a small, steady database, or when you need an engine Aurora doesn't offer (Oracle, SQL Server, Db2, MariaDB).

## Worked scenario: reporting that hurts checkout

An e-commerce cluster has a `db.r7g.2xlarge` writer and two replicas of the same size in other AZs. Every night, a reporting job uses the reader endpoint and slows down checkout's product reads.

1. Add a serverless reader in **tier 15** with a range of **0–64 ACU**. It idles near zero during the day and grows during the report.
2. Create a **custom endpoint** `reporting` that contains only that reader, and point the job at it:

```bash
aws rds create-db-cluster-endpoint --db-cluster-identifier shop \
  --db-cluster-endpoint-identifier reporting --endpoint-type READER \
  --static-members shop-report-sv2
```

3. Keep both provisioned replicas in **tiers 0 and 1** behind the reader endpoint as failover targets.

The commands are illustrative. Checkout reads no longer compete with the report, and failover still goes to a full-size replica.

## Exam tips & traps

- **"MySQL/PostgreSQL compatible, faster failover, storage grows automatically, up to 15 low-lag replicas"** → Aurora.
- **"Unpredictable or intermittent load, pay for what you use, scale to zero"** → Aurora Serverless, with a minimum of 0 ACU.
- **"Undo a bad DELETE in minutes on the same cluster"** → **Backtrack**, only on Aurora MySQL and only if enabled at creation. PITR builds a new cluster.
- **"Instant test copy of production"** → **clone** (copy-on-write). Not a snapshot restore.
- **"Send analytics to specific replicas"** → **custom endpoint**. The reader endpoint balances across all replicas.
- Trap: "one instance means one copy". Storage is always **6 copies in 3 AZs**. Compute HA needs **at least one replica in another AZ**.
- Numbers: **6 / 3 / 15**; failover under **60 s**, often under **30 s**, versus about **10 min** without replicas; backups **1–35 days**, can't be disabled; backtrack **72 h**; I/O-Optimized at **25%** of spend.
