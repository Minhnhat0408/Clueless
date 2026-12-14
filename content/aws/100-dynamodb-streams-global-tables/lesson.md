---
id: aws-100-dynamodb-streams-global-tables
domain: aws
title: "DynamoDB Streams, Triggers, TTL & Global Tables"
order: 100
section: "NoSQL Databases & DynamoDB"
sources:
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Streams.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/streamsmain.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Streams.Lambda.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/TTL.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/time-to-live-ttl-streams.html
  - https://docs.aws.amazon.com/lambda/latest/dg/services-dynamodb-errors.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/GlobalTables.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/V2globaltables_HowItWorks.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/globaltables.V1.html
  - https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/globaltables_reqs_bestpractices.html
preQuestions:
  - "A Lambda trigger on a DynamoDB table's stream has been failing on every batch since Friday evening because of a bad deploy. You fix it on Monday morning. Which of the weekend's item changes will it still process?"
  - "A global table has replicas in Ireland and Virginia. Two users update the same item in both Regions within the same 100 ms. What does each Region hold a few seconds later, and does either user get an error?"
---
# DynamoDB Streams, Triggers, TTL & Global Tables

## The problem: reacting to changes, and copying them elsewhere

A DynamoDB table is good at storing items. It does nothing, on its own, when an item changes. Real systems need two kinds of reaction:

- **Side effects:** send a welcome email when a user row appears, update a search index, keep a running total, archive an expired session to S3.
- **Copies:** keep the same table readable and writable in Europe and in the US, so that losing a Region doesn't lose the application.

Polling the table is slow, costs read capacity and misses deletes. You want a **change log** that DynamoDB writes for you. That log is **DynamoDB Streams**, and in their default mode **global tables** are built on top of it.

## The mechanism

### DynamoDB Streams: a 24-hour change log

When you enable a stream on a table, every item-level write (insert, update, delete) produces a **stream record**. Key properties from the docs:

- **Retention: 24 hours.** After that, records can be trimmed at any time. There is no way to extend it.
- **Exactly once, ordered per item.** Each change appears once, and the changes to one item appear in the order they happened. There is no global order across items.
- **Shards follow partitions.** Each table partition writes to its own stream shard, and shards split and close automatically.
- **View type**, chosen when you enable the stream, decides what each record carries:

| View type | Record contains | Typical use |
|---|---|---|
| `KEYS_ONLY` | the key attributes | "something changed, go look" |
| `NEW_IMAGE` | the item after the write | replicate the new state |
| `OLD_IMAGE` | the item before the write | audit what was overwritten or deleted |
| `NEW_AND_OLD_IMAGES` | both | compute a diff, e.g. status moved from PAID to SHIPPED |

