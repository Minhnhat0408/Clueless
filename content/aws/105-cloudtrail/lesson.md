---
id: aws-105-cloudtrail
domain: aws
title: "AWS CloudTrail: Who Did What, and When"
order: 11
section: "IAM, Accounts & Organizations"
sources:
  - https://docs.aws.amazon.com/awscloudtrail/latest/userguide/cloudtrail-user-guide.html
  - https://docs.aws.amazon.com/awscloudtrail/latest/userguide/view-cloudtrail-events.html
  - https://docs.aws.amazon.com/awscloudtrail/latest/userguide/logging-management-events-with-cloudtrail.html
  - https://docs.aws.amazon.com/awscloudtrail/latest/userguide/logging-data-events-with-cloudtrail.html
  - https://docs.aws.amazon.com/awscloudtrail/latest/userguide/logging-network-events-with-cloudtrail.html
  - https://docs.aws.amazon.com/awscloudtrail/latest/userguide/logging-insights-events-with-cloudtrail.html
  - https://docs.aws.amazon.com/awscloudtrail/latest/userguide/insights-events-understanding.html
  - https://docs.aws.amazon.com/awscloudtrail/latest/userguide/cloudtrail-multi-region-trails.html
  - https://docs.aws.amazon.com/awscloudtrail/latest/userguide/creating-trail-organization.html
  - https://docs.aws.amazon.com/awscloudtrail/latest/userguide/cloudtrail-concepts.html
  - https://docs.aws.amazon.com/awscloudtrail/latest/userguide/cloudtrail-working-with-log-files.html
  - https://docs.aws.amazon.com/awscloudtrail/latest/userguide/send-cloudtrail-events-to-cloudwatch-logs.html
  - https://docs.aws.amazon.com/awscloudtrail/latest/userguide/cloudtrail-log-file-validation-intro.html
  - https://docs.aws.amazon.com/awscloudtrail/latest/userguide/cloudtrail-log-file-validation-cli.html
  - https://docs.aws.amazon.com/awscloudtrail/latest/userguide/cloudtrail-lake.html
  - https://docs.aws.amazon.com/awscloudtrail/latest/userguide/cloudtrail-lake-service-availability-change.html
  - https://docs.aws.amazon.com/awscloudtrail/latest/userguide/WhatIsCloudTrail-Limits.html
  - https://docs.aws.amazon.com/awscloudtrail/latest/userguide/encrypting-cloudtrail-log-files-with-aws-kms.html
  - https://aws.amazon.com/cloudtrail/pricing/
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/ServerLogs.html
preQuestions:
  - "Yesterday someone terminated a production EC2 instance in eu-west-1. Nobody ever created a trail in the account. Can you still find out who did it, and how far back could you look?"
  - "A trail has been running for months, yet an auditor cannot find a single record of who downloaded objects from a sensitive S3 bucket. Why are those reads missing?"
---
# AWS CloudTrail: Who Did What, and When

## The problem: every change is an API call, and nobody wrote it down

Everything in AWS is an **API call**. A console click, an `aws` CLI command and an SDK call in a Lambda function all end up as signed HTTPS requests to a service endpoint. When something breaks ("who opened that port?", "who deleted the bucket?"), the answer is in those requests. **AWS CloudTrail** records them. It is the account's audit log: **who**, **did what**, **on which resource**, **when**, **from where** and **with what result**.

## The mechanism: one API call becomes one event

Each recorded API call is an **event**, a JSON record. The fields you read most are `userIdentity` (who: IAM user, role session, root, or an AWS service), `eventSource` and `eventName` (what, for example `ec2.amazonaws.com` and `TerminateInstances`), `eventTime`, `awsRegion`, `sourceIPAddress`, `requestParameters` and `errorCode` (present when the call failed). Failed and denied calls are recorded too. Delivery averages about **5 minutes** (not guaranteed), so this is an audit log, not a real-time stream.

### The four event categories

