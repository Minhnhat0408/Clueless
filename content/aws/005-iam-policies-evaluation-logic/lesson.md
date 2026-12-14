---
id: aws-005-iam-policies-evaluation-logic
domain: aws
title: "IAM Policies & Policy Evaluation Logic"
order: 5
section: "IAM, Accounts & Organizations"
sources:
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/access_policies.html
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/access_policies_testing-policies.html
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_evaluation-logic.html
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_evaluation-logic_policy-eval-denyallow.html
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_evaluation-logic-cross-account.html
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/access_policies_boundaries.html
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/access_policies-choosing-managed-or-inline.html
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/access_policies_managed-versioning.html
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_elements_version.html
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_elements_notaction.html
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_iam-quotas.html
  - https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_scps.html
preQuestions:
  - "A role has the AWS managed policy `AdministratorAccess` (Allow `*` on `*`), yet `s3:DeleteBucket` returns AccessDenied. Name two places a Deny or a missing Allow could be hiding."
  - "Your IAM user has AdministratorAccess and a permissions boundary that allows only `s3:*`. Can the user launch an EC2 instance?"
---
# IAM Policies & Policy Evaluation Logic

## The problem: many rulebooks, one decision

On every API call, AWS must answer one yes/no question: may *this principal* do *this action* on *this resource*, right now? The difficulty is that the answer can be spread across many documents at once: the caller's own policies, a policy on the S3 bucket, a ceiling set by an administrator, an organization-wide guardrail, a policy passed when a role was assumed. AWS needs one deterministic algorithm to combine them. If you know that algorithm, every "why is this denied?" question becomes a lookup.

## The mechanism, part 1: what a policy is

An **IAM policy** is a JSON document of one or more **statements**. Each statement has:

- **`Effect`**: `Allow` or `Deny`, nothing else;
- **`Action`**: API operations such as `s3:GetObject`; wildcards are allowed (`s3:Get*`);
- **`Resource`**: the ARN(s) the actions apply to;
- **`Principal`**: *who* the statement applies to. It is **required in resource-based policies** and absent from identity-based ones (there, the principal is whoever the policy is attached to);
- **`Condition`** (optional): the statement applies only when the condition is true, for example `aws:SourceIp` or `aws:MultiFactorAuthPresent`.

Statements inside a policy are combined with a logical **OR**. Always set `"Version": "2012-10-17"`: that is the current policy *language* version, not an edit date. Without it, newer features such as policy variables don't work.

`NotAction` matches **every action except those listed**. With `Allow` it can grant far more than intended; it is safer paired with `Deny` ("deny everything except these approved actions").

### Two families: grants and caps

