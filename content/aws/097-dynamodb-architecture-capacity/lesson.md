---
id: aws-097-dynamodb-architecture-capacity
domain: aws
title: "DynamoDB Architecture & Capacity Modes"
order: 97
section: "NoSQL Databases & DynamoDB"
sources:
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/HowItWorks.CoreComponents.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/HowItWorks.Partitions.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/bp-partition-key-design.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/burst-adaptive-capacity.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/capacity-mode.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/on-demand-capacity-mode.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/provisioned-capacity-mode.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/AutoScaling.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/bp-switching-capacity-modes.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/ServiceQuotas.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Constraints.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/HowItWorks.TableClasses.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Point-in-time-recovery.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/PointInTimeRecovery_Howitworks.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/S3DataExport.HowItWorks.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/disaster-recovery-resiliency.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/EncryptionAtRest.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Streams.html
  - https://aws.amazon.com/about-aws/whats-new/2024/11/amazon-dynamo-db-reduces-prices-on-demand-throughput-global-tables/
preQuestions:
  - "A provisioned table has 4,000 WCU and CloudWatch shows it at 30% of that, yet writes for one hot product ID are throttled. How can a table under its limit throttle?"
  - "An on-demand table has peaked at 10,000 reads per second. A sale pushes it to 50,000 reads per second within a minute. Does every request succeed?"
---

# DynamoDB Architecture & Capacity Modes

## The problem: predictable latency at any size

A relational database on one primary instance gets slower and more expensive as data and traffic grow, and eventually you hit the biggest instance size ([[aws-050-database-models-acid-base|ACID vs BASE]]). **Amazon DynamoDB** takes the opposite trade: a **serverless NoSQL key-value and document database** with no instances to size. It gives single-digit millisecond reads and writes at any scale, as long as you access data **by key**. To use it well, you need to know how it places data and how it meters throughput, because both explain every throttling and cost question.

## The data model

- A **table** holds **items** (like rows). Apart from the key, items need not share attributes: there is no fixed schema.
- An item is at most **400 KB**, and that counts attribute **names** as well as values. Large blobs go to S3, with a pointer in the item.
- Every item is found by its **primary key**:
  - **simple**: a **partition key** only, such as `UserId`, which must be unique;
  - **composite**: **partition key + sort key**, such as `CustomerId` + `OrderDate`, where the *pair* must be unique. All items with the same partition key form an **item collection**, stored together and sorted by the sort key.

There are no database users. Access is controlled by **IAM**, down to individual items if you want. DynamoDB is a public-endpoint service, so private subnets reach it through a gateway VPC endpoint ([[aws-082-vpc-endpoints|VPC endpoints]]). Data is replicated across **multiple Availability Zones** in the Region (exam material often says three), with a **99.99%** availability SLA. It is always **encrypted at rest**: with an AWS owned key by default at no charge, or an AWS managed or customer managed KMS key, which incur KMS charges.

## The mechanism: partitions

A **partition** is an allocation of SSD storage, replicated across AZs, that DynamoDB manages for you. To store an item, DynamoDB runs the **partition key through an internal hash function**, and the hash decides which partition holds it. The sort key only orders items *inside* that partition.

