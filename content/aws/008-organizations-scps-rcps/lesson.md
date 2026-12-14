---
id: aws-008-organizations-scps-rcps
domain: aws
title: "AWS Organizations, SCPs & RCPs"
order: 8
section: "IAM, Accounts & Organizations"
sources:
  - https://docs.aws.amazon.com/organizations/latest/userguide/orgs_getting-started_concepts.html
  - https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_scps.html
  - https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_scps_evaluation.html
  - https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_rcps.html
  - https://docs.aws.amazon.com/organizations/latest/userguide/orgs_reference_limits.html
  - https://aws.amazon.com/blogs/aws/introducing-resource-control-policies-rcps-a-new-authorization-policy/
preQuestions:
  - "An SCP attached to the organization root allows only `s3:*`. A user in a member account has the AdministratorAccess policy. Can that user launch an EC2 instance?"
  - "You attach an SCP that denies everything outside `eu-west-1`. Does it stop an administrator in the management account from launching an instance in `us-east-1`?"
---
# AWS Organizations, SCPs & RCPs

## The problem: many accounts, nobody in charge

Teams split workloads into many AWS accounts for good reasons. An account is a hard boundary for blast radius, quotas and billing. But 30 separate accounts mean 30 bills, 30 sets of discounts that never combine, and 30 administrators who can each switch off CloudTrail or launch GPU instances in any Region. IAM inside an account cannot fix this, because the account's own admin controls that IAM.

**AWS Organizations** puts the accounts in one managed tree with one bill. Its **authorization policies** put a ceiling over every account from above.

## The structure

- **Management account**: the account that created the organization. It pays the bill and creates or invites accounts. It is *not* restricted by SCPs or RCPs.
- **Member accounts**: every other account.
- **Organization root**: the top node of the tree. This is not the root *user*, which is something completely different.
- **Organizational unit (OU)**: a folder of accounts. OUs can be nested up to **five levels** under the root. A policy attached to a node is inherited by everything below it.

```mermaid
flowchart TD
    M["Management account - not affected by SCPs or RCPs"] -.-> R["Organization root"]
    R --> SEC["OU: Security"]
    R --> PROD["OU: Production"]
    R --> DEV["OU: Development"]
    SEC --> LOG["Log archive account"]
    PROD --> APP["prod-app account"]
    DEV --> SBX["dev-sandbox account"]
```

**Feature sets.** An organization runs either **all features**, which is the default and recommended, or **consolidated billing only**. **Consolidated billing** gives one invoice, combines usage to reach volume pricing tiers sooner, and shares Reserved Instance and Savings Plans discounts across accounts. SCPs, RCPs and every other policy type need **all features**.

## Mechanism: SCPs are a ceiling, not a grant

A **service control policy (SCP)** defines the **maximum permissions** for IAM users and roles in member accounts. It **never grants** anything. To do an action, a principal needs:

1. an **Allow** from *every* SCP level on the path from the root through each OU down to the account, and
2. an **Allow** from its own IAM policies (and no explicit Deny anywhere).

Effective permission is the **intersection**. This answers the first pre-question: the root SCP allows only S3. EC2 is implicitly denied at the root level, so even AdministratorAccess cannot launch an instance.

