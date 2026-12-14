---
id: aws-016-s3-storage-classes-part-2
domain: aws
title: "S3 Storage Classes — Part 2: Glacier Classes, Retrieval & Choosing a Class"
order: 16
section: "Simple Storage Service (S3)"
sources:
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/glacier-storage-classes.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/restoring-objects-retrieval-options.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/storage-class-intro.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/archival-storage.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/restoring-objects.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/archived-objects.html
  - https://aws.amazon.com/s3/faqs/
  - https://aws.amazon.com/s3/pricing/
  - https://docs.aws.amazon.com/amazonglacier/latest/dev/introduction.html
preQuestions:
  - "A compliance archive lives in S3 Glacier Deep Archive. An auditor wants one file within 30 minutes. Which retrieval option do you pick, and will you make the deadline?"
  - "You move 10 million log files of 20 KB each from S3 Standard to S3 Glacier Flexible Retrieval to cut cost. Does the bill drop by about 85%, barely move, or go up?"
---
# S3 Storage Classes — Part 2: Glacier Classes, Retrieval & Choosing a Class

[[aws-015-s3-storage-classes-part-1|Part 1]] covered the "online" classes: Standard, Express One Zone, Intelligent-Tiering, Standard-IA and One Zone-IA. This part covers the three **S3 Glacier storage classes**, how you get data back out of them, and the billing rules that make a "cheap" class expensive.

## The problem: data you must keep but almost never read

Backups, audit logs, medical scans and raw footage must often be kept for years but are rarely read. Paying the S3 Standard price for them is wasteful. The Glacier classes make storage much cheaper. In return you accept one or more of:

- a **retrieval fee** per GB read;
- a **minimum storage duration**, the billing floor: delete, overwrite or transition earlier and you still pay for the rest of the period;
- a **wait**: the object is *archived* and must be restored before you can `GET` it.

**Durability does not change.** Every Glacier class is designed for the same 99.999999999% (11 nines) durability as Standard and stores data across at least 3 Availability Zones. "Colder" means slower to *read*, never "less safe".

## The three Glacier classes

| | Glacier Instant Retrieval (`GLACIER_IR`) | Glacier Flexible Retrieval (`GLACIER`) | Glacier Deep Archive (`DEEP_ARCHIVE`) |
|---|---|---|---|
| Designed access | about once a quarter | 1–2 times a year | less than once a year |
| Read path | normal `GET`, milliseconds | **restore first** | **restore first** |
| Min storage duration | 90 days | 90 days | 180 days |
| Min billable object size | 128 KB | none, but 40 KB overhead | none, but 40 KB overhead |
| Availability (designed) | 99.9% | 99.99% after restore | 99.99% after restore |

- **Glacier Instant Retrieval** is not really archival. It has the same latency and throughput as Standard-IA, with **lower storage cost but higher retrieval cost** than Standard-IA. Think of it as "Standard-IA for data read quarterly".
- **Glacier Flexible Retrieval** (formerly just "S3 Glacier") is archival. You pick how fast a restore runs, and Bulk restores are free (as of 2026; older material priced Bulk per GB).
- **Deep Archive** is the lowest-cost storage AWS sells. AWS positions it for multi-year compliance retention and for data you can wait hours, up to days, to get back.

## The mechanism: restore, then read

For Flexible Retrieval and Deep Archive the bytes are not reachable in real time. You call `RestoreObject` with two parameters: a **retrieval tier** (speed) and **`Days`**, how long the temporary copy should live.

```mermaid
flowchart LR
    A["Object in GLACIER or DEEP_ARCHIVE"] --> B["RestoreObject: Tier + Days"]
    B --> C{"Tier"}
    C -->|Expedited| D["1-5 min, Flexible only"]
    C -->|Standard| E["3-5 h Flexible, within 12 h Deep"]
    C -->|Bulk| F["5-12 h Flexible, within 48 h Deep"]
    D --> G["Temporary copy, billed at Standard rate"]
    E --> G
    F --> G
    G --> H["GET works until copy expires"]
    H --> I["Copy deleted, archive untouched"]
```

What actually happens:

1. S3 queues a restore job. A `HEAD` on the object shows `ongoing-request="true"`. S3 processes only one restore request at a time per object.
2. When the job finishes, S3 creates a **temporary copy** next to the archived object. `HEAD` now shows `ongoing-request="false"` and an `expiry-date`.
3. While the copy exists you pay **twice**: the archive at the Glacier rate, plus the copy at the **S3 Standard** rate.
4. The expiry is the completion time plus `Days`, rounded up to the next midnight UTC. Then S3 deletes the copy. The object's storage class **never changed**: `HEAD` still reports `GLACIER`. To get a permanent hot copy, restore it and then `CopyObject` it over itself with a new storage class.

The retrieval tiers, from the AWS docs:

| Tier | Flexible Retrieval | Deep Archive |
|---|---|---|
| **Expedited** | 1–5 minutes (objects under 250 MB) | **not available** |
| **Standard** (default) | 3–5 hours | within 12 hours |
| **Bulk** | 5–12 hours, **free** | within 48 hours |

Two refinements to know:

- **Expedited is best-effort.** It can be rejected when demand is high. **Provisioned capacity** guarantees it: each unit allows at least 3 Expedited retrievals every 5 minutes and up to 300 MB/s.
- **Restoring millions of objects** runs into a 1,000 requests-per-second restore quota. AWS's answer is **S3 Batch Operations**, which takes a manifest and restores billions of objects from one job. With Batch Operations, Standard restores from Flexible Retrieval typically start within minutes, and overall throughput reaches 1–2 PB per day per account. You can also upgrade an in-progress restore to a faster tier.

