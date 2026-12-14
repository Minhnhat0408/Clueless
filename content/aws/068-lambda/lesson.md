---
id: aws-068-lambda
domain: aws
title: "AWS Lambda"
order: 68
section: "Serverless & Application Services"
sources:
  - https://docs.aws.amazon.com/lambda/latest/dg/gettingstarted-limits.html
  - https://docs.aws.amazon.com/lambda/latest/dg/welcome.html
  - https://docs.aws.amazon.com/lambda/latest/dg/configuration-timeout.html
  - https://docs.aws.amazon.com/lambda/latest/dg/configuration-memory.html
  - https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtime-environment.html
  - https://docs.aws.amazon.com/lambda/latest/dg/lambda-concurrency.html
  - https://docs.aws.amazon.com/lambda/latest/dg/configuration-concurrency.html
  - https://docs.aws.amazon.com/lambda/latest/dg/scaling-behavior.html
  - https://docs.aws.amazon.com/lambda/latest/dg/snapstart.html
  - https://docs.aws.amazon.com/lambda/latest/dg/invocation-retries.html
  - https://docs.aws.amazon.com/lambda/latest/dg/invocation-async-error-handling.html
  - https://docs.aws.amazon.com/lambda/latest/dg/invocation-async-retain-records.html
  - https://docs.aws.amazon.com/lambda/latest/dg/invocation-eventsourcemapping.html
  - https://docs.aws.amazon.com/lambda/latest/dg/services-sqs-configure.html
  - https://docs.aws.amazon.com/lambda/latest/dg/configuration-vpc.html
  - https://aws.amazon.com/lambda/pricing/
  - https://aws.amazon.com/about-aws/whats-new/2026/11/aws-lambda-30-minute-ondemand-event-functions/
  - https://aws.amazon.com/about-aws/whats-new/2025/10/aws-lambda-payload-size-256-kb-1-mb-invocations/
  - https://docs.aws.amazon.com/lambda/latest/dg/configuration-layers.html
  - https://docs.aws.amazon.com/lambda/latest/dg/configuration-versions.html
  - https://docs.aws.amazon.com/lambda/latest/dg/configuration-aliases.html
  - https://docs.aws.amazon.com/lambda/latest/dg/configuring-alias-routing.html
  - https://docs.aws.amazon.com/lambda/latest/dg/urls-configuration.html
  - https://docs.aws.amazon.com/lambda/latest/dg/furls-http-invoke-decision.html
  - https://docs.aws.amazon.com/lambda/latest/dg/configuration-filesystem.html
  - https://docs.aws.amazon.com/lambda/latest/dg/configuration-filesystem-efs.html
  - https://docs.aws.amazon.com/lambda/latest/dg/configuration-filesystem-s3files.html
preQuestions:
  - "A Lambda function attached to a VPC must call a public third-party API. You attach it to a public subnet whose route table points 0.0.0.0/0 at an internet gateway. Does the call work?"
  - "A Lambda-backed API receives 200 requests per second, and each request takes 0.5 seconds. Roughly how many execution environments are busy at any moment, and what does a caller see once the account's concurrency is used up?"
---
# AWS Lambda

## The problem: code that runs only when something happens

Much backend code is reactive: resize an image when it is uploaded, handle an API call, process a queue message. Running an EC2 instance for it means paying for idle hours, patching an OS and sizing for peaks. **AWS Lambda** runs a **function** (your code plus settings) only when an **event** invokes it, scales it for you, and bills **per request plus per GB-second** of run time. The free tier covers **1 million requests and 400,000 GB-seconds** a month. AWS's 2026 docs call these standard functions **Event Functions** (to tell them apart from newer function types); the exam just says Lambda functions.

## The mechanism

### Execution environments

Lambda runs each function in an **execution environment**: an isolated micro-VM holding your runtime (Python, Node.js, Java…) and code. Its life has three phases:

1. **Init**: download the code, start the runtime and run everything **outside the handler**, such as SDK clients and DB connections. Init is limited to **10 seconds**.
2. **Invoke**: run the handler for one event. The environment is then **frozen** and can be reused for the next event.
3. **Shutdown**: Lambda eventually reclaims idle environments.

An environment handles **one request at a time**. A request that finds no free warm environment must wait for a new one, which is a **cold start**. Code outside the handler runs once per environment, so put expensive setup there and warm requests reuse it.

### Resources and limits