| Category | What it records | Default | Cost note (illustrative) |
|---|---|---|---|
| **Management events** | **Control plane**: creating, changing and deleting resources, such as `RunInstances`, `AttachRolePolicy`, `CreateTrail`, plus console `ConsoleLogin`. Can be filtered to read-only or write-only. | **On** | The first copy delivered to S3 is free, and you pay only S3 storage. Extra copies are charged. |
| **Data events** | **Data plane**: high-volume operations on or inside a resource, such as S3 `GetObject`, `PutObject` and `DeleteObject`, Lambda `Invoke`, SNS `Publish`. | **Off** | Charged per event delivered (on the order of $0.10 per 100,000) |
| **Network activity events** | API calls made **through a VPC endpoint**, including calls the endpoint policy **denied** (`VpceAccessDenied`). | **Off** | Charged per event |
| **Insights events** | **Anomalies**: CloudTrail learns a baseline of your API call rate and error rate, then flags deviations. | **Off** | Charged per event analyzed |

That answers the second pre-question. S3 reads are **data events**, and data events are off unless you opt in per bucket (or per function, table and so on). A trail logging only management events will show `CreateBucket` but never `GetObject`. Use **advanced event selectors** to log only the resources and event names you need, because data events are high volume. For a complete record of object access, use data events. S3 server access logs are best-effort.