- **Grant policies** give permissions:
  - **identity-based** policies, attached to a user, group or role;
  - **resource-based** policies, attached to a resource (S3 bucket policy, SQS queue policy, KMS key policy, a role's trust policy).
- **Cap policies** only set a maximum and **grant nothing on their own**:
  - a **permissions boundary**, a managed policy set as the ceiling for a user or role;
  - **SCPs**, which cap principals in member accounts of an Organization;
  - **RCPs**, which cap resources in those accounts;
  - **session policies**, passed when assuming a role;
  - a **VPC endpoint policy**, which caps what can be reached through that endpoint.

Identity-based policies come in three flavours. **AWS managed** policies are maintained by AWS, convenient and usually too broad. **Customer managed** policies are reusable across identities and keep up to **5 versions** so you can roll back. **Inline** policies are embedded in one identity and deleted with it.

## The mechanism, part 2: the evaluation algorithm

AWS's own summary has three rules:

1. By default, every request is **implicitly denied** (the root user is the exception).
2. A request needs an **explicit Allow** somewhere to succeed.
3. An **explicit Deny overrides any Allow**.

The enforcement code applies them in this order:

```mermaid
flowchart TD
    A["Request + context"] --> B{"Explicit Deny in ANY applicable policy?"}
    B -- yes --> D1["DENY, final"]
    B -- no --> C{"RCPs and SCPs allow it?"}
    C -- no --> D2["DENY"]
    C -- yes --> E{"Resource-based policy allows it?"}
    E -- "yes, same account" --> OK1["ALLOW"]
    E -- no --> F{"Identity-based policy allows it?"}
    F -- no --> D3["DENY, implicit"]
    F -- yes --> G{"Permissions boundary allows it?"}
    G -- no --> D4["DENY"]
    G -- yes --> H{"Session policy allows it?"}
    H -- no --> D5["DENY"]
    H -- "yes or none passed" --> OK2["ALLOW"]
```

The diagram is simplified: in the same account, a resource-based policy that names a *role* (rather than a role session or user) is still limited by a boundary or session policy. Three combination rules fall out of it:

| Combination | Result |
|---|---|
| Identity + resource-based, **same account** | **Union**: either one allowing is enough |
| Identity + resource-based, **cross-account** | **Both** must allow, because each account must consent |
| Identity + boundary / SCP / RCP / session policy | **Intersection**: the cap must also allow |

In short: **grants add up, caps cut down, an explicit Deny always wins.**

![Full IAM evaluation flowchart for a cross-account request: explicit deny checks, SCP and RCP, identity and resource policies, boundaries and session policies](https://docs.aws.amazon.com/IAM/latest/UserGuide/images/PolicyEvaluationCrossAccount.png)
*Figure: AWS's full evaluation flow for a cross-account request, with the identity side in Account A and the resource side in Account B. Source: [IAM User Guide: Cross-account policy evaluation logic](https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_evaluation-logic-cross-account.html)*

Two exceptions to the same-account union are worth knowing: a **role trust policy** and a **KMS key policy** must explicitly allow the principal; an identity policy alone is not enough.

## Consequences and trade-offs

- **The safest "only from X" rule is a Deny with a negative condition.** "Allow only from IP range X" can be bypassed if another policy grants the same action without the condition. "Deny everything unless `aws:SourceIp` is in X" cannot be overridden by any Allow.
- **Caps are not doors, and they are ceilings.** A user with AdministratorAccess and a permissions boundary allowing only `s3:*` can use S3 but cannot launch EC2, because the boundary must also allow the action. In reverse, a boundary or SCP allowing `s3:*` lets nobody do anything until an identity or resource policy also allows it.
- **An explicit Deny in a bucket policy locks out your own admins too.** If it denies all principals, only the root user (or, in an Organization, a privileged task from the management account) can delete that policy.
- **SCPs don't affect the management account.** A guardrail written as an SCP protects member accounts only.

## When to use which policy type

- **Normal permissions:** customer managed identity policies, attached to groups or roles.
- **Cross-account access to one resource:** a resource-based policy naming the other account's principal, plus an identity policy on their side.
- **Let developers create roles without escalating privileges:** require a **permissions boundary** on every role they create.
- **Org-wide rule, such as "no resources outside eu-west-1":** an **SCP** with `aws:RequestedRegion` ([[aws-008-organizations-scps-rcps|SCPs and RCPs]]).
- **A broker issuing narrowly scoped sessions from one broad role:** **session policies**.

**On the exam:** questions use identity, resource-based, boundaries, SCPs and session policies. **As of 2026,** AWS also documents **RCPs** (resource control policies, a newer Organizations policy type) and **scope-down policies** for `GetScopedCredentials`. They fit the same "cap" family, so the algorithm is unchanged. Condition keys and cross-account patterns go further in [[aws-010-advanced-iam-part-1|Advanced IAM part 1]], and tag-based access (ABAC) in [[aws-011-advanced-iam-part-2|part 2]].

## Worked scenario: the admin who can't delete a bucket

Role `OpsAdmin` has `AdministratorAccess`. In a production account, `aws s3api delete-bucket --bucket prod-logs` fails:

```
An error occurred (AccessDenied) when calling the DeleteBucket operation:
... with an explicit deny in a service control policy   (illustrative)
```

Walk the algorithm. Step 1 looks for any explicit Deny, and finds this SCP on the Production OU:

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Sid": "NoDeletesInProd",
    "Effect": "Deny",
    "Action": ["s3:DeleteBucket", "s3:DeleteObject*"],
    "Resource": "*",
    "Condition": {
      "StringNotLike": { "aws:PrincipalArn": "arn:aws:iam::*:role/BreakGlass" }
    }
  }]
}
```

Evaluation stops at step 1. `AdministratorAccess` is never even consulted. Only the `BreakGlass` role escapes the Deny. Had there been no SCP, the next suspects would be a Deny in the bucket policy, a permissions boundary on `OpsAdmin` that omits S3, or a session policy passed at assume time. The tool to confirm which one is the **IAM policy simulator**, and **IAM Access Analyzer** can validate policies before you deploy them.

## Exam tips & traps

- **Stem keyword "the policy allows it but access is still denied"** → look for an explicit Deny or a missing Allow in an **SCP, permissions boundary, session policy or resource policy**.
- **Classic wrong answer:** "add another Allow statement". No Allow can override an explicit Deny.
- **Cross-account:** both sides must allow. A bucket policy alone is not enough if the caller's identity policy doesn't allow the action.
- **`Principal` in an identity-based policy is invalid.** It belongs only in resource-based policies, including trust policies.
- **"Let developers create roles safely"** → permissions boundary. **"Restrict a whole account, including root"** → SCP.
- **Most robust restriction:** `Deny` + a negative condition (`aws:SourceIp`, `aws:SecureTransport` false, `aws:RequestedRegion`).
- **Numbers:** a customer managed policy keeps up to **5 versions** and can be up to **6,144 characters**; session policies allow up to **10 managed policy ARNs**.