- **Memory**: **128 MB to 10,240 MB**. CPU is allocated **in proportion to memory**, and **1,769 MB** equals one vCPU. You never set CPU directly: a slow, CPU-bound function needs more memory.
- **Timeout**: default **3 s**. **On the exam**, the maximum is **900 s (15 minutes)**. **As of 19 Nov 2026**, on-demand functions allow **1,800 s (30 minutes)**.
- **`/tmp`**: 512 MB to 10,240 MB.
- **Package**: a .zip is **50 MB** zipped through the API (larger through S3) and **250 MB** unzipped including layers. Container images can be **10 GB**.
- **Other**: **5 layers**, **4 KB** of environment variables, and a **6 MB** synchronous payload. The asynchronous payload limit is **256 KB on the exam** and **1 MB since Oct 2025**.

### Layers, versions and aliases

- **Layer**: a .zip of libraries, a custom runtime or config files that Lambda extracts into `/opt` in every environment that uses it. A function can attach up to **5** (.zip functions only, not container images). The decision rule: **many functions need the same dependencies** means **put them in a layer**, so you update them in one place and keep each function's package small. A layer version is an immutable snapshot, and a function pins an exact layer version.
- **Version**: publishing copies the mutable `$LATEST` into a numbered, **immutable** version (code, runtime, memory and layers are locked), each with its own ARN.
- **Alias**: a named pointer, such as `live`, to a version. You repoint it on each deployment, so event sources and permissions that use the alias ARN never change. An alias can point at **two published versions with weights** (for example 90/10), which gives a **canary** release and an instant rollback. Provisioned concurrency can't be set on `$LATEST`, which is why the worked scenario below attaches it to the `live` alias.