**On the exam**, CloudTrail was management events plus data events, and Insights. **As of 2026**, network activity events (a VPC endpoint owner's view, including denied calls) exist too, and Insights also covers data events on trails. Read the stem: a "who accessed it through our VPC endpoint" question is network activity events.

**Insights** come in two types, **API call rate** and **API error rate**. On a trail, the first ones can take **up to 36 hours** to appear.

## Three places events live

```mermaid
flowchart LR
  call["API call: console, CLI, SDK"] --> ct["CloudTrail"]
  ct --> eh["Event history: 90 days, management only, per Region, free"]
  ct --> tr["Trail"]
  tr --> s3["S3 bucket: log files and digest files"]
  tr --> cwl["CloudWatch Logs: optional"]
  tr --> eb["EventBridge: optional"]
  ct --> lake["CloudTrail Lake: SQL over events"]
```

| | Event history | Trail | CloudTrail Lake |
|---|---|---|---|
| Set up | **Nothing**: on by default | You create it | You create an event data store |
| Window | Past **90 days** | As long as you keep the S3 objects | Up to about 7 or 10 years, by pricing option |
| Events | **Management events only**, per Region | Any category you select | Any category, multi-Region and multi-account |
| Search | One attribute filter plus a time range (`lookup-events`) | Athena over S3, or CloudWatch Logs | SQL |

That answers the first pre-question: yes. Event history shows the `TerminateInstances` call for the last 90 days, with the user identity, even though you never created a trail. But it is only management events, only that Region, and it vanishes after 90 days. Any compliance need ("keep 7 years") means a **trail**.

## Trails: what happens to the events

A **trail** is a delivery configuration. It sends the events it matches to an **S3 bucket** as gzip-compressed JSON log files, and optionally to **CloudWatch Logs** (through an IAM role, see [[aws-106-cloudwatch-core|CloudWatch core]]) and **EventBridge** ([[aws-069-eventbridge-step-functions|EventBridge]]). A trail is not enabled by default. The quota is **5 trails per Region** and cannot be raised. Log files are always encrypted: SSE-S3 unless you configure SSE-KMS.

- **Multi-Region trail.** One trail records every enabled Region into one bucket (and one log group). All trails created in the console are multi-Region, and you can modify them only in their home Region. It closes a classic hole: an attacker working in a Region you never look at.
- **Global service events.** IAM, STS and CloudFront are global services, and their events are recorded in **us-east-1** and delivered to trails that include global service events. A multi-Region trail includes them.
- **Organization trail.** Created in the management account (or by a delegated administrator), it logs **every member account** into one bucket. Member accounts see it but **cannot modify, stop or delete it**.

![Organization trail: the management account's trail delivers logs for every member account into one S3 bucket](https://docs.aws.amazon.com/images/awscloudtrail/latest/userguide/images/organization-trail.png)
*Figure: An organization trail. Source: [CloudTrail user guide: Creating a trail for an organization](https://docs.aws.amazon.com/awscloudtrail/latest/userguide/creating-trail-organization.html)*

Add an SCP that denies `cloudtrail:StopLogging` ([[aws-008-organizations-scps-rcps|SCPs]]) and you have the standard tamper-resistant audit setup.

## Log file integrity validation

Logs are only evidence if you can prove nobody edited them. With **log file integrity validation** on, CloudTrail hashes every log file it delivers (**SHA-256**). Every **hour** it also delivers a **digest file** that lists the last hour's log files and their hashes, **signed with SHA-256 with RSA**. Digest files go to the same bucket in a separate folder, and each one carries the signature of the previous one, forming a chain. Then `aws cloudtrail validate-logs` re-computes the hashes and checks the signatures. It reports files that were **modified** or **deleted**. It is **detective**: it shows that tampering happened but cannot prevent it. Prevention is S3 protection (bucket policy, MFA Delete, Object Lock) and the SCP above.

## CloudTrail Lake: exam vs 2026

**On the exam**, CloudTrail Lake is the managed option for "SQL queries over events, across accounts, for years", with no Athena tables to build. Events live in **event data stores**, and queries are billed by data scanned.

**As of 2026**, AWS has **closed CloudTrail Lake to new customers since May 31, 2026**. Existing customers continue as normal, and AWS recommends migrating to Amazon CloudWatch. So a trail to S3 plus **Athena** is the approach that works in both eras. Still recognise Lake in a stem: "SQL-based queries directly on CloudTrail events, multi-account, long retention".

## CloudTrail vs Config vs CloudWatch

| Question | Service |
|---|---|
| **Who** made this API call, from which IP, and did it succeed? | **CloudTrail** |
| What did the resource's **configuration** look like before and after, and is it compliant? | **AWS Config** ([[aws-094-aws-config|Config]]) |
| Is the instance healthy right now: CPU, errors, latency, logs, **alarms**? | **CloudWatch** |

CloudTrail covers **API activity**, Config **resource state over time**, CloudWatch **performance and operations**. They combine: send the trail to CloudWatch Logs, add a metric filter for failed `ConsoleLogin` calls, and alarm on it.

## Worked scenario: who terminated the instance?

No trail exists. You look it up in Event history from the CLI (this lookup searches one Region at a time):

```bash
aws cloudtrail lookup-events --region eu-west-1 \
  --lookup-attributes AttributeKey=EventName,AttributeValue=TerminateInstances \
  --max-results 1
# Output (illustrative, trimmed):
# userIdentity.arn : arn:aws:sts::111122223333:assumed-role/Ops/alice
# eventTime        : 2026-12-13T14:02:11Z
# sourceIPAddress  : 203.0.113.25
# requestParameters: {"instancesSet":{"items":[{"instanceId":"i-0abc..."}]}}
```

You now know the role session (`alice` via the `Ops` role) and the IP. For the future:

1. Create a **multi-Region organization trail** with log file validation, into a locked-down bucket in a security account.
2. Send it to CloudWatch Logs, with a metric filter and alarm on `TerminateInstances` (or use an EventBridge rule).
3. Add S3 **data events** for the one sensitive bucket only.
4. Deny `cloudtrail:StopLogging` and `cloudtrail:DeleteTrail` with an SCP.

## Exam tips & traps

- **Stem keywords**: "who made the API call", "audit", "compliance", "track user activity", "which IAM user deleted" mean **CloudTrail**.
- **Event history facts**: on by default, **90 days**, **management events only**, per Region, free. "Keep logs longer than 90 days" means create a **trail** (to S3).
- **Classic wrong answers**: using **CloudWatch** or **Config** to find who made a change. Config records state, CloudWatch records metrics and logs, and only CloudTrail records the caller.
- **Data events are off by default.** "Log every S3 object read or write" means enable **S3 data events** on the trail.
- **All Regions and accounts**: a **multi-Region** trail for Regions, an **organization trail** for accounts.
- **Prove logs were not altered**: **log file integrity validation** (hourly signed digest files, SHA-256 with RSA).
- **Numbers**: event history **90 days**, up to **5 trails** per Region, delivery in about **5 minutes** on average, digest files every **1 hour**, Insights first events up to **36 hours**.
- **CloudTrail Lake**: SQL over events and multi-account on the exam, but **closed to new customers since May 31, 2026**.
