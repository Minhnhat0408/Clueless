---
id: aws-073-kinesis
domain: aws
title: "Amazon Kinesis"
order: 73
section: "Serverless & Application Services"
sources:
  - https://docs.aws.amazon.com/streams/latest/dev/key-concepts.html
  - https://docs.aws.amazon.com/streams/latest/dev/service-sizes-and-limits.html
  - https://docs.aws.amazon.com/streams/latest/dev/how-do-i-size-a-stream.html
  - https://docs.aws.amazon.com/streams/latest/dev/enhanced-consumers.html
  - https://docs.aws.amazon.com/streams/latest/dev/kinesis-extended-retention.html
  - https://docs.aws.amazon.com/streams/latest/dev/large-records.html
  - https://docs.aws.amazon.com/firehose/latest/dev/what-is-this-service.html
  - https://docs.aws.amazon.com/firehose/latest/dev/create-name.html
  - https://docs.aws.amazon.com/firehose/latest/dev/basic-write.html
  - https://docs.aws.amazon.com/firehose/latest/APIReference/API_BufferingHints.html
  - https://docs.aws.amazon.com/firehose/latest/dev/record-format-conversion.html
  - https://docs.aws.amazon.com/managed-flink/latest/java/what-is.html
  - https://docs.aws.amazon.com/kinesisanalytics/latest/dev/what-is.html
  - https://docs.aws.amazon.com/kinesisvideostreams/latest/dg/what-is-kinesis-video.html
  - https://docs.aws.amazon.com/rekognition/latest/dg/streaming-video.html
  - https://docs.aws.amazon.com/lambda/latest/dg/with-kinesis.html
  - https://aws.amazon.com/about-aws/whats-new/2025/10/amazon-kinesis-data-streams-10x-larger-record-sizes/
preQuestions:
  - "Three teams (fraud detection, a live dashboard and an S3 archiver) all need every clickstream event, and the fraud team wants to re-run yesterday's events after fixing a bug. Would an SQS queue work? What would you use instead?"
  - "A stream in provisioned mode has 4 shards. Roughly how many MB per second can producers write to it before being throttled, and what happens if one partition key gets 80% of the traffic?"
---
# Amazon Kinesis

## The problem: a firehose of events that many readers need

A website emits tens of thousands of clickstream events per second. A fraud model needs them within a second. A dashboard aggregates them per minute. An archiver lands them in S3. When the fraud team fixes a bug, it wants to **re-read** yesterday's events.

A queue doesn't fit. In SQS each message goes to **one** consumer and is **deleted** once processed, so three teams would need three copies, and nothing could be re-read. What's needed is an **append-only log**: producers write in order, many readers keep their own position, and data stays readable for a fixed time no matter who has read it. That is **Amazon Kinesis Data Streams**.

The Kinesis family has four members, two of them renamed:

- **Kinesis Data Streams (KDS):** the durable, replayable stream.
- **Amazon Data Firehose**, formerly **Kinesis Data Firehose:** managed delivery of streaming data into storage.
- **Amazon Managed Service for Apache Flink**, formerly **Kinesis Data Analytics:** real-time analytics on streams.
- **Kinesis Video Streams:** video and other time-encoded media.

## The mechanism of Kinesis Data Streams

### Shards and partition keys

A **stream** is a set of **shards**. A shard is an ordered sequence of records and a fixed unit of capacity:

- **writes**: up to **1 MB per second** or **1,000 records per second**;
- **reads**: up to **2 MB per second**, across up to **5 read transactions per second**, shared by the standard consumers.

A stream's capacity is the sum of its shards. Four shards give 4 MB per second of writes, which answers the first half of the second pre-question.

Each record is a **partition key**, a data blob and a **sequence number** that Kinesis assigns. Kinesis hashes the partition key with **MD5** into a 128-bit number, and every shard owns a range of that hash space. So **the same key always lands on the same shard**, and records are **ordered within a shard**.

The consequence: a key that carries 80% of the traffic sends 80% of the writes to **one shard**. That shard hits its 1 MB per second limit and producers get `ProvisionedThroughputExceededException`, while the other shards sit idle. This is a **hot shard**. Use a **high-cardinality key** such as a user or device ID, not a constant or a country code.

```mermaid
flowchart LR
  P["Producers: apps, IoT, agents"] -->|"PutRecord with partition key"| H{"MD5 of key"}
  H --> S1["Shard 1"]
  H --> S2["Shard 2"]
  H --> S3["Shard 3"]
  S1 & S2 & S3 --> C1["Lambda: fraud check"]
  S1 & S2 & S3 --> C2["KCL app: dashboard"]
  S1 & S2 & S3 -->|"enhanced fan-out"| C3["Flink: aggregates"]
  S1 & S2 & S3 --> F["Firehose to S3"]
```

