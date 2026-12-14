---
id: aws-072-sqs-mq
domain: aws
title: "Amazon SQS & Amazon MQ"
order: 72
section: "Serverless & Application Services"
sources:
  - https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/welcome.html
  - https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-visibility-timeout.html
  - https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-short-and-long-polling.html
  - https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-dead-letter-queues.html
  - https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-configure-dead-letter-queue.html
  - https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/FIFO-queues-exactly-once-processing.html
  - https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/high-throughput-fifo.html
  - https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-delay-queues.html
  - https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/quotas-messages.html
  - https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/quotas-queues.html
  - https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/quotas-fifo.html
  - https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/FIFO-queues-understanding-logic.html
  - https://docs.aws.amazon.com/lambda/latest/dg/services-sqs-configure.html
  - https://docs.aws.amazon.com/autoscaling/ec2/userguide/as-using-sqs-queue.html
  - https://aws.amazon.com/sqs/pricing/
  - https://docs.aws.amazon.com/amazon-mq/latest/developer-guide/welcome.html
  - https://docs.aws.amazon.com/amazon-mq/latest/developer-guide/amazon-mq-broker-architecture.html
  - https://docs.aws.amazon.com/amazon-mq/latest/developer-guide/rabbitmq-broker-architecture.html
  - https://aws.amazon.com/amazon-mq/faqs/
  - https://docs.aws.amazon.com/config/latest/developerguide/mq-no-public-access.html
  - https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-message-timers.html
  - https://aws.amazon.com/about-aws/whats-new/2025/08/amazon-sqs-max-payload-size-1mib/
preQuestions:
  - "A worker receives an SQS message, takes 90 seconds to process it, then deletes it. The queue's visibility timeout is 30 seconds. How many times might the message be processed, and why?"
  - "A company is moving an on-premises Java application that talks to Apache ActiveMQ over JMS. Should they rewrite it to use SQS, or is there a service that lets the messaging code stay as it is?"
---
# Amazon SQS & Amazon MQ

## The problem: the producer is faster than the consumer

A web tier accepts video uploads at 500 per minute during a campaign, while the transcoding fleet handles 100 per minute. If the web tier calls the transcoders directly, requests time out and uploads are lost the moment the fleet is saturated or restarting. What's needed is a **buffer** that accepts work now, holds it safely, and lets workers take it when they are ready. That buffer is a **message queue**, and it **decouples** the two tiers: each can scale, fail and deploy independently.

## The mechanism of Amazon SQS

**Amazon Simple Queue Service (SQS)** is a fully managed queue. There are no brokers or servers to size, and a queue can hold an unlimited number of messages.

### The message lifecycle

1. A **producer** calls `SendMessage`. SQS stores the message redundantly and returns.
2. A **consumer** calls `ReceiveMessage`. SQS is **pull-based**: nothing is pushed, so consumers poll. A call returns up to **10 messages**.
3. Received messages are not removed. They become **in flight**: hidden from other consumers for the **visibility timeout** (default **30 seconds**, maximum **12 hours**).
4. When processing succeeds, the consumer calls `DeleteMessage`. **Only this deletes the message.**
5. If the visibility timeout expires first, because the consumer crashed or was too slow, the message **becomes visible again** and another consumer receives it. Its receive count goes up.
6. If a **redrive policy** is set and the receive count exceeds **`maxReceiveCount`**, SQS moves the message to a **dead-letter queue (DLQ)** for inspection. After the bug is fixed, a **DLQ redrive** moves the messages back to the source queue.

```mermaid
flowchart LR
  P["Producer"] -->|"SendMessage"| Q["SQS queue"]
  Q -->|"ReceiveMessage: becomes invisible"| C["Consumer"]
  C -->|"success: DeleteMessage"| X["Gone"]
  C -.->|"crash or too slow: timeout expires"| Q
  Q -->|"receive count above maxReceiveCount"| D["Dead-letter queue"]
  D -.->|"redrive after fix"| Q
```

