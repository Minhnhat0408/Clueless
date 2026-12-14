---
id: aws-015-s3-storage-classes-part-1
domain: aws
title: "S3 Storage Classes — Part 1: Standard, Express One Zone, Intelligent-Tiering & Infrequent Access"
order: 15
section: "Simple Storage Service (S3)"
sources:
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/storage-class-intro.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/intelligent-tiering.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/intelligent-tiering-overview.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-express-one-zone.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/directory-buckets-overview.html
  - https://aws.amazon.com/s3/storage-classes/
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/analytics-storage-class.html
preQuestions:
  - "S3 Standard keeps data in at least 3 AZs, and S3 One Zone-IA in exactly 1. Which one has the higher designed durability?"
  - "You move 10 million thumbnails of about 20 KB each from S3 Standard to S3 Standard-IA to save money. Does the storage bill go down, stay flat, or go up?"
---
# S3 Storage Classes — Part 1: Standard, Express One Zone, Intelligent-Tiering & Infrequent Access

## The problem: one price doesn't fit all data

A product image viewed a million times a day and a tax PDF opened once a year cost the same to store in S3 Standard. You can lower the price of cold data, but only by accepting something in return:

- a fee every time you read it;
- a minimum billing period;
- a minimum billable size;
- fewer Availability Zones;
- or, for the Glacier classes, a wait before you can read it.

A **storage class** is a per-object setting (`x-amz-storage-class`) that picks one of these trade-offs. **Part 1** covers the classes you read in milliseconds without a restore step. Archive classes are in [[aws-016-s3-storage-classes-part-2|Part 2]].

## Terms to pin down first

- **Durability**: the chance your object is *not lost* over a year. Every class except legacy Reduced Redundancy is designed for **99.999999999% (11 nines)**.
- **Availability**: the chance you can *read it right now*. This is what varies between classes.
- **Minimum storage duration**: delete or transition the object earlier and you still pay for the full period.
- **Minimum billable object size**: smaller objects are billed as if they were this size.
- **Retrieval fee**: a per-GB charge for reading, on top of the storage price.

## The mechanism: what each class gives up

| Class | Designed availability | AZs | Min duration | Min billable size | Retrieval fee |
|---|---|---|---|---|---|
| **S3 Standard** | 99.99% | ≥3 | none | none | none |
| **S3 Express One Zone** | 99.95% | **1** | 1 hour* | none | per GB |
| **S3 Intelligent-Tiering** | 99.9% | ≥3 | none | none | **none** (monitoring fee per object) |
| **S3 Standard-IA** | 99.9% | ≥3 | **30 days** | **128 KB** | per GB |
| **S3 One Zone-IA** | 99.5% | **1** | **30 days** | **128 KB** | per GB |
| Glacier Instant Retrieval | 99.9% | ≥3 | 90 days | 128 KB | per GB |
| Glacier Flexible / Deep Archive | 99.99% after restore | ≥3 | 90 / 180 days | n/a | per GB + restore |

\* The AWS product page lists a 1-hour minimum and a per-GB retrieval charge for Express One Zone. The user guide's table shows no minimum duration.

The key distinction is **durability versus resilience to losing an AZ**. One Zone-IA has the same 11-nines design against disk and device failure, but its data lives in one AZ, so **a destroyed AZ means lost data**. Only One Zone-IA and Express One Zone carry that risk.

### S3 Standard: the baseline

S3 Standard is the default when no storage class is given. Data is stored redundantly across **at least 3 AZs**, it has the highest storage price of these classes, and there are **no hidden fees**: no retrieval charge, no minimum duration, no minimum size. Use it for data read more than about once a month, and for anything short-lived.

### S3 Express One Zone: speed, not savings

Express One Zone lives only in **directory buckets**, which sit in one AZ you choose. You place compute in the same AZ. AWS quotes **single-digit-millisecond** latency, up to **10x faster** data access and up to **80% lower request costs** than Standard. The saving is per *request*: reading data still carries a per-GB charge. How it differs:

- Authorization is **session-based**. `CreateSession` returns temporary credentials that expire after **5 minutes**, and the SDK refreshes them for you.
- Object operations go to **Zonal endpoints**; bucket management goes to Regional ones.
- **Block Public Access is always on** and ACLs are always disabled.
- You can't move data in or out of it with lifecycle transitions.

Use it for ML training data, interactive analytics, and other hot, request-heavy data that you can afford to lose if the AZ goes down, or that you keep a copy of elsewhere.

### Standard-IA and One Zone-IA: cheap to keep, costly to touch

**IA** means *infrequent access*. Both classes have a lower storage price than Standard, millisecond reads, and three charges that punish the wrong data:

- a **per-GB retrieval fee** on every read;
- a **30-day minimum**: an object deleted on day 10 is billed for 30;
- a **128 KB minimum**: a 20 KB object is billed as 128 KB.

So they fit **long-lived objects larger than 128 KB, read about once a month**. AWS says to use **Standard-IA** for a primary or only copy that can't be re-created. Use **One Zone-IA** only when you can **re-create** the data if the AZ fails, for example derived thumbnails or a cross-Region replica. AWS lists it at **20% less than Standard-IA**.

### Intelligent-Tiering: let S3 watch the access pattern

When you **don't know** how often objects will be read, guessing wrong either way costs money. **S3 Intelligent-Tiering** charges a small **monitoring and automation fee per object** and moves each object between tiers itself:

```mermaid
stateDiagram-v2
  [*] --> Frequent: uploaded
  Frequent --> Infrequent: 30 days no access
  Infrequent --> ArchiveInstant: 90 days no access
  Infrequent --> Frequent: any GET
  ArchiveInstant --> Frequent: any GET
  ArchiveInstant --> ArchiveAccess: opt-in, 90 to 730 days
  ArchiveAccess --> DeepArchiveAccess: opt-in, 180 to 730 days
```

- The three **automatic tiers** (Frequent, Infrequent, Archive Instant Access) all serve reads in **milliseconds**. The product page quotes up to **40%** storage savings in the Infrequent tier and up to **68%** in Archive Instant Access.
- **No retrieval fees, no minimum duration, and moving between tiers is free.** A `GET` simply moves the object back to Frequent. `HEAD`, tagging calls and `LIST` do not count as access.
- The two **optional archive tiers** behave like Glacier Flexible Retrieval and Deep Archive: a read needs a restore first, taking hours. Turn them on only for data that can wait.
- **Objects smaller than 128 KB** are never monitored or moved. They stay in Frequent Access, and AWS's product page says they are **not charged the monitoring fee**.

### How do you find out which data is "infrequent"?

Guessing costs money, so S3 can measure it. **S3 Storage Class Analysis** (an S3 analytics feature) watches the access patterns of a bucket, or of a filtered set of objects by prefix, tag or both, and helps you decide **when to move Standard data to Standard-IA**. It needs **30 days or more** of observation before it gives a result, the console graphs update daily, and you can export the daily data to a bucket (CSV) for BI tools. Two limits matter on the exam:

- its recommendations cover **only Standard to Standard-IA**, not One Zone-IA, Intelligent-Tiering or Glacier;
- it looks only at Standard objects **larger than 128 KB**, and it is a paid feature.

Its output feeds the lifecycle rule you write ([[aws-017-s3-lifecycle-replication|Lifecycle]]). For a bucket-wide view of usage and activity, see S3 Storage Lens in [[aws-019-s3-advanced-features|Advanced Features]].

## When to use which

```mermaid
flowchart TD
  A{"Access pattern known?"} -->|no or changing| IT["Intelligent-Tiering"]
  A -->|yes| B{"How often read?"}
  B -->|"more than monthly"| C{"Need single-digit ms, one AZ OK?"}
  C -->|yes| EX["Express One Zone"]
  C -->|no| ST["Standard"]
  B -->|"about monthly, objects over 128 KB, kept 30+ days"| D{"Can the data be re-created?"}
  D -->|yes| OZ["One Zone-IA"]
  D -->|no| SIA["Standard-IA"]
  B -->|"quarterly or rarer"| GL["Glacier classes, see Part 2"]
```

Moving data between classes on a schedule is done with lifecycle rules ([[aws-017-s3-lifecycle-replication]]).

## Worked scenario: the thumbnail trap

These prices are **made up** to show the shape of the calculation. Real prices vary by Region. Say Standard costs 1.00 unit per GB-month and Standard-IA costs 0.55 units.

You have 10 million thumbnails of **20 KB** each, which is 200 GB of real data.

- In **Standard**: 200 GB × 1.00 = **200 units/month**.
- In **Standard-IA**: each object is billed as **128 KB**, so the billed size is 10M × 128 KB ≈ **1,280 GB**. That gives 1,280 × 0.55 ≈ **704 units/month**. The bill **goes up about 3.5x**, before any retrieval fees.
- In **Intelligent-Tiering**: every object is under 128 KB, so nothing is ever tiered. You pay Frequent Access tier rates and no monitoring fee, so there are no savings.

**Conclusion:** keep tiny objects in Standard, or bundle them into larger archives first. IA classes reward **few, large, rarely read** objects.

## Exam tips & traps

- **"Unknown, changing or unpredictable access pattern"** → **Intelligent-Tiering**. It has no retrieval fees and no minimum duration. Writing your own lifecycle rules for this is the wrong answer.
- **"Infrequently accessed, must survive an AZ loss" or "only copy"** → **Standard-IA**. **"Can be re-created" or "secondary copy, cheapest"** → **One Zone-IA**.
- **"Glacier or One Zone is less durable"** → false. **Durability is 11 nines for every class**. What differs is availability and the number of AZs.
- **"Single-digit-millisecond latency, co-located with compute, one AZ is acceptable"** → **S3 Express One Zone** in a directory bucket.
- **"Short-lived data or tiny objects"** → stay in **Standard**. IA classes bill at least 30 days and 128 KB.
- **"Find which data to tier" / "analyze access patterns to decide when to move Standard objects to Standard-IA"** → **S3 Storage Class Analysis**. It only advises on Standard to Standard-IA, and needs 30+ days of data. Intelligent-Tiering is the answer when you want S3 to act automatically instead.
- **"Read many times a month"** → Standard. IA retrieval fees exceed the savings.
- Numbers: availability is 99.99% for Standard, 99.9% for Standard-IA and Intelligent-Tiering, 99.5% for One Zone-IA and 99.95% for Express One Zone. Intelligent-Tiering moves objects at 30 and 90 days.
- **Exam era vs 2026:** S3 Express One Zone and directory buckets are newer than much of the SAA-C03 question pool, so older questions may not mention them. As of 2026 they are the answer for "lowest-latency S3, single AZ".
