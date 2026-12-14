---
id: aws-094-aws-config
domain: aws
title: "AWS Config"
order: 94
section: "Security, Deployment & Operations"
sources:
  - https://docs.aws.amazon.com/config/latest/developerguide/WhatIsConfig.html
  - https://docs.aws.amazon.com/config/latest/developerguide/config-concepts.html
  - https://docs.aws.amazon.com/config/latest/developerguide/select-resources.html
  - https://docs.aws.amazon.com/config/latest/developerguide/delete-config-data-with-retention-period.html
  - https://docs.aws.amazon.com/config/latest/developerguide/evaluate-config_components.html
  - https://docs.aws.amazon.com/config/latest/developerguide/evaluate-config_develop-rules.html
  - https://docs.aws.amazon.com/config/latest/developerguide/restricted-ssh.html
  - https://docs.aws.amazon.com/config/latest/developerguide/remediation.html
  - https://docs.aws.amazon.com/config/latest/developerguide/setup-autoremediation.html
  - https://docs.aws.amazon.com/config/latest/developerguide/monitor-config-with-cloudwatchevents.html
  - https://docs.aws.amazon.com/config/latest/developerguide/conformance-packs.html
  - https://docs.aws.amazon.com/config/latest/developerguide/aggregate-data.html
  - https://docs.aws.amazon.com/config/latest/developerguide/configlimits.html
  - https://docs.aws.amazon.com/systems-manager-automation-runbooks/latest/userguide/automation-aws-disablepublicaccessforsecuritygroup.html
preQuestions:
  - "A security group was changed three times yesterday, and the AWS Config recorder is set to daily recording. How many of those three changes can you see in Config's history?"
  - "An auditor asks two things about a security group: who opened port 22, and what the rules looked like before. Can AWS Config answer both, or which one needs another service?"
---
# AWS Config

## The problem: "what did it look like, and is it still OK?"

An AWS account drifts. Someone opens a security group "for a minute", turns off encryption on a new volume, or removes a tag that billing depends on. Months later an auditor asks: *What did this security group look like on 3 March? Which EBS volumes are unencrypted right now? Show me that every account follows the baseline.*

Answering that by hand means calling describe APIs on every resource, every day, and storing the output. **AWS Config** does it for you. It **records** resource configurations over time, **evaluates** them against rules, and can **remediate** what fails.

## Mechanism 1: the recorder and configuration items

The **configuration recorder** watches the resource types you put in scope. By default it records every supported type **in the Region where Config is running**. Config is a **Regional** service, so each Region you care about needs its own recorder.

Each time a recorded resource is created, changed or deleted, Config writes a **configuration item (CI)**. A CI is a point-in-time view of the resource: metadata, attributes, the current configuration, **relationships** and related events. Relationships are what make Config more than a log. Config knows that EBS volume `vol-123` is attached to instance `i-abc`, which uses security group `sg-01`. Before you change the security group, you can see what depends on it.

From the CIs, Config builds:

- the **configuration history** of each resource: all its CIs over time;
- **configuration snapshots**: the state of every recorded resource at one moment;
- a **configuration stream**: CIs as they happen, sent as notifications.

The **delivery channel** sends history and snapshots to an **S3 bucket** and notifications to an **SNS topic**. CIs are kept for a **retention period** of **30 days to 7 years**. The default is **7 years (2,557 days)**.

### Continuous vs daily recording

- **Continuous recording** writes a CI every time a change happens.
- **Daily recording** writes, at most once per 24 hours, one CI for the resource's **latest state**, and only if it differs from the previous CI. It costs less and makes fewer notifications.

That answers the first pre-question. With daily recording you see **one** CI, the final state after all three changes, so the two intermediate states are gone. **On the exam**, Config is usually described as recording every change. **As of 2026**, daily recording is an option you have to choose deliberately, and it is wrong for security forensics.

```mermaid
flowchart LR
  res["Resources in one Region"] -->|"create, change, delete"| rec["Configuration recorder"]
  rec --> ci["Configuration items with relationships"]
  ci --> s3["S3: history and snapshots"]
  ci --> sns["SNS: configuration stream"]
  ci --> rules["Config rules"]
  rules -->|"NON_COMPLIANT"| rem["SSM Automation remediation"]
  rules -->|"compliance change event"| eb["EventBridge"]
```

## Mechanism 2: rules

