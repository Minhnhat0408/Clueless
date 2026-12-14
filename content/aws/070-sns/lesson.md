---
id: aws-070-sns
domain: aws
title: "Amazon SNS"
order: 70
section: "Serverless & Application Services"
sources:
  - https://docs.aws.amazon.com/sns/latest/dg/welcome.html
  - https://docs.aws.amazon.com/sns/latest/dg/sns-message-filtering.html
  - https://docs.aws.amazon.com/sns/latest/dg/fifo-message-delivery.html
  - https://docs.aws.amazon.com/sns/latest/dg/fifo-message-grouping.html
  - https://docs.aws.amazon.com/sns/latest/dg/sns-message-delivery-retries.html
  - https://docs.aws.amazon.com/sns/latest/dg/sns-dead-letter-queues.html
  - https://docs.aws.amazon.com/sns/latest/dg/sns-large-payload-raw-message-delivery.html
  - https://docs.aws.amazon.com/sns/latest/dg/message-archiving-and-replay-topic-owner.html
  - https://docs.aws.amazon.com/sns/latest/dg/large-message-payloads.html
  - https://docs.aws.amazon.com/sns/latest/dg/sns-sqs-as-subscriber.html
  - https://docs.aws.amazon.com/sns/latest/dg/sns-cross-region-delivery.html
  - https://docs.aws.amazon.com/general/latest/gr/sns.html
  - https://aws.amazon.com/about-aws/whats-new/2026/09/amazon-sns-1mib-support/
preQuestions:
  - "An SNS topic has an SQS queue and a Lambda function subscribed. The Lambda function is deleted by mistake, and messages keep being published for an hour. When you recreate the function, does it receive that hour of messages?"
  - "You need order events delivered in strict order per order ID to three Lambda-based services. Can you subscribe the three Lambda functions directly to an SNS FIFO topic?"
---
# Amazon SNS

## The problem: one event, many interested parties

An order is placed. Billing must charge it, the warehouse must pick it, analytics wants a copy, and an operator wants an email if it is large. If the order service calls each of them directly, it must know every consumer, wait on every consumer, and handle every consumer's outage. Adding a fifth consumer means changing and redeploying the producer.

**Amazon Simple Notification Service (SNS)** removes that coupling with **publish/subscribe** (pub/sub): the producer sends a message once to a named channel, and the service delivers a copy to everyone who registered interest.

## The mechanism

### Topics, publishers and subscriptions

- A **topic** is the logical channel. It has an ARN, a **topic access policy** (a resource policy saying who may publish or subscribe, including other accounts) and optional **server-side encryption** with a KMS key.
- A **publisher** calls `Publish` on the topic. It can be your code or an AWS service such as a CloudWatch alarm, an Auto Scaling group or an S3 event notification.
- A **subscription** binds one endpoint to the topic. Endpoints fall into two families:
  - **A2A** (application-to-application): SQS queues, Lambda functions, HTTP/S endpoints, Amazon Data Firehose.
  - **A2P** (application-to-person): email, SMS, mobile push.

SNS is **push-based**. On `Publish`, SNS immediately starts pushing a copy to every matching subscription. There is no "read later" API: a subscriber cannot come back tomorrow and ask for yesterday's messages. That is the key difference from SQS, where the message waits in the queue until a consumer polls for it.

```mermaid
flowchart LR
  P["Order service"] -->|"Publish once"| T["SNS topic: orders"]
  T -->|"filter: type = order"| Q1["SQS: billing"]
  T -->|"filter: amount > 1000"| E["Email: ops"]
  T --> L["Lambda: analytics"]
  T --> F["Firehose to S3 archive"]
  Q1 -.->|"poll at own pace"| W["Billing workers"]
  T -.->|"undeliverable"| D["Subscription DLQ: SQS"]
```