![Two functions that bundle their own dependencies compared with two functions that share one layer](https://docs.aws.amazon.com/lambda/latest/dg/images/lambda-layers-diagram.png)
*Figure: functions with and without a shared layer. Source: [AWS Lambda guide: Managing dependencies with layers](https://docs.aws.amazon.com/lambda/latest/dg/configuration-layers.html)*

### HTTP endpoints and shared storage

- **Function URL**: a built-in HTTPS endpoint (`https://<url-id>.lambda-url.<region>.on.aws`) with no API Gateway in front. Its auth type is **`AWS_IAM`** (callers sign requests with SigV4) or **`NONE`** (public, though the resource policy must still allow it). It attaches to an alias or `$LATEST`, supports CORS and is reachable over the **public internet only**. It suits prototypes and simple webhooks. Choose [[aws-071-api-gateway|API Gateway]] when you need caching, throttling plans, request validation, custom authorizers or Cognito.
- **EFS mount**: `/tmp` is private to one environment and disappears with it. To share **persistent files across functions and invocations**, mount an **Amazon EFS** access point at a local path such as `/mnt/data`. The function must be **VPC-attached**, and NFS port **2049** must be open between the function and the mount targets. As of 2026 the docs also list **Amazon S3 Files** as a second mount option (a function uses one type, not both). On the exam, "shared file system for Lambda" means EFS.

### Three ways to invoke

```mermaid
flowchart LR
  C["API Gateway, ALB, SDK"] -->|"sync: caller waits"| F1["Function"]
  E["S3, SNS, EventBridge"] -->|"async: 202 at once"| Q["Lambda internal queue"]
  Q --> F2["Function"]
  F2 -.->|"after retries"| D["Destination or DLQ"]
  S["SQS, Kinesis, DynamoDB Streams"] -->|"pollers read batches"| F3["Function"]
```

| | **Synchronous** | **Asynchronous** | **Event source mapping** |
|---|---|---|---|
| Who waits | The caller, for the result | Nobody: Lambda queues the event | Lambda's **pollers** read the source |
| Typical callers | API Gateway, ALB, SDK | S3, SNS, EventBridge | SQS, Kinesis, DynamoDB Streams, MSK, MQ |
| Retries on function error | **None by Lambda**: the caller decides | **2 more attempts** | Queue: visibility timeout and redrive. Stream: whole batch, **blocking the shard** |

**Asynchronous details:** Lambda waits 1 minute before the first retry and 2 minutes before the second. For **throttles and 5xx errors** it keeps the event queued and retries for up to **6 hours**. When all attempts fail, the event goes to:

- an **on-failure destination** (standard SQS, standard SNS, S3, another Lambda function or EventBridge). It receives the event **plus response details**;
- or a **DLQ**, a standard SQS queue or SNS topic, which receives only the event.

**FIFO queues and topics aren't supported** as destinations. Because the internal queue can deliver an event more than once, async handlers must be **idempotent**.

**SQS with an event source mapping:** messages in a batch are hidden for the queue's visibility timeout. AWS recommends a visibility timeout of at least **six times the function timeout**, so a throttled batch can be retried before it reappears.

### Concurrency

**Concurrency** is the number of requests in flight at once. It is roughly **requests per second × average duration**. The account default is **1,000 per Region** (raisable), and each function can add **1,000 environments every 10 seconds**. Beyond the limit, Lambda **throttles**: synchronous callers get **HTTP 429**, and async events wait in the queue for retry.

| Control | What it does | Cost |
|---|---|---|
| **Reserved concurrency** | **Guarantees and caps** a function at N. Lambda always keeps **100** unreserved for the other functions. **0 stops the function.** | No charge |
| **Provisioned concurrency** | Keeps N environments **already initialised**, so those requests have no cold start | **Extra charge** |
| **SnapStart** | Resumes from a snapshot of an initialised environment. Java 11+, Python 3.12+, .NET 8+. **Can't be combined with provisioned concurrency.** | Low or none |

![Timeline comparing reserved concurrency, which initialises on demand, with provisioned concurrency, which initialises in advance](https://docs.aws.amazon.com/lambda/latest/dg/images/concurrency-7-reserved-vs-provisioned.png)
*Figure: reserved concurrency still pays Init on demand, provisioned concurrency has Init done in advance. Source: [AWS Lambda guide: Understanding Lambda concurrency](https://docs.aws.amazon.com/lambda/latest/dg/lambda-concurrency.html)*

### Permissions and networking

- **Execution role**: an IAM role the function **assumes**. It controls **what the function can do**, such as writing logs or reading DynamoDB.
- **Resource-based policy**: controls **who can invoke** the function, such as S3, SNS or another account. Maximum **20 KB**.
- **Default networking**: the function reaches the internet and public AWS endpoints, but **not** private VPC resources.
- **VPC-attached**: Lambda creates **Hyperplane ENIs** in the subnets you choose. They are shared by functions with the same subnet and security group combination. The role needs ENI permissions, for example `AWSLambdaVPCAccessExecutionRole`. Attaching to a **public subnet gives no public IP and no internet access**. For internet access, use **private subnets** with a route to a **NAT gateway**. That answers the first pre-question: no.

## Consequences and trade-offs

- Lambda is cheap when idle and scales fast, but a bursty function can **flood a database** with connections ([[aws-058-rds-proxy|RDS Proxy]]) or use up **account concurrency** and throttle its neighbours.
- Every invocation is stateless, so state belongs in S3, DynamoDB or a cache.
- Long, multi-step or waiting work fits Step Functions better ([[aws-069-eventbridge-step-functions|Step Functions]]), and so does anything above the timeout.

## When to use it, and when not

Use Lambda for event handlers, API back ends with spiky traffic, glue between AWS services and scheduled tasks. Avoid it for jobs longer than the timeout, steady and heavy compute where an always-busy instance or container is cheaper, or software that needs a persistent process or a GPU.

## Worked scenario: protecting checkout from reporting

Checkout and reporting functions share an account with a concurrency limit of 1,000.

- Checkout: 200 requests per second × 0.5 s means about **100** concurrent environments at peak, which answers the second pre-question. When the account is out of concurrency, synchronous callers get **429**.
- Reporting: an S3 batch drop can spike to 900 concurrent.

```bash
# Guarantee checkout 150 environments, and cap it there
aws lambda put-function-concurrency --function-name checkout \
  --reserved-concurrent-executions 150

# Pre-warm 100 of them on the live alias to remove cold starts
aws lambda put-provisioned-concurrency-config --function-name checkout \
  --qualifier live --provisioned-concurrent-executions 100

# Stop reporting from eating everything else
aws lambda put-function-concurrency --function-name reporting \
  --reserved-concurrent-executions 300
```

Illustrative result: reporting is capped at 300 and its excess async events wait and retry. Checkout always has 150, and 100 of them start warm. You pay extra only for the provisioned 100.

## Exam tips & traps

- **"Run code on S3 uploads, queue messages or a schedule, no servers"** → Lambda. **"Job runs for hours"** → not Lambda: use ECS/Fargate, Batch or Step Functions.
- **"Eliminate cold starts"** → **provisioned concurrency** (or SnapStart for Java, Python, .NET). **"One function starves the others"** → **reserved concurrency**.
- **"Lambda must reach RDS in a private subnet and the internet"** → attach it to **private subnets** with a **NAT gateway**.
- **"Capture failed async events with details"** → **on-failure destination**. The DLQ is the older option.
- **"Needs more CPU"** → raise **memory**.
- **"Several functions share the same libraries"** → a **layer**. **"Gradual rollout or instant rollback"** → **versions plus a weighted alias**.
- **"Expose a function over HTTPS, no API Gateway"** → **function URL**. **"Shared persistent file storage across invocations"** → **EFS** (VPC-attached function).
- Trap: the **execution role** is what the function can do, and the **resource policy** is who can call it.
- Trap: reserved concurrency is free but doesn't pre-warm. Provisioned pre-warms and costs extra.
- Numbers: **128 MB–10 GB** memory, **15 min** on the exam and **30 min** since Nov 2026, **1,000** concurrency, **2** async retries, **6 MB** sync payload.