A **Config rule** describes the configuration you want. Each evaluation returns **COMPLIANT**, **NON_COMPLIANT**, **NOT_APPLICABLE** (the rule doesn't apply to that resource) or **ERROR** (bad parameters).

**What triggers an evaluation:**

| Trigger | When the rule runs |
|---|---|
| **Configuration changes** | A resource in the rule's scope changes (after Config records the CI) |
| **Periodic** | On a frequency you choose, such as every 24 hours |
| **Hybrid** | Both |

**Who writes the logic:**

- **Managed rules** are predefined by AWS, with parameters. For example, `restricted-ssh` is NON_COMPLIANT when a security group allows inbound SSH from `0.0.0.0/0` or `::/0`.
- **Custom Lambda rules** run your function's code.
- **Custom policy rules** are written in **Guard**, a policy-as-code language, so you don't need a Lambda function.

**Evaluation modes:**

- **Detective** evaluates resources that already exist. This is the normal case.
- **Proactive** evaluates a resource *definition* before it is deployed, for example from a CloudFormation pipeline. It only **reports**. It neither blocks the deployment nor remediates.

An account can have up to **1,000 Config rules per Region**, and this quota can't be raised.

Config is **detective**. Even a perfect rule set flags a bad security group only *after* it exists. To stop the change from happening, use preventive controls: IAM, and [[aws-008-organizations-scps-rcps|SCPs]]. Control Tower uses Config rules as its detective controls ([[aws-009-control-tower|Control Tower]]).

## Mechanism 3: remediation

When a resource is NON_COMPLIANT, Config can run a **remediation action**, which is an **AWS Systems Manager Automation document**. AWS provides managed documents, and you can write your own.

- **Manual remediation**: an operator chooses *Remediate* on the resource.
- **Automatic remediation**: Config runs the document by itself. If the resource is still non-compliant, it retries within limits you set, for example **5 retries in 300 seconds**.

For anything an Automation document doesn't do well, such as paging a team or opening a ticket, route Config's compliance-change events through **Amazon EventBridge** ([[aws-069-eventbridge-step-functions|EventBridge]]) to Lambda, SNS or a ticketing tool.

## Many accounts and Regions

- An **aggregator** collects configuration and compliance data from many accounts and Regions, or from a whole AWS Organization, into one account. It is a **read-only** view: you can't deploy rules or change anything through it. It costs nothing extra.
- A **conformance pack** bundles rules and remediation actions in a **YAML template** and deploys them as one unit to an account, or **across an organization**. AWS also offers managed packs and sample templates. A pack holds up to **130 rules**, and an account holds up to **50 packs**.

## Config vs CloudTrail

| Question | Service |
|---|---|
| **Who** called `AuthorizeSecurityGroupIngress`, from which IP, at what time? | **CloudTrail** (API calls) |
| **What** did the security group's rules look like before and after? | **Config** (configuration state) |
| Is it compliant **now**, and across all accounts? | **Config** rules and aggregator |

That answers the second pre-question. Config shows the **before and after**, and the CI links to related events. The **caller's identity** comes from **CloudTrail**. Auditors usually want both.

## When to use it and when not

Use Config for configuration history, compliance reporting, change impact through relationships, and automatic fixes of known misconfigurations. Don't reach for it to **prevent** changes (SCPs and IAM do that), to detect **threats** such as compromised credentials ([[aws-096-guardduty|GuardDuty]] does that), or to see who made a change (CloudTrail does that).

## Worked scenario: closing SSH to the world

A company wants any security group opened to the world on port 22 closed automatically.

1. Enable the recorder with **continuous** recording in every account and Region in use.
2. Add the managed rule `restricted-ssh`. Its trigger type is configuration changes plus periodic.
3. Attach the AWS-owned runbook **`AWS-DisablePublicAccessForSecurityGroup`** as **automatic remediation**, with 5 retries in 300 seconds.
4. Package the rule and its remediation as a **conformance pack** and deploy it across the organization.

What happens next (illustrative timeline):

```text
10:02:11  Engineer adds inbound TCP 22 from 0.0.0.0/0 to sg-0abc      (CloudTrail records who)
10:02:40  Config records a new CI for sg-0abc                          (history: before and after)
10:02:55  restricted-ssh evaluates sg-0abc -> NON_COMPLIANT
10:03:05  Remediation runs AWS-DisablePublicAccessForSecurityGroup
10:03:30  New CI, rule re-evaluates -> COMPLIANT
```

The aggregator in the security account shows the event across all accounts. Notice the gap: port 22 was open for about a minute. If that minute is unacceptable, add a preventive control as well.

## Exam tips & traps

- **Stem keywords**: "configuration history", "track changes to resources over time", "compliance of resource configurations", "detect unencrypted volumes or public buckets", "auto-remediate" point to **AWS Config**.
- **Classic wrong answer**: Config to *prevent* a change. Config is detective, and even **proactive** rules only report. Prevention is **SCPs and IAM**.
- **Trap**: "which user made the change" is **CloudTrail**, not Config.
- **Trap**: Config is **Regional**. One recorder does not cover every Region.
- **Remediation** runs **SSM Automation documents**. Other reactions go through **EventBridge**.
- **Multi-account**: the view is an **aggregator** (read-only). The same rules everywhere is a **conformance pack** (YAML, org-wide).
- **Numbers**: retention **30 days to 7 years** (default 7 years). **1,000 rules** per Region per account.