![One SNS topic replicates a published message to two SQS queues, each feeding its own consumer](https://docs.aws.amazon.com/sns/latest/dg/images/sns-fanout.png)
*Figure: SNS fanout from one topic to multiple SQS queues. Source: [Amazon SNS guide: What is Amazon SNS](https://docs.aws.amazon.com/sns/latest/dg/welcome.html)*

### Filter policies

By default every subscription gets every message. A **subscription filter policy** is a JSON document on the *subscription* (not on the topic) that matches on **message attributes** or, if you set the scope, on the **message body**. SNS evaluates each subscription's policy at publish time and simply doesn't deliver non-matching messages to it. One topic with filtered subscriptions replaces a pile of per-type topics. Quota: **200 filter policies per topic**.

### Retries and dead-letter queues

What happens when an endpoint is down depends on the kind of error:

- **Server-side errors** (endpoint unavailable, 5xx, throttling) are retried by a **delivery policy**. For AWS-managed endpoints (SQS, Lambda) SNS retries **100,015 times over 23 days**. For customer-managed endpoints such as email, SMS and mobile push it's 50 attempts over 6 hours. Only **HTTP/S** delivery policies can be customised, with total retry time capped at 3,600 seconds.
- **Client-side errors** (the endpoint was deleted, or its policy no longer lets SNS in) are **not retried at all**.

When retries are exhausted, or after a client-side error, SNS **discards the message**, unless the subscription has a **dead-letter queue (DLQ)**. An SNS DLQ is an **SQS queue attached to one subscription**, in the same account and Region as that subscription. A FIFO topic's subscriptions use FIFO DLQs.

This answers the first pre-question: the deleted Lambda function caused client-side errors, and with no DLQ that hour of messages is gone. The SQS subscriber didn't lose anything.

### Standard vs FIFO topics

| | Standard topic | FIFO topic |
|---|---|---|
| Ordering | Best-effort | Strict, **per message group ID** |
| Duplicates | At-least-once delivery, duplicates possible | **Deduplication** by deduplication ID or content |
| Subscribers | All endpoint types | **SQS queues only** (FIFO or standard) |
| Quotas | 100,000 topics, 12,500,000 subscriptions per topic | 1,000 topics, 100 subscriptions per topic |

A FIFO topic rejects Lambda, HTTP/S, email, SMS and mobile push subscriptions, because those endpoints can't guarantee order. To reach Lambda, subscribe an **SQS FIFO queue** and let the queue trigger the function. That answers the second pre-question. Each message group delivers up to **300 messages per second**, so throughput comes from using many group IDs. Only FIFO topics support **message archiving and replay**: the topic keeps a copy of messages for **1 to 365 days**, and subscribers can replay them.

### Message format and size

By default, SQS and HTTP subscribers receive a **JSON envelope** (Type, MessageId, TopicArn, Message, Signature, …) around your payload. **Raw message delivery**, a subscription setting for SQS, HTTP/S and Firehose, strips the envelope and delivers the body as published.

Message size:

- **On the exam:** the limit is **256 KB**. For anything bigger, store it in S3 and publish a pointer, using the Extended Client Library.
- **As of 2026:** the default is still **256 KiB**, but a topic's `MaximumMessageSize` attribute can be raised to **1 MiB** (announced September 2026). A topic above 256 KiB may only have SQS, Lambda and Firehose subscriptions, and at most 100 of them. Above 1 MiB, the Extended Client Library pattern still applies.

## Consequences and trade-offs

- **SNS alone is not a buffer.** If a consumer is slow, SNS keeps pushing and retrying. A consumer that needs to work at its own pace, survive long outages or batch its work should receive through an **SQS queue** subscribed to the topic. That is the **fan-out** pattern: SNS to many queues, each with its own retries and DLQ.
- **The queue must let SNS in.** The SQS queue policy must allow `sqs:SendMessage` from the topic ARN. If the queue is encrypted, it needs a **customer managed KMS key** whose key policy lets the SNS service principal use it. AWS documents this requirement for encrypted subscription DLQs.
- **Encryption at rest** is SSE with KMS on the topic. In transit, SNS uses HTTPS.
- **Email is rate-limited** at 10 messages per second per email subscription, a hard limit. SNS email suits operational alerts, not bulk customer mail.

## When to use it, and when not

**Use SNS** for:

- fan-out of one event to several independent consumers;
- alarms and notifications to people by email, SMS or push;
- cross-account or cross-Region delivery to queues and functions.

**Look elsewhere** when:

- the work must be done once by one of many workers, with backlog: use **SQS** ([[aws-072-sqs-mq|SQS & Amazon MQ]]);
- you need routing on any field of AWS service events, SaaS events or schedules: use **EventBridge** ([[aws-069-eventbridge-step-functions|EventBridge]]);
- many readers need to replay a high-volume ordered stream: use **Kinesis** ([[aws-073-kinesis|Kinesis]]).

## Worked scenario: filtered fan-out with a safety net

An e-commerce team publishes every order event to `orders`. Billing only wants `type = order`, and refunds go to a separate queue.

```bash
aws sns create-topic --name orders
aws sns subscribe --topic-arn arn:aws:sns:eu-west-1:111122223333:orders \
  --protocol sqs --notification-endpoint arn:aws:sqs:eu-west-1:111122223333:billing \
  --attributes '{
    "FilterPolicy": "{\"type\": [\"order\"]}",
    "RawMessageDelivery": "true",
    "RedrivePolicy": "{\"deadLetterTargetArn\": \"arn:aws:sqs:eu-west-1:111122223333:billing-sns-dlq\"}"
  }'
aws sns publish --topic-arn arn:aws:sns:eu-west-1:111122223333:orders \
  --message '{"orderId":"o-981","total":42}' \
  --message-attributes '{"type":{"DataType":"String","StringValue":"order"}}'
```

The `billing` queue policy allows `sqs:SendMessage` with condition `aws:SourceArn` = the topic ARN. A message published with `type = refund` never reaches `billing`. If someone later breaks the billing queue policy, SNS gets a client-side error, doesn't retry, and parks the message in `billing-sns-dlq` instead of dropping it. Output is illustrative.

## Exam tips & traps

- Stem keywords **"fan-out"**, **"notify multiple systems"**, **"push"** or **"email/SMS the operations team"** → SNS. **"Each consumer processes independently at its own pace"** → SNS **plus one SQS queue per consumer**.
- **"Each subscriber only gets certain message types"** → **filter policies** on subscriptions, not one topic per type and not filtering in consumer code.
- Classic wrong answer: **"SNS stores messages until the subscriber is ready."** It pushes and retries, then drops. Durability comes from SQS or a subscription DLQ.
- Classic wrong answer: **"Subscribe Lambda directly to an SNS FIFO topic."** FIFO topics deliver to **SQS queues only**.
- The **DLQ belongs to the subscription** and is an SQS queue. It is not set on the topic.
- Numbers: **256 KB** message on the exam (now up to **1 MiB** per topic), **100,015 retries over 23 days** for SQS and Lambda endpoints, FIFO archive for **1–365 days**, **300 messages per second** per FIFO message group.