![Timeline: a received message is hidden during the visibility timeout, so later ReceiveMessage calls do not return it](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/images/sqs-visibility-timeout-diagram.png)
*Figure: a message stays invisible to other consumers during the visibility timeout. Source: [Amazon SQS guide: Visibility timeout](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-visibility-timeout.html)*

This answers the first pre-question. With a 30-second visibility timeout and 90 seconds of processing, the message reappears at second 30 and again at second 60, so up to **three** workers can process it. Set the visibility timeout above the worst-case processing time, or have the worker extend it with `ChangeMessageVisibility`, and make processing **idempotent** anyway. For a Lambda event source, AWS recommends a visibility timeout of **at least six times the function timeout**.

### Retention, polling and delays

- **Retention:** a message not deleted is kept for **4 days** by default, configurable from **60 seconds to 14 days**, then dropped.
- **Short polling** (the default) asks a sample of SQS servers and answers immediately, so it often returns empty or misses messages. **Long polling** (`WaitTimeSeconds` of 1–**20** seconds) queries all servers and waits for a message. That means fewer empty responses and fewer billable requests.
- **Delay queue:** a queue-level `DelaySeconds` of up to **15 minutes** keeps new messages invisible for that long. A **message timer** sets the delay per message; FIFO queues don't support per-message timers. For longer schedules, AWS points to EventBridge Scheduler.
- **Message size:** on the exam it is **256 KB**. Since August 2025 it is **1 MiB**. For larger payloads, store them in S3 and send a pointer, using the Extended Client Library.

### Standard vs FIFO queues

| | Standard | FIFO |
|---|---|---|
| Throughput | Nearly unlimited API calls per second | **300** API calls per second per action, **3,000 messages per second with batches of 10**. High-throughput mode goes much higher. |
| Delivery | **At-least-once**: occasional duplicates | **Exactly-once processing**: duplicates are rejected within a **5-minute** deduplication window |
| Order | Best-effort | Strict **within a message group ID** |
| Name | Any | Must end in `.fifo` |

A FIFO queue's **message group ID** is the unit of ordering. Once messages from group `account-42` are in flight, later receive calls get no more messages from that group until those are deleted or become visible again, but other groups proceed in parallel. In high-throughput mode, SQS hashes the group ID to choose a storage partition, so many distinct group IDs mean more throughput. The **deduplication ID** is either sent by the producer or derived from a SHA-256 hash of the body (**content-based deduplication**).

### DLQ rules worth knowing

- The DLQ must be in the **same account and Region**, and of the **same type**: a FIFO queue needs a FIFO DLQ.
- For **standard** queues, expiry uses the message's **original enqueue timestamp**, so give the DLQ a longer retention than the source.
- Moving FIFO messages aside **breaks strict order**. Don't use a DLQ where a skipped step would corrupt later ones.

## Amazon MQ: when the protocol is the requirement

SQS and SNS speak AWS APIs. Many existing systems instead talk to a broker such as **Apache ActiveMQ** or **RabbitMQ** over open standards: **JMS, NMS, AMQP 0.9.1 and 1.0, STOMP, MQTT and WebSocket**. Rewriting that messaging code for SQS can take months.

**Amazon MQ** runs those brokers for you. AWS handles provisioning, patching and version upgrades. Applications change a connection string, not their code. That answers the second pre-question.

How Amazon MQ differs from SQS:

- **It's broker-based, not serverless.** You choose an instance size and a deployment mode, and capacity is what that broker can handle.
- **High availability is a deployment choice:**
  - ActiveMQ **active/standby**: two brokers in two AZs on shared EFS storage, with clients using failover transport;
  - RabbitMQ **cluster**: three nodes across AZs behind an NLB;
  - a **single-instance broker** lives in one AZ, so it is for dev and test.
- **It's network-attached.** A broker is either **private**, reachable only inside your VPC (on premises over VPN or Direct Connect), or created as **publicly accessible**. Private is the usual choice for migrated apps.
- **It offers queues and topics in one broker.** A queue is point-to-point and a topic is pub/sub, which in AWS-native terms would be SQS plus SNS.