![Table items distributed across partitions by the hash of the partition key value](https://docs.aws.amazon.com/images/amazondynamodb/latest/developerguide/images/HowItWorksPartitionKey.png)
*Figure: items placed on partitions by partition key hash. Source: [DynamoDB guide: Partitions and data distribution](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/HowItWorks.Partitions.html)*

```mermaid
flowchart LR
    w["PutItem CustomerId=c42"] --> h["Hash of partition key"]
    h --> p1["Partition 1"]
    h --> p2["Partition 2, holds c42"]
    h --> p3["Partition 3"]
    p2 --> ic["Item collection c42, sorted by OrderDate"]
```

Each partition can serve at most **3,000 read units and 1,000 write units per second**. DynamoDB adds partitions when you raise throughput beyond what the existing ones support, or when a partition fills with data. You never see or manage them, but their limit is real:

- Traffic spread over **many distinct partition key values** uses all partitions in parallel.
- Traffic concentrated on **one key value** lands on one partition and hits its ceiling, apart from the adaptive-capacity splits below. This is a **hot partition**: it throttles even when the table as a whole has spare capacity. That answers the first pre-question.

Two built-in cushions soften this:

- **Burst capacity**: DynamoDB retains up to **5 minutes (300 seconds)** of unused read and write capacity and spends it on short spikes.
- **Adaptive capacity**: DynamoDB automatically gives a busy partition more of the table's throughput, as long as the table's total provisioned capacity and the partition maximum are not exceeded. It can also isolate a hot item on its own partition, or split an item collection by sort key, unless the sort key rises or falls monotonically or the table has an LSI. A single item is still capped at 3,000 read and 1,000 write units.

![Adaptive capacity lets busy partition 4 exceed its provisioned share within the table total](https://docs.aws.amazon.com/images/amazondynamodb/latest/developerguide/images/adaptive-capacity.png)
*Figure: adaptive capacity on a hot partition. Source: [DynamoDB guide: Burst and adaptive capacity](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/burst-adaptive-capacity.html)*

Neither one fixes a key design where one value genuinely needs more than 1,000 writes per second. The fixes are in [[aws-098-dynamodb-operations-consistency|the next lesson]].

## Capacity units: the metering

Throughput is counted in units per second, and item sizes are **rounded up**:

| Operation | Unit covers | 1 unit buys |
|---|---|---|
| Strongly consistent read | 4 KB | 1 read/s |
| Eventually consistent read | 4 KB | 2 reads/s, so half the cost |
| Transactional read | 4 KB | needs 2 units per read |
| Standard write | 1 KB | 1 write/s |
| Transactional write | 1 KB | needs 2 units per write |

A 3 KB item costs 1 read unit, because 3/4 rounds up to 1. A 20 KB item costs 5 per strongly consistent read, so a single hot item of that size tops out at about 600 strongly consistent reads per second on its partition. A 512-byte write still costs a full write unit.

## Capacity modes

**On-demand** (pay per request, in *read request units* and *write request units*):

- You set nothing. A new on-demand table can immediately sustain **4,000 writes/s and 12,000 reads/s**.
- It instantly handles up to **double the previous peak**. Above that, DynamoDB adds capacity, but traffic that more than doubles the peak **within 30 minutes** can be throttled. In the second pre-question, going from a 10,000 peak to 50,000 in a minute is five times the peak, so some requests may be throttled until capacity catches up. For a planned surge like a sale, **pre-warm** the table (warm throughput) or ramp traffic over at least 30 minutes.
- You can set an optional **maximum throughput** per table or GSI to cap cost.

**Provisioned** (pay per hour for capacity you reserve):

- You set **RCU** and **WCU** per table and per GSI, with a minimum of 1 each.
- **Auto scaling**, through Application Auto Scaling target tracking, keeps utilisation near a target between **20% and 90%**. It reacts after about two minutes of breaching the target, so it is not instant. The console enables it by default.
- **Reserved capacity** discounts long-term commitments.
- Requests beyond capacity are throttled with `ProvisionedThroughputExceededException`, and the SDKs retry with backoff.

Both modes share default quotas of **40,000 read and 40,000 write units per table**, which you can raise. You can switch a table from provisioned to on-demand **up to 4 times in a rolling 24 hours**, and from on-demand back to provisioned at any time.

**On the exam vs 2026.** SAA-C03 questions frame on-demand as the premium option for *unpredictable, spiky or new* workloads, and provisioned with auto scaling as the cheaper choice for *steady, predictable* traffic. That logic still holds. But in November 2024 AWS cut on-demand throughput prices by 50%, and as of 2026 the docs call on-demand the **default and recommended** mode. For a steady, well-understood workload, still answer *provisioned + auto scaling (+ reserved capacity)* for "MOST cost-effective".

## Table classes, backups and recovery

- **Table class**: **Standard** (the default) or **Standard-IA**, which has cheaper storage and more expensive reads and writes. Choose IA when **storage dominates the bill**, such as old logs or history. Indexes use the table's class, and you can change the class later.
- **On-demand backups**: full backups that you create or that **AWS Backup** schedules. They are kept until deleted ([[aws-061-aws-backup|AWS Backup]] adds cross-account and cross-Region copies).
- **Point-in-time recovery (PITR)**: continuous backups with **per-second** restore points for up to **35 days**. A PITR restore **always creates a new table**, and it can be created in another Region. You then repoint the application or copy data back.
- **Export to S3** writes a full or incremental snapshot from the PITR window to S3, ready for Athena, without you scanning the live table.

## When to use DynamoDB, and when not

Use it for key-based access at high or unpredictable scale: sessions, carts, user profiles, IoT readings, leaderboards. Avoid it for ad-hoc analytical queries, joins across entities, or items over 400 KB. Use Redshift or Athena for analytics, RDS or Aurora for relational needs, and S3 for blobs.

## Worked scenario: sizing a provisioned table

An order service on a steady workload needs:

- 80 strongly consistent reads per second of 3 KB items;
- 100 writes per second of 1.5 KB items.

Reads: 3 KB rounds up to 4 KB, which is 1 RCU each. So 80 × 1 = **80 RCU** (40 if eventually consistent reads are acceptable).

Writes: 1.5 KB rounds up to 2 KB, which is 2 WCU each. So 100 × 2 = **200 WCU**.

```bash
aws dynamodb create-table \
  --table-name Orders \
  --attribute-definitions AttributeName=CustomerId,AttributeType=S AttributeName=OrderDate,AttributeType=S \
  --key-schema AttributeName=CustomerId,KeyType=HASH AttributeName=OrderDate,KeyType=RANGE \
  --billing-mode PROVISIONED \
  --provisioned-throughput ReadCapacityUnits=80,WriteCapacityUnits=200
```

Then add auto scaling with a 70% target, so the table grows before throttling. Finally, check the key: if one customer generated most of the orders, those writes would all land on one partition, capped at 1,000 WCU, whatever the table's total.

## Exam tips & traps

- **Stem keywords → DynamoDB:** "serverless NoSQL", "key-value", "single-digit millisecond at any scale", "session state", "millions of requests per second".
- **On-demand** for "unpredictable", "spiky", "new app, unknown traffic", "no capacity planning". **Provisioned + auto scaling** for "steady, predictable, lowest cost".
- **Classic wrong answer:** raise table WCU to fix throttling on **one hot key**. The per-partition limit (1,000 WCU / 3,000 RCU) still applies. Fix the key design.
- **RCU math:** round up to **4 KB**, then halve for eventually consistent. **WCU:** round up to **1 KB**.
- **Trap:** "PITR restores over the existing table". It always creates a **new table**.
- **Trap:** storing a 1 MB document in one item. The maximum is **400 KB**, so store it in S3 with a pointer.
- Numbers: **400 KB** item. **3 AZs**. PITR **35 days**. **40,000** units per table (default, adjustable). Burst keeps **300 s** of unused capacity. Provisioned→on-demand switches **4 per 24 h**.
