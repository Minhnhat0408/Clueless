---
id: aws-067-event-driven-serverless
domain: aws
title: "Event-Driven & Serverless Architecture"
order: 67
section: "Serverless & Application Services"
sources:
  - https://aws.amazon.com/event-driven-architecture/
  - https://aws.amazon.com/serverless/
  - https://docs.aws.amazon.com/whitepapers/latest/microservices-on-aws/microservices-on-aws.html
  - https://docs.aws.amazon.com/autoscaling/ec2/userguide/as-using-sqs-queue.html
  - https://docs.aws.amazon.com/lambda/latest/dg/invocation-async-error-handling.html
  - https://aws.amazon.com/lambda/pricing/
  - https://docs.aws.amazon.com/lambda/latest/dg/invocation-recursion.html
  - https://aws.amazon.com/about-aws/whats-new/2026/11/aws-lambda-30-minute-ondemand-event-functions/
preQuestions:
  - "A web tier calls a video-processing tier over HTTP through an internal load balancer. A burst of uploads arrives and processing falls far behind. What happens to the users' upload requests, and what single component would you put between the two tiers?"
  - "A colleague says \"serverless just means Lambda\". Name two other AWS services you would call serverless, and say what makes them serverless."
---
# Event-Driven & Serverless Architecture

## The problem: parts that fail and scale together

Picture a video site where one program handles uploads, transcodes videos and serves the catalogue. That is a **monolith**: one deployable unit. If transcoding crashes, uploads crash with it. If transcoding needs more CPU, you must scale the whole thing, so you pay for spare upload and catalogue capacity you don't need. And it runs, and bills, around the clock even when nobody uploads anything.

Most of AWS's application services exist to break that coupling. This lesson follows the classic monolith → serverless progression, because the exam's "decouple" questions assume it.

```mermaid
flowchart LR
  M["Monolith"] --> T["Tiered, synchronous"]
  T --> Q["Queue-decoupled"]
  Q --> MS["Microservices"]
  MS --> E["Event-driven"]
  E --> S["Serverless"]
```

## The mechanism, one step at a time

### 1. Tiered: separate, but still holding hands

Split the monolith into tiers (upload, processing, catalogue), each behind a load balancer and each in its own Auto Scaling group. Now each tier scales on its own.

But the tiers still talk **synchronously**: the upload tier sends a request and **waits** for the processing tier to answer. If processing is slow, upload requests pile up and time out. If processing is down, uploads fail. That answers the first pre-question: users see slow or failed uploads, because the web tier is blocked on the slowest tier behind it. The tiers are separate, but their *failures* are still coupled.

### 2. Queue-decoupled: hand over a ticket and leave

Put a **queue**, such as Amazon SQS ([[aws-072-sqs-mq|SQS]]), between the tiers:

1. The upload tier stores the video in S3, writes a small **job message** ("transcode `s3://raw/v123.mp4`") to the queue, and returns `202 Accepted` to the user at once.
2. Processing workers **poll** the queue, take a message, do the work and delete the message.
3. If the workers are slow or down, messages simply **wait in the queue**. The producer never notices.

The queue is a **buffer** that absorbs bursts, and the two sides now **scale and fail independently**. The worker Auto Scaling group can scale on queue depth, even down to **min 0** when the queue is empty ([[aws-066-asg-policies-hooks-health|backlog-per-instance scaling]]). The cost of this design: the user no longer gets the result in the same request, so you need a way to report it later (polling a status API, a notification, a WebSocket).

### 3. Microservices and events

Keep splitting, and each service does one job and owns its own data. A service that emits something is a **producer**, and a service that reacts is a **consumer**. Many services are both.

An **event** is a record that something happened: "object created", "order placed", "instance stopped". AWS describes **event-driven architecture** as three parts:

- **producers** publish events to a **router**;
- the **router filters and pushes** each event to interested **consumers**;
- **consumers** react, and are idle when no events arrive.

Producers know only the router, not the consumers. You can add a new consumer, such as fraud scoring for every order, **without changing the producer**.

Note the direction of delivery. With a queue, consumers **pull**. With a router or a pub/sub topic, the service **pushes**. Exam options often differ only in this detail.

### 4. Serverless: event-driven, with nobody managing servers

**Serverless** is the far end of this path. AWS's definition has four parts:

- **no servers to provision or patch**;
- **automatic scaling**, including down to zero;
- **pay for use**, not for idle capacity;
- **built-in high availability**, with no standby servers to run.

**Lambda** ([[aws-068-lambda|Lambda]]) is the core compute piece, but it isn't the whole story. **S3, DynamoDB, API Gateway, SQS, SNS, EventBridge, Step Functions and Fargate** are all serverless by that definition, which answers the second pre-question. A typical serverless web app uses all of them:

- the front end is static files in S3, served through CloudFront;
- users sign in with Cognito;
- API calls go through API Gateway to Lambda;
- data lives in DynamoDB;
- uploads trigger more functions through S3 events.

## Consequences and trade-offs

- **State must live outside the compute.** Functions and workers are disposable, so state goes in S3, DynamoDB or a cache, never in local memory or disk.
- **Delivery is usually at-least-once.** Queues, async Lambda and event routers can deliver the same event twice. Consumers must be **idempotent**: processing an event twice has the same effect as once, for example by keying writes on the event ID.
- **Eventual, not immediate.** The system settles after a delay. Questions that demand a synchronous answer within the request rule out a queue on that path.
- **Harder to see.** One user action becomes many hops. You need correlation IDs, tracing (X-Ray) and dead-letter queues to find failures.
- **Hard limits shape the design.** A single function run has a maximum duration. On the exam that is **15 minutes**. As of **19 Nov 2026**, on-demand functions allow **30 minutes**. Longer or multi-step work goes to Step Functions or containers.

## Choosing the glue

| Need | Service |
|---|---|
| Buffer work, consumers **pull** at their own pace | **SQS** |
| **Push** one message to **many** subscribers (fan-out) | **SNS** |
| Route events by **content**, from AWS services, SaaS and your apps | **EventBridge** |
| Ordered, **replayable stream**, several independent readers | **Kinesis Data Streams** |
| Multi-step **workflow** with retries, branches and waits | **Step Functions** |
| Existing app that speaks **JMS, AMQP or MQTT** | **Amazon MQ** |

How EventBridge's routing differs from Step Functions' orchestration is the subject of [[aws-069-eventbridge-step-functions|EventBridge and Step Functions]].

## When to use it, and when not

Go event-driven or serverless for spiky or unpredictable load, background processing, glue between AWS services, and teams that want minimal operations. Stay with a simpler, synchronous design when a request needs an immediate, consistent answer, when the workload is steady and heavy enough that always-on instances are cheaper, or when the team can't yet operate distributed tracing and retries.

## Worked scenario: thumbnails without a single server

A photo app receives about **200,000 uploads a month**, mostly in evening bursts.

1. The browser uploads straight to S3 with a presigned URL.
2. S3 emits `ObjectCreated` and invokes a Lambda function **asynchronously**.
3. The function (512 MB, about 1 s per image) writes three thumbnail sizes to a **different** bucket (writing to the source bucket would fire `ObjectCreated` again and loop) and records metadata in DynamoDB.
4. If it fails, Lambda retries it twice, then sends the event to an on-failure destination for inspection.

Illustrative cost check: 200,000 × 1 s × 0.5 GB = **100,000 GB-seconds** and 200,000 requests. Both fit inside Lambda's monthly free tier of **400,000 GB-seconds and 1 million requests**. An always-on EC2 worker would bill all **730 hours** of the month, including the idle daytime, at Region-dependent rates. The trade-off appears only at large, steady volume, where per-invocation pricing can overtake a well-used instance.

## Exam tips & traps

- **"Decouple", "a spike must not overwhelm the back end", "don't lose work if processing fails"** → put an **SQS queue** between the tiers, with workers scaling on queue depth.
- **"LEAST operational overhead", "no servers to manage", "pay only when used"** → serverless: Lambda + API Gateway + DynamoDB + S3.
- **"One event must reach several independent consumers"** → **SNS fan-out to SQS queues**, or EventBridge rules.
- Classic wrong answer: "add a load balancer between the tiers". It spreads load, but the tiers stay **synchronously coupled**.
- Trap: **serverless ≠ Lambda only**. S3, DynamoDB, SQS, SNS, API Gateway and Fargate count.
- Trap: consumers in event-driven designs must be **idempotent**, because delivery is at-least-once.
- Numbers: Lambda free tier is **1 million requests and 400,000 GB-seconds** a month. Function maximum is **15 min** in exam questions and **30 min** as of Nov 2026.
