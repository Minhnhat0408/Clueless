---
id: aws-009-control-tower
domain: aws
title: "AWS Control Tower"
order: 9
section: "IAM, Accounts & Organizations"
sources:
  - https://docs.aws.amazon.com/controltower/latest/userguide/what-is-control-tower.html
  - https://docs.aws.amazon.com/controltower/latest/userguide/how-control-tower-works.html
  - https://docs.aws.amazon.com/controltower/latest/userguide/how-controls-work.html
  - https://docs.aws.amazon.com/controltower/latest/userguide/account-factory.html
  - https://docs.aws.amazon.com/controltower/latest/userguide/accounts.html
  - https://docs.aws.amazon.com/controltower/latest/userguide/importing-existing.html
  - https://docs.aws.amazon.com/controltower/latest/userguide/special-accounts.html
  - https://docs.aws.amazon.com/controltower/latest/userguide/drift.html
  - https://docs.aws.amazon.com/controltower/latest/userguide/pricing.html
  - https://docs.aws.amazon.com/controltower/latest/userguide/doc-history.html
preQuestions:
  - "A company wants to make sure nobody can ever disable CloudTrail in any account, and also wants a report of S3 buckets that already allow public read. Is that one Control Tower control or two, and what implements each?"
  - "Someone edits a Control Tower-managed SCP directly in the Organizations console. Does Control Tower block the edit, ignore it, or something else?"
---
# AWS Control Tower

## The problem: Organizations is a kit, not a house

[[aws-008-organizations-scps-rcps|AWS Organizations]] gives you the raw parts: accounts, OUs, SCPs and consolidated billing. A secure multi-account setup also needs these parts, built by hand:
- an OU layout;
- a central, tamper-resistant log account;
- a security account with read access everywhere;
- organization-wide CloudTrail and AWS Config;
- single sign-on;
- dozens of hand-written guardrails;
- a repeatable way to create new accounts with all of that already applied.

Then someone has to notice when a person quietly changes it.

**AWS Control Tower** builds and governs that environment for you. It is not a new permissions engine. It **orchestrates existing services**: Organizations, IAM Identity Center, Service Catalog, CloudTrail, AWS Config and CloudFormation. It applies AWS's prescriptive best practices.

## The mechanism: four building blocks

**1. Landing zone.** A landing zone is a well-architected multi-account environment. When you set it up in the management account, Control Tower:
- creates a **Security OU** (and an optional **Sandbox OU** for development accounts);
- creates two shared accounts inside the Security OU:
  - **Log Archive**: a central S3 bucket for the CloudTrail and Config logs of every account;
  - **Audit**: cross-account read-only and admin roles for the security team, plus aggregated SNS notifications;
- sets up **IAM Identity Center** with preconfigured groups, or lets you manage identity yourself;
- applies all **mandatory** controls.

Centralised logs in a separate account mean that an attacker who compromises a workload account cannot delete the audit trail.

> **On the exam vs as of 2026.** Exam questions describe the classic layout: a Security OU with **Log Archive** and **Audit** accounts. **Landing zone version 4.0** (17 November 2025) changed this:
> - the integrations became optional;
> - a Security OU is no longer required;
> - the two accounts are now called the **CloudTrail administrator** account (formerly Log Archive) and the **Config aggregator** account (formerly Audit);
> - the CloudTrail administrator bucket stores **only CloudTrail logs**, and Config logs moved to a bucket in the Config aggregator account.
>
> Answer exam questions with the classic names.

**2. Controls (guardrails).** A control is one governance rule in plain language, such as "Disallow changes to CloudTrail". Each control has a **behaviour**, which is how it is enforced:

| Behaviour | Implemented with | What it does |
|---|---|---|
| **Preventive** | **SCPs** (as of 2026 also RCPs and declarative policies) | **Blocks** the API call. It never happens. |
| **Detective** | **AWS Config rules** | **Flags** non-compliant resources after they exist |
| **Proactive** | **CloudFormation hooks** | Rejects non-compliant resources in a template **before** they are provisioned |

Each control also has a **guidance** level, which is how strongly AWS recommends it:
- **Mandatory**: always applied, and it cannot be turned off;
- **Strongly recommended**: optional, but best practice;
- **Elective**: optional, for specific needs.

Preventive controls are **not applied to the management account**, for the same reason as SCPs.

This answers the first pre-question: that is **two** controls. A **preventive** control (an SCP) blocks disabling CloudTrail. A **detective** control (a Config rule) reports buckets that already allow public read.