![Amazon MQ for ActiveMQ active and standby brokers in two Availability Zones sharing one EFS file system with a client](https://docs.aws.amazon.com/amazon-mq/latest/developer-guide/images/amazon-mq-activemq-broker-architecture-active-standby.png)
*Figure: ActiveMQ active/standby deployment across two Availability Zones. Source: [Amazon MQ guide: Broker architecture](https://docs.aws.amazon.com/amazon-mq/latest/developer-guide/amazon-mq-broker-architecture.html)*

## Consequences and trade-offs

- SQS gives each message to **one consumer**. If several systems each need every message, put SNS in front and give each system its own queue (see [[aws-070-sns|SNS]]). If they need to replay a shared stream, use [[aws-073-kinesis|Kinesis]].
- Scaling consumers on **queue depth** works well: an Auto Scaling group can track **backlog per instance**, computed from the queue's `ApproximateNumberOfMessages` attribute and published as a custom metric. Lambda's event source mapping scales pollers for you ([[aws-068-lambda|Lambda]]).
- Billing is **per request**, and each 64 KB chunk of a payload counts as one request. Batching and long polling cut cost.
- Encryption at rest: **SSE-SQS** or **SSE-KMS**. Access is governed by IAM plus the **queue policy**, which is required for cross-account access or for letting SNS or S3 send to the queue.

## When to use which

- **SQS standard:** high-volume job queues and buffering, where consumers are idempotent.
- **SQS FIFO:** order-sensitive commands per entity, such as payments or inventory moves, within FIFO throughput.
- **Amazon MQ:** lift-and-shift of apps bound to JMS, AMQP, MQTT or STOMP brokers, when rewriting isn't acceptable.
- **Not SQS:** fan-out to many consumers (SNS) or a replayable stream (Kinesis). For Kafka, use Amazon MSK, not Amazon MQ.

## Worked scenario: a queue that survives slow workers

Thumbnails take up to 4 minutes each, and a corrupt image makes the worker crash.

```bash
aws sqs create-queue --queue-name thumbs-dlq \
  --attributes MessageRetentionPeriod=1209600
aws sqs create-queue --queue-name thumbs --attributes '{
  "VisibilityTimeout": "600",
  "ReceiveMessageWaitTimeSeconds": "20",
  "MessageRetentionPeriod": "345600",
  "RedrivePolicy": "{\"deadLetterTargetArn\":\"arn:aws:sqs:eu-west-1:111122223333:thumbs-dlq\",\"maxReceiveCount\":\"5\"}"
}'
```

- The **10-minute visibility timeout** exceeds the 4-minute worst case, so healthy work isn't redelivered.
- **Long polling** for 20 seconds stops idle workers from burning empty receives.
- A corrupt image fails 5 times, then sits in `thumbs-dlq` for up to **14 days** without blocking the rest.
- An ASG scales workers on backlog per instance.

The configuration is illustrative.

## Exam tips & traps

- Stem keywords: **"decouple"**, **"buffer"**, **"absorb spikes"**, **"don't lose requests"** → SQS. **"Order and no duplicates"** → SQS FIFO with a message group ID per entity.
- **"Messages processed more than once"** → visibility timeout shorter than processing time. Raise it, and make consumers idempotent.
- **"Reduce empty responses or cost of polling"** → **long polling**, up to 20 s.
- **"Existing app uses JMS, AMQP or MQTT, minimal code changes"** → **Amazon MQ**. Rewriting for SQS is the classic wrong answer. Kafka goes to **MSK**.
- Classic wrong answer: "SQS deletes the message when it is received." Only `DeleteMessage` does that.
- Numbers: retention **4 days** default and **14 days** max, visibility **30 s** default and **12 h** max, delay **15 min**, long poll **20 s**, **10** messages per batch, FIFO **300 / 3,000**, dedup **5 min**, message **256 KB** on the exam and **1 MiB** now.
