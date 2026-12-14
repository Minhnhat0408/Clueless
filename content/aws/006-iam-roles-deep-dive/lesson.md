---
id: aws-006-iam-roles-deep-dive
domain: aws
title: "IAM Roles Deep Dive"
order: 6
section: "IAM, Accounts & Organizations"
sources:
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles.html
  - https://docs.aws.amazon.com/STS/latest/APIReference/API_AssumeRole.html
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_use.html
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_use_switch-role-ec2.html
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_use_switch-role-ec2_instance-profiles.html
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_use_passrole.html
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/using-service-linked-roles.html
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/confused-deputy.html
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_iam-quotas.html
preQuestions:
  - "A Lambda function in account A assumes a role in account B, then uses those credentials to assume a third role in account C, asking for a 4-hour session. Does the call succeed, and how long can the session last?"
  - "Two applications on the same EC2 instance need different permissions: one reads S3, the other writes DynamoDB. Can you attach two IAM roles to the instance?"
---
# IAM Roles Deep Dive

## The problem: credentials that never expire

An application that calls AWS needs to sign its requests with an access key. The obvious solution, creating an IAM user and pasting its access key into a config file, creates a **long-term secret**. It does not expire. It leaks through Git history, AMI snapshots, laptop backups and log lines. Rotating it means touching every place it was copied.

An **IAM role** removes the long-term secret. A role is an IAM identity with permissions but **no password and no access keys of its own**. Something that is trusted *assumes* the role and receives **temporary credentials** from **AWS STS** (Security Token Service, the service that issues short-lived credentials). When they expire, they are worthless to an attacker.

For the basics of users, groups and roles, see [[aws-004-iam-users-groups-roles|IAM Fundamentals]]. This lesson is about how roles actually work.

## The mechanism: two policies and one STS call

Every role carries two different policies, and mixing them up is the root of most role bugs.

| | **Trust policy** | **Permission policy** |
|---|---|---|
| Answers | *Who* may assume this role? | *What* can the session do? |
| Policy kind | Resource-based policy attached to the role | Identity-based policy |
| Key element | `Principal` (a service, an account, a federated IdP) | `Action` + `Resource` |
| If it is missing | Nobody can assume the role | The session can do nothing |

A **principal** is the entity making a request: a user, a role session, or an AWS service. A **service principal** names an AWS service, such as `ec2.amazonaws.com` or `lambda.amazonaws.com`.

```mermaid
sequenceDiagram
    participant C as Caller
    participant STS as AWS STS
    participant S3 as Amazon S3
    C->>STS: AssumeRole with RoleArn and RoleSessionName
    Note over STS: Check the role trust policy and the caller's own sts:AssumeRole permission
    STS-->>C: AccessKeyId, SecretAccessKey, SessionToken, Expiration
    C->>S3: GetObject signed with the temporary keys
    Note over S3: IAM evaluates the role permission policy only
    S3-->>C: 200 OK or AccessDenied
```

Step by step:

1. The caller sends `sts:AssumeRole` with the role ARN and a **session name**. The session name appears in CloudTrail, so a meaningful one makes the audit trail useful.
2. STS checks the **trust policy**. Across accounts, the caller's own identity policy must also allow `sts:AssumeRole` on that role ARN. Both sides must say yes.
3. STS returns three values plus an expiry: an access key ID, a secret key and a **session token**. Requests signed without the token are rejected.
4. From now on, IAM evaluates the **role's** permission policy. The caller's original permissions do not apply to this session.

**Session duration.** `DurationSeconds` ranges from **900 seconds (15 minutes)** up to the role's *maximum session duration*, a role setting between **1 and 12 hours**. If you omit it, the default is **3600 seconds (1 hour)**.

**Role chaining** means using one role's temporary credentials to assume another role. A chained session is capped at **one hour**, whatever the second role's maximum. Asking for more fails. This answers the first pre-question: the A → B → C chain works, but the 4-hour request is rejected. The session can last at most one hour.

## Role varieties

- **Service role**: a role *you* create for a service to act on your behalf, such as a Lambda execution role. You can edit it.
- **Service-linked role**: a role predefined by one AWS service, which also defines its trust and permission policies. You cannot edit those permissions. You can delete it only after deleting the service's related resources. SCPs do not restrict service-linked roles (see [[aws-008-organizations-scps-rcps|Organizations & SCPs]]).
- **Cross-account role**: a role in account A that trusts account B, used for delegation.
- **Federation role**: assumed by users authenticated by an external identity provider, covered in [[aws-007-iam-identity-center-federation|Identity Center & Federation]].

## EC2: the instance profile

Code on an EC2 instance cannot call `AssumeRole` "as the instance" by itself. AWS delivers the role through an **instance profile**, a container object that holds the role.

