---
id: aws-069-eventbridge-step-functions
domain: aws
title: "Amazon EventBridge & AWS Step Functions"
order: 69
section: "Serverless & Application Services"
sources:
  - https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-what-is.html
  - https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-event-bus.html
  - https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-targets.html
  - https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-service-event-cloudtrail.html
  - https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-quota.html
  - https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-rule-retry-policy.html
  - https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-archive.html
  - https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-pipes.html
  - https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-cross-account.html
  - https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-scheduled-rule-pattern.html
  - https://docs.aws.amazon.com/scheduler/latest/UserGuide/what-is-scheduler.html
  - https://aws.amazon.com/about-aws/whats-new/2026/09/eventbridge-relaunches-custom-event-buses/
  - https://docs.aws.amazon.com/step-functions/latest/dg/welcome.html
  - https://docs.aws.amazon.com/step-functions/latest/dg/choosing-workflow-type.html
  - https://docs.aws.amazon.com/step-functions/latest/dg/connect-to-resource.html
  - https://docs.aws.amazon.com/step-functions/latest/dg/concepts-error-handling.html
  - https://docs.aws.amazon.com/step-functions/latest/dg/service-quotas.html
  - https://aws.amazon.com/step-functions/pricing/
  - https://docs.aws.amazon.com/step-functions/latest/dg/state-map-distributed.html
  - https://docs.aws.amazon.com/step-functions/latest/dg/state-map-inline.html
preQuestions:
  - "When any EC2 instance in your account stops, three teams each want their own function to react, and more teams may join later. Would you write one workflow that calls all three functions, or something else? Why?"
  - "An order process must charge a card, then wait up to three days for a manager's approval, then create a shipment. Can one Lambda function run this from start to finish? What would you use?"
---
# Amazon EventBridge & AWS Step Functions

## The problem: who is in charge of the flow?

Once an app is split into services ([[aws-067-event-driven-serverless|event-driven architecture]]), something must connect them. There are two opposite styles, and SAA-C03 questions often hinge on which one fits.

- **Choreography**: each service announces what happened, and whoever cares reacts. No one holds the whole picture. **EventBridge** is AWS's router for this.
- **Orchestration**: a coordinator holds the script and tells each service what to do next, remembers where the process is, and handles failures. **Step Functions** is AWS's coordinator.

```mermaid
flowchart LR
  subgraph CH["Choreography: EventBridge"]
    P["Order service"] -->|"OrderPlaced"| BUS["Event bus"]
    BUS -->|"rule"| B1["Billing"]
    BUS -->|"rule"| B2["Analytics"]
    BUS -->|"rule"| B3["Email"]
  end
  subgraph OR["Orchestration: Step Functions"]
    SM["State machine"] --> T1["Charge card"]
    T1 --> SM2["Wait for approval"]
    SM2 --> T2["Create shipment"]
  end
```

## EventBridge: routing events by content

**Amazon EventBridge** is a serverless event router. Older questions call it **CloudWatch Events**; that guide now redirects to EventBridge.

- An **event** is a JSON document with fields such as `source`, `detail-type` and `detail`.
- Events arrive on an **event bus**:
  - the **default bus** in every account automatically receives **AWS service events**, such as an EC2 state change;
  - **custom buses** receive your applications' events through `PutEvents`;
  - **partner buses** receive events from SaaS providers.
- A **rule** belongs to **one bus**. It matches events with an **event pattern** (any field, such as `"state": ["stopped"]`) and sends each match to **up to 5 targets**: Lambda, SQS, SNS, Step Functions, ECS tasks, Kinesis, another bus, an HTTP API destination and more. That limit isn't adjustable. For more consumers, add rules or fan out through [[aws-070-sns|SNS]].

![An EventBridge event bus compares each event against rules and sends matching events to the specified targets](https://docs.aws.amazon.com/eventbridge/latest/userguide/images/bus-overview_eventbridge_conceptual.svg)
*Figure: an event bus matches events against rules and routes them to targets. Source: [Amazon EventBridge guide: Event buses](https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-event-bus.html)*

Producers don't know the consumers. The first pre-question is a choreography problem: three rules (or one rule per team) on the default bus. New teams add their own rules and nothing else changes. A workflow that calls all three would have to be edited for every new team.

### Delivery, replay and scale

- If a target can't be reached, EventBridge retries with backoff for **24 hours and up to 185 attempts** by default. Events still undelivered go to an SQS **dead-letter queue** if you set one. Errors such as a deleted target or missing permission aren't retried.
- **Archive and replay**: keep matching events (indefinitely by default) and send them back to the bus later, for example after fixing a bug in a consumer.
- **Cross-account**: send events to a bus in another account. The receiving bus's **resource-based policy** must allow it. Since **2 March 2023**, new cross-account targets also need an **IAM role** on the sender side.
- **EventBridge Pipes** is the **point-to-point** option: one source (SQS, Kinesis, DynamoDB Streams…) → optional filter → optional **enrichment** → one target, with no glue code.
- **EventBridge Scheduler** runs **cron, rate and one-time** schedules with time zones, flexible windows and retries, against more than 270 services. AWS now calls **scheduled rules legacy** and recommends Scheduler.

**Exam era vs now.** The exam models every bus as rules and targets. **As of 24 Sep 2026**, AWS has launched a new enhanced **Custom event bus**, where consumers create their own subscribers and events are retained for replay. The rules-and-targets bus is now called **Custom event bus - classic**, and its APIs are unchanged. Answer exam questions with the classic model.

## Step Functions: a state machine that remembers

**AWS Step Functions** runs **workflows** (state machines) written in JSON **Amazon States Language**. Each **execution** moves through **states**:

- **Task**: call Lambda, an AWS API (DynamoDB, SNS, ECS, Glue…) or an HTTP endpoint;
- **Choice**: branch on input; **Parallel**: run branches at once and wait for all; **Map**: run the same steps for each item;
- **Wait**: pause for a time or until a timestamp; **Pass**, **Succeed**, **Fail**.

**Map** has two modes. **Inline** (the default) loops over a **JSON array** passed in from an earlier step, adds every iteration to the parent's history and runs at most **40** iterations at once. **Distributed** reads a huge dataset straight from **Amazon S3** (a large JSON or CSV file, or a bucket listing of objects) and runs each item as its own **child workflow execution** with a separate history, up to **10,000** in parallel by default. The stem keyword is **"process every object in a large S3 dataset in parallel"**, and Distributed Map needs a **Standard** parent workflow (Express can't use it), although the child executions themselves can be Standard or Express.