```mermaid
flowchart LR
    REQ["Request or template"] --> PRO{"Proactive - CFN hook"}
    PRO -->|"non-compliant"| X1["Not provisioned"]
    PRO -->|"ok"| PRE{"Preventive - SCP"}
    PRE -->|"denied"| X2["API call blocked"]
    PRE -->|"allowed"| RES["Resource exists"]
    RES --> DET{"Detective - Config rule"}
    DET -->|"violation"| DASH["Dashboard: in violation"]
    DET -->|"ok"| OK["Compliant"]
```

**3. Account Factory.** A self-service "vending machine" for new accounts, built on **AWS Service Catalog**. A request flows like this:
1. Service Catalog calls Control Tower.
2. Control Tower calls the Organizations `CreateAccount` API.
3. Control Tower applies baselines and controls.
4. Service Catalog reports the result.

New accounts arrive enrolled, logged and guarded. **Account Factory for Terraform (AFT)** and customizations let you add your own pipelines.

**4. Dashboard and drift detection.** The dashboard shows accounts, enabled controls and non-compliant resources. **Drift** means the configuration has diverged from what Control Tower deployed. Examples:
- an account moved between OUs or removed from the organization;
- a managed SCP updated or detached.

Control Tower **scans its managed SCPs, RCPs and declarative policies daily**. It sends an SNS notification, aggregated in the Audit account, for each new drift. This answers the second pre-question: Control Tower does **not block** the edit, because the management account is not restricted by SCPs. It **detects and reports drift**, and you repair it.

## Consequences and trade-offs

- **Opinionated.** You get AWS's layout. Changing managed resources outside Control Tower causes drift, and deleting them can put the landing zone in an unknown state. Extend it through its own mechanisms, such as Account Factory customizations and registering OUs.
- **Not free in practice.** Control Tower itself has **no extra charge**, but you pay for the services it enables: AWS Config (which can spike with short-lived resources), CloudTrail, S3 log storage and Service Catalog.
- **Still Organizations underneath.** Billing, SCP mechanics and the management-account exemption all come from Organizations. Control Tower is not a billing feature.

## When to use it, and when not

- **Use Control Tower** when the requirement says "landing zone", "governed multi-account environment following best practices", "standardised self-service account provisioning", "compliance dashboard" or "drift detection".
- **Plain Organizations is enough** when the need is only consolidated billing or a couple of hand-written SCPs. Building a full landing zone would be over-engineering.
- **Avoid** fighting it. If your organization already has heavy custom tooling that conflicts with Control Tower's managed resources, adopting it means accepting its structure.

## Worked scenario: onboarding a new team

A fintech has a landing zone. A new payments team needs an account in the Production OU.

1. A cloud admin, in the Identity Center `AWSAccountFactory` group, provisions `payments-prod` through Account Factory with an email, an OU and an SSO user.
2. Control Tower creates the account and enrolls it. The org CloudTrail trail and Config recorder cover it, logs go to the Log Archive account, and the OU's controls apply:
   - **Preventive (mandatory)**: disallow changes to Control Tower-managed CloudTrail and Config resources;
   - **Preventive (elective)**: Region deny, allowing only `eu-west-1`;
   - **Detective (strongly recommended)**: detect unencrypted EBS volumes attached to instances;
   - **Proactive**: reject CloudFormation templates that create unencrypted RDS instances.
3. A developer launches an instance in `us-east-1`. The Region-deny SCP blocks it, and CloudTrail logs the denied call.
4. A week later, an admin moves `payments-prod` to the Sandbox OU from the Organizations console. Control Tower reports **account drift** (moved between OUs). The team re-registers the OU or moves the account back to repair it.

Illustrative dashboard after step 4: `Accounts: 12 enrolled, 1 drifted · Controls: 38 enabled · Noncompliant resources: 2`.

## Exam tips & traps

- **Stem keywords**: "landing zone", "quickly set up a secure, governed multi-account environment", "best practices", "Account Factory", "drift" → **Control Tower**.
- **Preventive = SCP = blocks.** **Detective = Config rule = reports.** **Proactive = CloudFormation hook = checks before provisioning.** If the question says *prevent*, a detective control is wrong, and the reverse also holds.
- **Mandatory controls cannot be disabled.** An answer that turns one off is wrong.
- "Teams provision their own compliant accounts" → **Account Factory** (built on **Service Catalog**).
- "Central log account + security audit account, pre-built" → the landing zone's **Log Archive** and **Audit** accounts. As of 2026, these are renamed CloudTrail administrator and Config aggregator.
- **Classic wrong answer**: using Control Tower for consolidated billing alone, or thinking it replaces Organizations. It is built on Organizations.
- Control Tower is **free**, but Config, CloudTrail and S3 charges apply. **Preventive controls do not apply to the management account.**