![Admin creates a role for an S3 bucket, a developer launches an EC2 instance with it, and the application retrieves role credentials to read the bucket](https://docs.aws.amazon.com/IAM/latest/UserGuide/images/roles-usingrole-ec2roleinstance.png)
*Figure: an EC2 instance profile delivers role credentials to the application. Source: [IAM User Guide: Use an IAM role to grant permissions to applications on EC2 instances](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_use_switch-role-ec2.html)*

- The console creates the instance profile automatically when you pick a role, so it is invisible there. With the CLI or API you create it, add the role, and launch the instance with the *instance profile* name. This is a classic "why did my script fail" cause.
- **An instance profile holds exactly one role.** This limit cannot be increased. So **one role per instance**, shared by every process on it. That answers the second pre-question: no. For per-application separation, use **ECS task roles**, where each task gets its own role, or split the applications onto separate instances.
- The application reads credentials from the instance metadata service at `iam/security-credentials/<role-name>`. They rotate automatically before expiry. The SDKs handle this. Code that caches credentials itself should refresh them every hour, or at least 15 minutes before expiry.
- You can attach or replace a role on a **running** instance.

## PassRole: why "launch with a role" fails

When a user launches EC2 with a role, or deploys Lambda with an execution role, they hand the role to a service. That needs the **`iam:PassRole`** permission on that role. It is a permission, not an API call.

Why it exists: suppose Alice can launch instances but has no S3 rights. If she could pass an admin role to her instance, she could log in and use that role's credentials, which would be **privilege escalation**. So you scope `iam:PassRole` to specific role ARNs, often with the `iam:PassedToService` condition.

## Third-party access and the confused deputy

A SaaS vendor that monitors your account needs a role in your account that trusts the vendor's AWS account. Role ARNs are not secret. Another customer of the vendor could submit *your* role ARN, and the vendor would use its trusted position against you. This is the **confused deputy** problem: a more privileged party is tricked into acting for a less privileged one.

The fix is an **external ID**. The vendor gives you a unique ID, and your trust policy requires it with an `sts:ExternalId` condition. The vendor always sends the ID belonging to the customer who made the request. Another customer cannot make the vendor send yours.

![Another AWS account is blocked because the vendor always sends the external ID of the customer who made the request](https://docs.aws.amazon.com/IAM/latest/UserGuide/images/confuseddeputymitigation2.png)
*Figure: an external ID stops another customer from using the vendor to reach your account. Source: [IAM User Guide: The confused deputy problem](https://docs.aws.amazon.com/IAM/latest/UserGuide/confused-deputy.html)*

Also, a trust policy **cannot contain a wildcard `*` as part of an ARN** in its `Principal` element.

## When to use a role, and when not

- **Use a role** for anything running on AWS (EC2, Lambda, ECS), for cross-account access, for third parties and for federated humans.
- **Alternative**: services with resource-based policies (S3, SQS, SNS, KMS) can grant another account directly, and the caller keeps its own permissions. That trade-off is the core of [[aws-010-advanced-iam-part-1|Advanced IAM — Part 1]].
- **Long-term access keys are the last resort**, for workloads that genuinely cannot use roles. On-premises servers can use IAM Roles Anywhere instead.

## Worked scenario: a vendor role with an external ID

Your account `111122223333` lets a cost-monitoring vendor (account `999988887777`) read billing data. Here is the trust policy on `VendorReadOnly`:

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Principal": { "AWS": "arn:aws:iam::999988887777:root" },
    "Action": "sts:AssumeRole",
    "Condition": { "StringEquals": { "sts:ExternalId": "cust-48151623" } }
  }]
}
```

The vendor's call (output illustrative):

```bash
aws sts assume-role \
  --role-arn arn:aws:iam::111122223333:role/VendorReadOnly \
  --role-session-name vendor-cost-scan \
  --external-id cust-48151623 \
  --duration-seconds 3600
# -> Credentials.Expiration: 2027-01-10T09:00:00Z (one hour later)
```

If the vendor omits `--external-id` or sends another customer's ID, STS returns `AccessDenied`. The permission policy on `VendorReadOnly` then decides what the session can read.

## Exam tips & traps

- **Stem keywords**: "temporary credentials", "without storing access keys", "rotate automatically" point to an **IAM role + STS**. "Third-party / SaaS needs access" points to a **cross-account role + external ID**.
- **Classic wrong answer**: "create an IAM user and store its access keys on the instance (or in Lambda env vars)". It is always worse than an instance profile or execution role.
- **One role per EC2 instance.** "Attach a second role" is never right. Different containers need different permissions → **ECS task roles**.
- **Role chaining caps the session at 1 hour.** A role's max session is 1–12 h (default request 1 h, minimum 15 min).
- **Forgot `iam:PassRole`** is the usual reason a user "cannot launch an instance with a role".
- **Assuming a role drops your own permissions** for that session.
- **Service-linked roles**: you cannot edit their permissions, and SCPs do not restrict them.
- Cross-account assume needs **both** the trust policy in the target account **and** `sts:AssumeRole` allowed in the caller's account.