![Distributed Map state: a parent workflow fans S3 dataset items out to many parallel child workflow executions](https://docs.aws.amazon.com/step-functions/latest/dg/images/autobahn-concept.png)
*Figure: large-scale parallel processing with a Distributed Map state. Source: [AWS Step Functions guide: Map state in Distributed mode](https://docs.aws.amazon.com/step-functions/latest/dg/state-map-distributed.html)*

The service stores the execution's **state between steps**, so the functions can stay small and stateless. Error handling is declarative: **Retry** (with backoff) and **Catch** (route to a fallback state) on Task, Parallel and Map states. Without them, an error fails the whole execution.

Three **integration patterns** decide how long a Task waits:

- **Request Response** (default): call the API and move on when it answers;
- **Run a Job (`.sync`)**: start an ECS task, Glue job or Batch job and **wait until it finishes**;
- **Wait for Callback (`.waitForTaskToken`)**: hand a **task token** to someone (an email link, an external system) and **pause until they send it back** with `SendTaskSuccess` or `SendTaskFailure`.

That answers the second pre-question: no single [[aws-068-lambda|Lambda]] function can wait three days (its maximum timeout is minutes), but a **Standard** workflow can charge the card, pause on a task token for the approval, then ship.

### Standard vs Express

| | **Standard** | **Express** |
|---|---|---|
| Max duration | **1 year** | **5 minutes** |
| Semantics | **Exactly-once** | Async **at-least-once**, sync **at-most-once** |
| Pricing | Per **state transition** | Per execution, duration and memory |
| `.sync`, callbacks, Distributed Map | Yes | **No** |
| History | 90 days, visual in the console | CloudWatch Logs |
| Fits | Long, auditable, human steps | High-volume, short event processing |

Other limits: input and output of **256 KiB** per state (put big data in S3 and pass the key), and **25,000 events** of history per execution. The free tier is **4,000 state transitions** a month.

## Trade-offs: which one, and when both

- Choose **EventBridge** when many independent consumers react to the same fact, producers mustn't know them, and nobody needs an end-to-end result.
- Choose **Step Functions** when steps happen **in order**, depend on earlier results, need retries, compensation or waiting, and someone must see where each run stands.
- They combine naturally. An EventBridge rule can **start** a state machine, and a workflow can **publish** events when it finishes.
- Don't use Step Functions as a **buffer**: that is SQS's job. Don't use EventBridge to **sequence** steps: it delivers each event once and keeps no process state.

## Worked scenario: refunds with approval

An EventBridge rule on a custom bus matches refund requests:

```json
{ "source": ["shop.orders"], "detail-type": ["RefundRequested"],
  "detail": { "amount": [{ "numeric": [">", 500] }] } }
```

Its target is a **Standard** state machine. The approval step is excerpted here:

```json
"AskManager": {
  "Type": "Task",
  "Resource": "arn:aws:states:::lambda:invoke.waitForTaskToken",
  "Parameters": { "FunctionName": "send-approval-email",
                  "Payload": { "token.$": "$$.Task.Token", "order.$": "$.orderId" } },
  "TimeoutSeconds": 259200,
  "Catch": [{ "ErrorEquals": ["States.Timeout"], "Next": "AutoReject" }],
  "Next": "IssueRefund"
}
```

Illustrative run: the email function sends a link containing the token. When the manager clicks it, an API calls `SendTaskSuccess`, and the execution continues to `IssueRefund`. If nobody clicks within 3 days (259,200 s), the Catch routes to `AutoReject`. Smaller refunds never match the rule and follow another path.

## Exam tips & traps

- **"React when an EC2 instance stops, a CodePipeline stage fails, an AWS API is called"** → **EventBridge rule on the default bus**. **"SaaS events without polling"** → partner bus.
- **"Coordinate several Lambda functions with retries, branching, waiting or human approval"** → **Step Functions Standard**. **"Approval"** → `.waitForTaskToken`.
- **"Millions of short executions, cost-sensitive"** → **Express**. Classic wrong answer: Express for anything over **5 minutes** or needing callbacks.
- **"Run every night at 2 a.m., serverless"** → **EventBridge Scheduler**.
- **"Reprocess past events after a bug fix"** → **archive and replay**.
- **"Process each object or row of a huge S3 dataset in parallel with Step Functions"** → **Distributed Map** (parent must be Standard, up to 10,000 child executions). Inline Map is capped at 40 concurrent iterations.
- Trap: **5 targets per rule**, and a rule watches **one** bus.
- Trap: payloads over **256 KiB** between states fail. Pass S3 pointers.
- Numbers: Standard **1 year**, Express **5 minutes**, history **25,000 events**, retries **24 h / 185**.
