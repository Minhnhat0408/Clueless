---
id: aws-017-s3-lifecycle-replication
domain: aws
title: "S3 Lifecycle Rules & Replication (CRR/SRR)"
order: 17
section: "Simple Storage Service (S3)"
sources:
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/object-lifecycle-mgmt.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/lifecycle-transition-general-considerations.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/intro-lifecycle-rules.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/replication.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/replication-requirements.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/replication-what-is-isnot-replicated.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/replication-time-control.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-batch-replication-batch.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/delete-marker-replication.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/replication-config-for-kms-objects.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/ServerSideEncryptionCustomerKeys.html
  - https://aws.amazon.com/s3/faqs/
preQuestions:
  - "You add a Cross-Region Replication rule to a bucket that already holds 5 TB of objects. A day later, how much of that 5 TB is in the destination bucket?"
  - "A bucket policy explicitly denies s3:DeleteObject to every principal. A lifecycle rule on the same bucket expires objects after 30 days. Are the objects deleted on day 30?"
---
# S3 Lifecycle Rules & Replication (CRR/SRR)

Two automation engines that are easy to confuse:

- **Lifecycle** changes or deletes objects **inside one bucket as they age**. It is a cost tool.
- **Replication** copies objects **to another bucket** as they are written. It is a resilience, latency and compliance tool.

Put simply, lifecycle moves data through *time*, and replication moves it through *space*.

## Part 1: Lifecycle

### The problem

Logs are hot for a week, read occasionally for a month, and must be kept for years. Nobody will remember to move them by hand. Developers also abandon multipart uploads, and the uploaded parts sit in the bucket, billed and invisible to a normal listing.

### The mechanism

A **lifecycle configuration** is attached to a bucket. It holds up to **1,000 rules**, a limit that is not adjustable. Each rule has:

- a **filter**: a prefix, object tags, object size (`ObjectSizeGreaterThan` / `ObjectSizeLessThan`), or nothing (the whole bucket);
- one or more **actions**:
  - **Transition**: change the storage class of current versions;
  - **Expiration**: delete current versions. In a versioned bucket this only adds a delete marker;
  - **NoncurrentVersionTransition** and **NoncurrentVersionExpiration**: age out old versions in a versioned bucket (see [[aws-018-s3-versioning-object-lock|Versioning & Object Lock]]);
  - **ExpiredObjectDeleteMarker**: remove delete markers that no longer have any versions under them;
  - **AbortIncompleteMultipartUpload**: discard unfinished uploads N days after they started.

S3 evaluates rules in the background. A rule's date is the object's creation time plus N days, **rounded up to the next midnight UTC**. The work is then queued and done **asynchronously**, but billing switches to the destination class **from the date the rule is satisfied**, even if the bytes move later. The one exception is Intelligent-Tiering, which bills only once the move has physically happened. Rules apply to **existing objects too**: add "expire after 30 days" today, and S3 queues every object already older than 30 days.

**A bucket policy cannot stop lifecycle.** Even a policy that denies every action to every principal does not block lifecycle transitions or expirations. The lifecycle engine is not a principal making API calls. Only an Object Lock retention period or legal hold stops a lifecycle expiration from deleting a version.

### The waterfall: transitions only go downhill