![Organization with an Allow SCP attached at the root, the Production OU and Account B, so Account B's action is allowed](https://docs.aws.amazon.com/organizations/latest/userguide/images/scp_allow_1.png)
*Figure: an action is allowed only when an SCP allows it at every level down to the account. Source: [AWS Organizations User Guide: SCP evaluation](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_scps_evaluation.html)*

Why does anything work by default? When you enable SCPs, Organizations attaches the AWS managed SCP **`FullAWSAccess`** to the root, every OU and every account. Remove it without replacing it with your own Allow statements, and everything in scope stops working.

**Two strategies:**
- **Deny list** (common): keep `FullAWSAccess` and add explicit `Deny` statements, such as "deny leaving the organization" or "deny stopping CloudTrail". New services work automatically.
- **Allow list**: replace `FullAWSAccess` with Allows for approved services only. It is tighter, but every new service needs a policy change.

**What SCPs do *not* restrict:**
- anything done in the **management account**. This answers the second pre-question: the Region SCP does not stop its administrator;
- actions through **service-linked roles**;
- principals from **outside** the organization that reach your resources through a resource-based policy. SCPs bind your own identities, not someone else's.

SCPs **do** restrict a member account's **root user**. IAM policies cannot do that, so SCPs are the tool for it.

**Gotchas from the docs:**
- If a permissions boundary also applies, the boundary, the SCP and the identity policy must *all* allow the action.
- Disabling the SCP policy type detaches every SCP. Re-enabling it brings back only `FullAWSAccess`, and the old attachments are lost.
- AWS strongly recommends testing a new SCP on a test OU before attaching it to the root.

## RCPs: the ceiling on the resource side

On the exam, the classic gap is this: an SCP cannot stop a principal in *another* account from reading your bucket if the bucket policy allows it. The exam answer is a resource policy condition such as `aws:PrincipalOrgID`, which allows only principals from your organization.

As of 2026, AWS has a second authorization policy type for this, introduced on **13 November 2024**, after the SAA-C03 question pool was written. A **resource control policy (RCP)** caps what can be done **to resources** in member accounts, **regardless of who the caller is**, including principals outside the organization and the member account's root user.

| | **SCP** | **RCP** |
|---|---|---|
| Caps | What *your identities* can do | What can be done *to your resources* |
| Affects outside principals? | No | **Yes** |
| Management account | Not affected | Not affected |
| Service-linked roles | Not affected | Not affected |
| Default policy | `FullAWSAccess` (detachable) | `RCPFullAWSAccess` (cannot be detached) |

RCPs work only for supported services, such as S3, STS, SQS, KMS, Secrets Manager and DynamoDB. They do not apply to **AWS managed KMS keys**. Like SCPs, they only cap and never grant.

[[aws-011-advanced-iam-part-2|Advanced IAM — Part 2]] covers the other policy types: tag, backup and declarative policies. Unlike SCPs and RCPs, those *do* apply to the management account.

## Trade-offs and when to use what

- **Use Organizations** as soon as you have more than one account: consolidated billing alone is worth it.
- **Use SCPs** for org-wide guardrails on your own identities: approved Regions, protecting security tooling, blocking `LeaveOrganization`.
- **Use RCPs** (2026) or `aws:PrincipalOrgID` conditions to build a "data perimeter" so outsiders cannot reach your resources.
- **Do not run workloads in the management account.** No SCP can restrain it, so keep it nearly empty.
- If you want a pre-built governed setup rather than hand-written SCPs, see [[aws-009-control-tower|Control Tower]].

## Worked scenario: a Region guardrail

The company must keep everything in `eu-west-1` and `eu-central-1`. Global services are exempted, because their calls are served from `us-east-1`. Attach this to the Production OU, after testing it on a test OU first:

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Sid": "DenyOutsideApprovedRegions",
    "Effect": "Deny",
    "NotAction": ["iam:*", "organizations:*", "sts:*", "cloudfront:*", "route53:*", "support:*"],
    "Resource": "*",
    "Condition": {
      "StringNotEquals": { "aws:RequestedRegion": ["eu-west-1", "eu-central-1"] }
    }
  }]
}
```

What happens (illustrative):
- A developer in `prod-app` with AdministratorAccess runs `aws ec2 run-instances --region us-east-1`. The request is denied by the SCP's explicit Deny.
- The same call in `eu-west-1` is allowed: `FullAWSAccess` is still attached at every level and the Deny condition does not match.
- An admin in the **management account** can still launch in `us-east-1`. SCPs never apply there.

Quota check: **on the exam** and in older material, an SCP document can be up to **5,120 characters**, with up to **5 SCPs** attached directly to the root, each OU and each account. **As of 2026,** AWS has raised these to **10,240 characters** and **10 SCPs**.

## Exam tips & traps

- **Stem keywords**: "centrally restrict what member accounts can do", "even account administrators", "restrict the root user of member accounts" → **SCP**. "One bill, shared RI/Savings Plans discounts" → **consolidated billing**.
- **SCPs grant nothing.** An SCP allowing `ec2:*` gives no one access without IAM. The classic wrong answer is "attach an SCP to give the team access".
- **Management account is exempt.** If a question wants to restrict it, SCP is the wrong answer.
- **Member root user is restricted** by SCPs, while IAM policies cannot touch the root user.
- **Service-linked roles are exempt** from SCPs and RCPs.
- **Outsiders via resource policies**: on the exam, use `aws:PrincipalOrgID` in the resource policy. As of 2026, an **RCP** also works.
- SCPs and RCPs need **all features**. Removing `FullAWSAccess` without replacement breaks everything.
- Numbers: OU nesting **5 levels**. SCPs: on the exam **5,120 characters** and **5** per root, OU or account; as of 2026 **10,240 characters** and **10**. RCPs: **5** per root, OU or account.