![Kinesis data stream with shards: producers write on the left and consumers read and deliver to S3, DynamoDB, Redshift, EMR and Firehose](https://docs.aws.amazon.com/streams/latest/dev/images/architecture.png)
*Figure: Kinesis Data Streams producers, shards and consumers (the figure still uses the old name Amazon Kinesis Firehose). Source: [Kinesis Data Streams guide: Key concepts](https://docs.aws.amazon.com/streams/latest/dev/key-concepts.html)*

### Retention and replay

Records **stay in the stream after being read**. They expire only when the **retention period** ends: **24 hours** by default, extendable to **8,760 hours (365 days)** at extra cost. Each consumer tracks its own position, a checkpoint by sequence number, so one consumer can rewind and **replay** without affecting the others. That answers the first pre-question: KDS, not SQS.

### Consumers: shared vs enhanced fan-out

- **Shared-throughput consumers** pull with `GetRecords` and split the shard's **2 MB per second**. Average propagation delay is about **200 ms** with one consumer and about **1,000 ms** with five.
- **Enhanced fan-out (EFO)** consumers register with the stream and get **their own 2 MB per second per shard**, **pushed** over HTTP/2 (`SubscribeToShard`), at about **70 ms** however many consumers there are. EFO costs extra.

Common consumers are Lambda event source mappings, **Kinesis Client Library (KCL)** apps, Firehose and Managed Flink.

### Capacity modes

- **Provisioned:** you choose the shard count and pay per shard-hour. To scale, **split** hot shards or **merge** cold ones.
- **On-demand:** Kinesis manages the shards. A stream absorbs up to **double its peak write throughput of the previous 30 days**. A sudden jump beyond that can throttle for about 15 minutes while it scales.

**Record size.** On the exam it is **1 MB**. Since October 2025, each stream still defaults to **1 MiB**, but you can raise its maximum record size to **10 MiB** for occasional large records. Shard throughput limits don't change.

## Amazon Data Firehose: delivery, not storage

Firehose answers a different question: "get this stream into S3, Redshift or OpenSearch without writing consumers." There are no shards to manage, and you pay per data volume.

- **Sources:** direct PUT from producers, a Kinesis data stream, MSK, CloudWatch Logs and other AWS services.
- **Processing:**
  - optional Lambda transformation;
  - JSON to **Parquet or ORC** conversion, using a schema in the Glue Data Catalog.
- **Buffering:** Firehose writes when the buffer reaches a **size** (1–128 MiB, default **5 MiB**) or an **interval** (0–900 s, default **300 s**), whichever comes first. That makes it **near real time**, not real time.
- **Destinations:** S3, **Redshift** (staged in S3, then loaded with `COPY`), OpenSearch, Splunk, Apache Iceberg tables, and HTTP endpoints including partners such as Datadog.
- **No retention and no replay:** once delivered, the data lives in the destination, not in Firehose.

## Flink and Video Streams

- **Managed Service for Apache Flink** runs Flink apps in Java, Scala, Python or SQL over KDS or MSK, for windowed aggregations, anomaly detection and real-time metrics.
  - **On the exam**, "Kinesis Data Analytics" with SQL is the answer for "SQL on a stream".
  - **As of 2026**, **Kinesis Data Analytics for SQL applications** is discontinued. New applications have been blocked since **October 15, 2025**, and existing ones are deleted from **January 27, 2026**. Use Managed Flink, including Flink SQL.
- **Kinesis Video Streams** ingests, stores durably and time-indexes **video and other time-encoded media** (audio, thermal, depth, radar) from devices such as cameras. It feeds playback and ML analysis, for example Amazon Rekognition Video.

## When to use which

| Need | Service |
|---|---|
| Several apps read the same events in real time, ordering per key, replay | **KDS** |
| Land streaming data in S3, Redshift or OpenSearch, minimal code, near real time | **Firehose** |
| Live aggregations or anomaly detection on a stream | **Managed Flink** |
| Camera or media streams for analysis | **Video Streams** |
| One worker per job, buffering, no replay | **SQS** ([[aws-072-sqs-mq|SQS]]) |

**Don't** use KDS as a job queue. Consumers can't delete individual records, and a Lambda consumer that keeps failing on one batch **blocks its shard** until the batch succeeds or expires ([[aws-068-lambda|Lambda]]). DynamoDB can also stream item changes into KDS ([[aws-100-dynamodb-streams-global-tables|DynamoDB Streams]]).

## Worked scenario: sizing a clickstream

Peak load is 6,000 events per second at about 500 bytes each, which is about 3 MB per second.

- **Writes:**
  - by bytes, 3 MB/s ÷ 1 MB/s per shard = 3 shards;
  - by records, 6,000/s ÷ 1,000/s per shard = 6 shards.
  - Records are the binding limit, so **6 shards**, plus headroom: **8**.
- **Reads:**
  - 8 shards give 16 MB/s of shared read capacity. The three consumers plus the Firehose stream below are four shared-throughput readers, so total read demand is about 12 MB/s (4 × 3 MB/s), which fits in bytes;
  - but they also split **5 GetRecords calls per second per shard**, so each reader's latency grows;
  - the fraud consumer needs low latency, so register it for **enhanced fan-out**, which gives it its own 2 MB/s per shard.
- **Retention:** raise it to **7 days** so the fraud team can replay a week.
- **Archive:** add a Firehose stream reading from KDS, converting to Parquet and buffering 128 MiB or 300 s into S3, then query the result with [[aws-102-athena-redshift|Athena]].

```bash
aws kinesis create-stream --stream-name clicks --shard-count 8
aws kinesis increase-stream-retention-period --stream-name clicks --retention-period-hours 168
```

The figures are illustrative. If the peak is unpredictable, on-demand mode avoids sizing by hand.

## Exam tips & traps

- Stem keywords: **"real time"**, **"multiple consumers of the same data"**, **"replay / reprocess"**, **"clickstream, IoT telemetry, logs"** → **KDS**.
- **"Load into S3/Redshift/OpenSearch with least effort"**, **"convert to Parquet"** → **Firehose**. Trap: Firehose is **near real time** (buffered) and **stores nothing**.
- **"Hot shard"** or **`ProvisionedThroughputExceeded`** on one shard → a better partition key, then split shards. More consumers slowing each other → **enhanced fan-out**.
- Classic wrong answer: SQS for "many consumers each read every record", or for "replay last week".
- Old names in questions: **Kinesis Data Firehose** is Firehose, and **Kinesis Data Analytics** is Managed Flink.
- Numbers: shard **1 MB/s or 1,000 records/s in, 2 MB/s out**. Retention **24 h** default, **365 days** max. Firehose **5 MiB / 300 s** default buffer. EFO about **70 ms**.