![S3 storage class waterfall: lifecycle transition arrows from each class toward colder classes, ending at Deep Archive](https://docs.aws.amazon.com/AmazonS3/latest/userguide/images/lifecycle-transitions-v4.png)
*Figure: the supported lifecycle transitions, all downhill. Source: [Amazon S3 User Guide: Transitioning objects using S3 Lifecycle](https://docs.aws.amazon.com/AmazonS3/latest/userguide/lifecycle-transition-general-considerations.html)*

```mermaid
flowchart LR
    STD["Standard"] --> SIA["Standard-IA"]
    STD --> IT["Intelligent-Tiering"]
    STD --> OZ["One Zone-IA"]
    SIA --> IT
    SIA --> OZ
    IT --> OZ
    STD --> GIR["Glacier IR"]
    SIA --> GIR
    IT --> GIR
    GIR --> GFR["Glacier Flexible"]
    OZ --> GFR
    GFR --> GDA["Deep Archive"]
    OZ --> GDA
```

The diagram omits some edges for readability: Standard, Standard-IA, Intelligent-Tiering and Glacier IR can also jump straight to Flexible Retrieval or Deep Archive. Notable points:

- One Zone-IA can only go to **Flexible Retrieval or Deep Archive**, not to Glacier IR.
- Flexible Retrieval can only go to **Deep Archive**.
- **Deep Archive is terminal.**
- To move **uphill**, lifecycle cannot help. You restore the object and `CopyObject` it to the hotter class.

### Constraints that get tested

1. **Minimum durations are enforced inside a single rule.** Glacier IR has a 90-day minimum, so one rule cannot say "Glacier IR at day 4, Deep Archive at day 20". The Deep Archive step must be at day **94** or later. Two separate rules can do it, but then you pay the early-transition charge.
2. **Small objects.**
   - **On the exam / before September 2024:** objects under 128 KB could still transition to Flexible Retrieval or Deep Archive.
   - **As of 2026:** by default, objects under **128 KB** do not transition to **any** class, because the per-object transition fee outweighs the saving.
   - You can override this with an object-size filter or the `x-amz-transition-default-minimum-object-size` header.
3. **The 30-day rule.**
   - **On the exam:** an object must stay at least **30 days** in Standard before it can transition to Standard-IA or One Zone-IA.
   - **As of 2026:** current docs no longer list it, but nothing says it was lifted and the API may still enforce it. Answer "30 days" on the exam.
4. In a versioned bucket, objects whose replication status is `PENDING` or `FAILED` are not transitioned. Encrypted objects stay encrypted through a transition.

## Part 2: Replication

### The mechanism

You add a **replication configuration** to the source bucket. It contains rules (filter, destination bucket, options) and an **IAM role** that S3 assumes to read from the source and write to the destination. From then on, every new write is copied **asynchronously**. Most arrive quickly; a large object can take hours.

```mermaid
flowchart LR
    W["PUT to source bucket"] --> S["Source bucket, versioning on"]
    S -->|"S3 assumes replication role"| R["Replication engine"]
    R -->|"async copy, optional new class or owner"| D["Destination bucket, versioning on"]
    E["Existing or failed objects"] -->|"S3 Batch Replication job"| R
```

**Requirements:**

- **Versioning enabled on both buckets**, the most common reason replication "doesn't work".
- For a cross-account destination, a destination bucket policy that trusts the source's role.
- For SSE-KMS objects, KMS permissions for the role, including a key the destination can use in its own Region.
- If the source bucket has Object Lock, the destination must have Object Lock too.

**CRR vs SRR** is the same engine. Only the destination Region differs:

- **Cross-Region Replication (CRR)** is used for compliance that demands geographic distance, lower latency for distant users, and compute clusters in two Regions.
- **Same-Region Replication (SRR)** is used to aggregate logs from many buckets or accounts into one, to replicate between production and test accounts, and for data sovereignty: multiple copies that never leave the country.

**Useful options:**

- a different **storage class** at the destination, for example writing replicas straight into Glacier;
- **owner override**, which makes the destination account own the replicas;
- **Replication Time Control (RTC).** It is designed to replicate 99.99% of objects within **15 minutes**, and an **SLA** commits to 99.9% within 15 minutes. It also turns on replication metrics and missed-threshold events. The SLA does not apply while replication traffic exceeds the default 1 Gbps quota. **RTC applies only to live replication.** It does not apply to **Batch Replication**, which is an on-demand job tracked with S3 Batch Operations completion reports.

### What does and doesn't replicate

Replicated by default:

- new objects written after the rule exists;
- metadata, tags and ACL updates;
- Object Lock retention settings;
- unencrypted, SSE-S3, SSE-KMS and SSE-C objects.

**On the exam vs 2026:** older courses say SSE-C objects can't be replicated. As of 2026, AWS documents SSE-C as replicated by default, provided the destination has SSE-C unblocked (`BlockedEncryptionTypes` = `NONE`). Since April 2026 new buckets block it, and a blocked destination rejects SSE-C replicas with 403 (see [[aws-014-s3-encryption-kms|S3 encryption]]).

**Not** replicated:

- **Objects that existed before the rule.** Use **S3 Batch Replication** for these. It is also how you retry failed objects or copy objects to a new destination.
- **Replicas of replicas.** A→B→C does not chain, so Batch Replication is needed for that too.
- Objects in **Glacier Flexible Retrieval or Deep Archive**, or in Intelligent-Tiering's archive tiers.
- **Actions taken by lifecycle on the source.** Configure lifecycle on the destination too if you want the same behaviour.
- Bucket-level settings: lifecycle rules and notification configuration.
- With a **tag-based rule**, objects tagged *after* the `PutObject`.

**Deletes** are the favourite trap:

- A `DELETE` **without** a version ID creates a delete marker. With current (V2, `Filter`-based) rules, the marker is **not replicated** unless you enable *delete marker replication*, which tag-based rules cannot use.
- A `DELETE` **with** a version ID permanently removes that version in the source and is **never** replicated. This is deliberate: a malicious or mistaken permanent delete in the source cannot wipe the replica.

**Two-way replication**: add rules in both directions and turn on *replica modification sync*. This is what Multi-Region Access Point failover relies on ([[aws-019-s3-advanced-features|Advanced Features]]).

## Worked scenario: logs that age out, with a DR copy

An application writes logs to `app-logs` in eu-west-1. Requirements:

- cut storage cost as the logs age;
- delete them after 7 years;
- clean up abandoned uploads;
- keep a copy in eu-central-1 that must be no more than about 15 minutes behind.

```json
{
  "Rules": [{
    "ID": "age-out-logs",
    "Status": "Enabled",
    "Filter": { "Prefix": "logs/" },
    "Transitions": [
      { "Days": 30, "StorageClass": "STANDARD_IA" },
      { "Days": 120, "StorageClass": "GLACIER" }
    ],
    "Expiration": { "Days": 2557 },
    "AbortIncompleteMultipartUpload": { "DaysAfterInitiation": 7 }
  }]
}
```

The Glacier step is at day 120, which leaves Standard-IA its 30-day minimum and more. On the replication side:

1. Enable versioning on both buckets.
2. Add a CRR rule on `logs/` with RTC enabled.
3. Put the same lifecycle rule on the destination, because source lifecycle actions don't replicate.
4. Run one **Batch Replication** job for the logs written before the rule existed.

## Exam tips & traps

- "Cut cost as data ages" → **lifecycle transitions**. "Unfinished multipart uploads on the bill" → **AbortIncompleteMultipartUpload**. "Access pattern unknown" → transition to **Intelligent-Tiering** instead of hand-tuning days.
- "Copy to another Region for **DR / compliance / latency**" → **CRR**. "**Aggregate logs** from many accounts in one Region" → **SRR**.
- "Replicate the objects **already** in the bucket" → **S3 Batch Replication**. Enabling RTC or re-creating the rule does nothing for old objects.
- "Replication must finish within a **predictable, SLA-backed** time" → **RTC, 15 minutes**. RTC covers **live** replication only, never Batch Replication.
- **Classic wrong answer:** "Enable versioning on the source only." **Both** buckets need it.
- **Classic wrong answer:** a bucket policy that blocks lifecycle deletions. Lifecycle ignores bucket policies. Use **Object Lock**.
- **Numbers:**
  - 1,000 lifecycle rules per bucket;
  - the 90-day Glacier IR floor, which gives the "day 94" example;
  - 128 KB as the default minimum object size for a transition;
  - RTC replicates within 15 minutes.