## The cost traps: why cheap classes get expensive

1. **Minimum duration.** Delete a Deep Archive object on day 30 and you pay for the remaining 150 days. Short-lived data never belongs in Glacier.
2. **Per-object overhead.** Each object archived to Flexible Retrieval or Deep Archive carries **40 KB of extra metadata**:
   - **32 KB** is billed at the Glacier rate. It indexes the archive.
   - **8 KB** is billed at the **S3 Standard** rate. It keeps the key name and metadata listable.

   For tiny objects the overhead can exceed the data, so aggregate them first (tar or zip them into large objects).
3. **Per-object transition requests.** A lifecycle transition costs a request fee per object. Millions of tiny files mean millions of fees. This is why S3 lifecycle stopped transitioning objects under 128 KB by default (see [[aws-017-s3-lifecycle-replication|Lifecycle & Replication]]).
4. **Retrieval fees.** Glacier IR's per-GB read fee is higher than Standard-IA's. Read it monthly and Standard-IA would have been cheaper.

## Choosing a class

```mermaid
flowchart TD
    Q1{"Access pattern known?"} -->|"No or changing"| IT["Intelligent-Tiering"]
    Q1 -->|Yes| Q2{"How often read?"}
    Q2 -->|"Often"| ST["Standard"]
    Q2 -->|"About monthly, need ms"| SIA["Standard-IA or One Zone-IA"]
    Q2 -->|"About quarterly, need ms"| GIR["Glacier Instant Retrieval"]
    Q2 -->|"1-2 times a year, minutes to hours ok"| GFR["Glacier Flexible Retrieval"]
    Q2 -->|"Under once a year, 12-48 h ok"| GDA["Glacier Deep Archive"]
```

Use the Glacier classes when the data is large per object, long-lived (past the 90 or 180-day floor), and rarely read. Avoid them for small files, data you might delete soon, and data a user clicks on and expects to load instantly (unless it is Glacier IR).

**On the exam vs 2026.** On the exam, "Amazon S3 Glacier" may still refer to the old standalone service, with *vaults*, *archives* and *Vault Lock*. As of 2026, that vault-based Amazon Glacier service no longer accepts new customers. AWS recommends the S3 Glacier storage classes inside ordinary S3 buckets, which is what this lesson describes.

## Worked scenario: a 7-year compliance archive

A clinic must keep 50 TB of imaging studies for 7 years. Auditors request a few hundred GB about once a year and give two days' notice. The objects average 5 MB, about 10 million objects.

Illustrative monthly storage cost (us-east-1 list prices, December 2026, so check the pricing page for your Region):

| Class | ≈ $/GB-month | 50,000 GB |
|---|---|---|
| Standard | 0.023 | ≈ $1,150 |
| Glacier Instant Retrieval | 0.004 | ≈ $200 |
| Glacier Flexible Retrieval | 0.0036 | ≈ $180 |
| Glacier Deep Archive | ≈ 0.001 | ≈ $50 |

The overhead for 10 million objects in Deep Archive is about 320 GB at the Deep Archive rate (≈ $0.30) plus 80 GB at the Standard rate (≈ $1.85). Transitioning 10 million objects into Deep Archive costs ≈ $500 once (≈ $0.05 per 1,000 requests), repaid by the first month's ≈ $1,100 saving. The yearly audit of 500 GB with a Bulk restore from Deep Archive costs ≈ $1.25 in retrieval fees, and 48 hours fits the two-day notice. **Deep Archive wins by more than 20× over Standard.**

The restore command (output illustrative):

```bash
aws s3api restore-object --bucket clinic-archive --key 2021/study-8812.dcm \
  --restore-request '{"Days":7,"GlacierJobParameters":{"Tier":"Bulk"}}'

aws s3api head-object --bucket clinic-archive --key 2021/study-8812.dcm
# "StorageClass": "DEEP_ARCHIVE",
# "Restore": "ongoing-request=\"false\", expiry-date=\"Tue, 22 Dec 2026 00:00:00 GMT\""
```

Now change one fact: the files are 20 KB log lines, not 5 MB scans. The overhead (40 KB) is twice the data, and, if you override the 128 KB default with a size filter, the 10 million transition requests (≈ $0.03 per 1,000 into Flexible Retrieval, $0.05 into Deep Archive) cost ≈ $300–500 up front to save less than $1 a month. Aggregate first, or leave them in Standard.

## Exam tips & traps

- **Stem keywords:**
  - "archive, retrievable in **milliseconds**" → Glacier Instant Retrieval;
  - "retrieval in **minutes**, occasionally urgent" → Glacier Flexible Retrieval with **Expedited**;
  - "**cheapest**, retrieval within **12–48 hours** is fine" → Deep Archive.
- **Classic wrong answer:** Expedited retrieval from **Deep Archive**. It does not exist. The fastest option there is Standard, within 12 hours.
- **Classic wrong answer:** "Glacier is less durable." All classes have 11 nines of durability. Only the One Zone classes lose data if an AZ is destroyed.
- "Expedited retrievals **must always succeed**" → buy **provisioned capacity**. "Restore **millions** of objects" → **S3 Batch Operations**.
- A restored object is a **temporary copy**. The storage class stays Glacier until you `CopyObject` it to a new class.
- **Numbers:**
  - minimum durations are **90 / 90 / 180 days** (IR / Flexible / Deep);
  - Glacier IR has a **128 KB** minimum billable size;
  - each archived object carries **40 KB** of overhead (32 KB at the Glacier rate, 8 KB at the Standard rate);
  - Flexible Retrieval takes **1–5 min / 3–5 h / 5–12 h**;
  - Deep Archive takes **12 h / 48 h**.