![DynamoDB stream made of shards, each holding an ordered sequence of stream records](https://docs.aws.amazon.com/images/amazondynamodb/latest/developerguide/images/streams-terminology.png)
*Figure: stream, shards and stream records. Source: [DynamoDB guide: Change data capture with Streams](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Streams.html)*

- **Readers:** no more than **2 processes per shard** at the same time. More can cause read throttling.

### Triggers: Lambda reading the stream

A **trigger** is a Lambda function attached to the stream through an **event source mapping**, the Lambda-side poller ([[aws-068-lambda|Lambda]]).

- Lambda polls the stream **4 times per second** and invokes the function **synchronously** with a batch of records.
- Each open shard is processed **in order** by a single function instance.
- AWS says you can attach **up to two** functions to one stream. A third risks read throttling, so fan out through SNS or EventBridge instead.
- **On error**, Lambda retries the batch **until it succeeds or the data expires**. Expiry is the 24-hour retention. That answers the first pre-question: after a 60-hour outage, everything older than 24 hours is **gone from the stream**, and only the last day's changes are still processed. Configure a maximum retry age and an **on-failure destination** (SQS, SNS or S3) so that failed batches are kept somewhere.

### Kinesis Data Streams for DynamoDB

The second change-capture option sends item changes into a **Kinesis data stream** that you own ([[aws-073-kinesis|Kinesis]]).

| | DynamoDB Streams | Kinesis Data Streams for DynamoDB |
|---|---|---|
| Retention | 24 hours | up to 1 year |
| Consumers per shard | up to 2 | 5 shared, or 20 with enhanced fan-out |
| Duplicates | none | occasionally |
| Ordering | per item, as written | reorder using the record timestamp |
| Processing | Lambda, Kinesis adapter | Lambda, Firehose, Managed Flink, Glue streaming |

You can enable both on the same table.

### TTL: free, lazy expiry

**Time to Live (TTL)** lets each item carry its own expiry time.

- You enable TTL on the table and name one attribute. Its value must be a **Number** holding **Unix epoch seconds**. An ISO date string is silently ignored.
- A background process deletes expired items **typically within a few days** of expiry, not at the exact second.
- Until the delete happens, reads can still return the expired item. Filter on the attribute if that matters.
- The TTL delete **consumes no write throughput**.
- The delete is removed from LSIs and GSIs and appears in the stream as a **service deletion** (a system user), not a user delete. A Lambda trigger can therefore archive expired items to S3.

![A DynamoDB stream feeds a Lambda function through an event source mapping with an optional event filter](https://docs.aws.amazon.com/images/amazondynamodb/latest/developerguide/images/streams-lambda-ttl.png)
*Figure: a stream triggering Lambda through an event source mapping with an optional filter, which can match TTL deletions. Source: [DynamoDB guide: TTL and DynamoDB Streams](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/time-to-live-ttl-streams.html)*

### Global tables: replicas that all accept writes

A **global table** is a set of **replica tables** with the same name and key schema, one per Region. Every replica serves **reads and writes**: this is **multi-active** replication, and the application uses the normal DynamoDB API against its local Region. The SLA is **99.999%**, compared with 99.99% for a single-Region table.

There are two consistency modes. You pick one at creation, and **you can't change it later**:

```mermaid
flowchart LR
  A["Write in eu-west-1"] --> R1["Replica eu-west-1"]
  R1 --> S["Replica's stream"]
  S -->|"MREC: async, usually under 1 s"| R2["Replica us-east-1"]
  S -->|"MREC: async"| R3["Replica ap-northeast-1"]
  B["Write in MRSC table"] -->|"sync to at least one other Region before success"| W["3 Regions: 3 replicas, or 2 replicas plus a witness"]
```

**MREC (multi-Region eventual consistency)** is the default.

- Each replica's **stream** feeds replication to the others. That is why streams are **on by default, and can't be disabled**, on MREC replicas.
- Replication is **asynchronous**, typically within a second.
- **Conflicts:** if two Regions modify the same item at about the same time, the write with the latest internal timestamp wins, per item. This is **last writer wins**. Neither writer gets an error, and the losing write silently disappears everywhere. That answers the second pre-question.
- A strongly consistent read is current only for items last written in the same Region.
- **RPO** is the replication delay, usually seconds.
- MREC supports TTL, and replicated TTL deletes do consume write capacity in the other Regions.
- MREC also works across accounts.

**MRSC (multi-Region strong consistency)**:

- A write is replicated **synchronously** to at least one other Region before it succeeds, so **RPO is zero**.
- Strongly consistent reads are current in any Region.
- It must be deployed in **exactly 3 Regions**: three replicas, or two replicas plus a **witness**. A witness holds data but can't be read or written.
- MRSC does **not** use streams for replication.
- Restrictions: same account only, the table must be empty when you convert it, and there are no TTL, LSIs or transactions.
- A concurrent write to the same item fails with `ReplicatedWriteConflictException`, which you retry.

**Exam era.** Courses and older questions describe the **2017.11.29 (Legacy)** version, where *you* had to enable streams with `NEW_AND_OLD_IMAGES` before creating a global table. **As of 2026**, use version 2019.11.21 (Current), which enables the stream for you on MREC replicas.

## Consequences and trade-offs

- **Capacity.** Every replica absorbs **local writes plus replicated writes**. A provisioned replica sized only for local traffic will throttle.
- **Transactions** are atomic only in the Region where they run.
- **Caches go stale.** Replicated writes bypass DAX ([[aws-101-dax-elasticache|DAX]]).
- **Stream readers in a global table** see every Region's changes. To react only to local writes, store the origin Region in an attribute and filter on it.

## When to use what

- **Change → side effect, within a day:** Streams + Lambda.
- **Long replay, many consumers, or delivery to S3 through Firehose:** Kinesis Data Streams for DynamoDB.
- **Data that should expire:** TTL, not a nightly scan-and-delete job.
- **Low-latency writes in several Regions, or Region-level DR for DynamoDB:** global tables. Aurora's global option has a single writer Region ([[aws-057-aurora-global-multi-master|Aurora Global Database]]).
- **Don't** choose MRSC "just in case": every write pays cross-Region latency.

## Worked scenario: sessions that archive themselves

A login service stores sessions in `Sessions` and wants them to expire after 12 hours and be archived to S3.

1. On login, write the item with `expiresAt = now + 43200`, as a Number.
2. Enable TTL and a stream with `OLD_IMAGE`:

```bash
aws dynamodb update-time-to-live --table-name Sessions \
  --time-to-live-specification "Enabled=true, AttributeName=expiresAt"
aws dynamodb update-table --table-name Sessions \
  --stream-specification StreamEnabled=true,StreamViewType=OLD_IMAGE
```

3. Attach a Lambda trigger with an event filter that passes only TTL deletes (`eventName = REMOVE` and `userIdentity.principalId = dynamodb.amazonaws.com`), and write `OldImage` to S3.
4. Reads filter out `expiresAt < now`, because deletes can lag by days.

The commands are illustrative. In an MREC global table, the `userIdentity` field is set only in the Region where the TTL delete happened, so each expired session is archived once.

## Exam tips & traps

- **"Run code when an item is added, changed or deleted"** → **Streams + Lambda trigger**. **"Before and after values"** → `NEW_AND_OLD_IMAGES`.
- **"Keep change records longer than 24 hours"**, **"more than two consumers"** or **"deliver changes to S3 through Firehose"** → **Kinesis Data Streams for DynamoDB**.
- **"Delete old items automatically at no extra cost"** → **TTL**. Trap: TTL needs **epoch seconds as a Number**, and deletion is not immediate.
- **"Multi-Region, active-active, low-latency writes everywhere"** → **global tables**. The classic wrong answer is a cross-Region read replica (that's RDS) or Aurora Global Database (single writer).
- **"Zero RPO across Regions, strongly consistent reads everywhere"** → **MRSC**. It needs exactly **3 Regions**, and the mode can't be changed later.
- Numbers: stream **24 h**. **2** readers per shard. Lambda polls **4/s**. KDS up to **1 year**. Global tables SLA **99.999%**. MREC lag about **1 s**.
