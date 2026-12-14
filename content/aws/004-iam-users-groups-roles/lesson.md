---
id: aws-004-iam-users-groups-roles
domain: aws
title: "IAM Fundamentals: Users, Groups & Roles"
order: 4
section: "IAM, Accounts & Organizations"
sources:
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/introduction.html
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/id.html
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/id_users.html
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/id_groups.html
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles.html
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/id_root-user.html
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/root-user-best-practices.html
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/best-practices.html
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_iam-quotas.html
  - https://docs.aws.amazon.com/general/latest/gr/iam-service.html
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_use_switch-role-ec2_instance-profiles.html
  - https://docs.aws.amazon.com/whitepapers/latest/aws-fault-isolation-boundaries/global-services.html
preQuestions:
  - "You create a brand-new IAM user and attach no policies. It runs `aws s3 ls`. What happens: it lists all buckets, it lists only buckets it created, or it gets AccessDenied?"
  - "An app on EC2 needs to read one S3 bucket. Where should its AWS credentials come from: an access key in a config file, an environment variable set at boot, or somewhere else entirely?"
---
# IAM Fundamentals: Users, Groups & Roles

## The problem: one account, many actors

When you open an AWS account you get one login: the **root user**, an email address plus password that can do *everything*, including closing the account. You cannot run a team, a CI pipeline and fifty EC2 instances on that one shared login. You need many identities, each with exactly the permissions it needs, each with its own credentials you can revoke without touching the others.

That is the job of **IAM (Identity and Access Management)**. IAM answers two separate questions on every API call:

- **Authentication (AuthN)**: *who* is calling? Proven by a password + MFA, by an access key signature, or by a temporary token.
- **Authorization (AuthZ)**: is this caller *allowed* to do this action on this resource? Decided by policies (the next lesson, [[aws-005-iam-policies-evaluation-logic|policy evaluation]]).

Two properties shape everything else:

- **Deny by default.** A new IAM user with no policy attached can do nothing at all. Every permission must be explicitly granted.
- **IAM is a global service.** Users, groups, roles and policies are not tied to a Region: a role you create is usable in every Region of the account. IAM is also offered at no additional charge.

## The mechanism: three identity types

Vocabulary first. A **principal** is anything that can make a request to AWS (root user, IAM user, a role session, an AWS service). An **IAM identity** is an object a policy can be attached to: user, group or role. Only users and roles can actually authenticate.

### IAM user: a long-lived named identity

An IAM user represents one person or one application. It can hold **long-term credentials**:

- a console **password**;
- up to **2 access keys** (an access key ID + secret access key pair, used to sign CLI/SDK calls). Two exist so you can rotate: create the new key, deploy it, then delete the old one;
- up to **8 MFA devices**.

Long-term means *no expiry*. That is the weakness: a key that leaks into a Git repo or a laptop backup works until someone notices and deletes it. Hard quota: **5,000 users per account, not adjustable**. That number alone tells you IAM users are not meant for your app's millions of customers (that is Cognito's job).

### IAM group: a container for users

A group holds users so you can attach one policy to many people: add a new developer to `Developers` and they inherit its permissions. Important limits, all straight from the IAM docs:

- groups **cannot be nested** (a group contains only users);
- a group is **not a principal**: you cannot name it in a resource policy's `Principal`, and nobody can "log in as" a group, because groups relate to permissions, not authentication;
- there is **no default "all users" group**;
- a user can belong to at most **10 groups** (not adjustable); an account gets **300 groups** by default (adjustable to 500).

![An AWS account containing Admins, Developers and Test groups, each group holding users and applications that each have their own credentials](https://docs.aws.amazon.com/IAM/latest/UserGuide/images/Relationship_Between_Entities_Example.diagram.png)
*Figure: groups contain only users, never other groups, and each user keeps their own credentials. Source: [IAM User Guide: IAM user groups](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_groups.html)*

### IAM role: an identity you *become* temporarily

A role has permissions but **no long-term credentials**. Instead, a trusted principal **assumes** it: it calls **AWS STS (Security Token Service)**, and STS returns **temporary credentials**: an access key ID, a secret access key and a **session token**, which expire.

A role has two policies, and both matter:

- a **trust policy** (a resource-based policy on the role) says *who* may assume it: an AWS service such as `ec2.amazonaws.com`, a user or role in this or another account, or a federated identity;
- a **permissions policy** says *what* the session may do.

```mermaid
sequenceDiagram
    participant App as App on EC2
    participant IMDS as Instance metadata
    participant STS as AWS STS
    participant S3 as Amazon S3
    Note over IMDS,STS: EC2 assumes the role via the instance profile
    STS-->>IMDS: temporary key, secret, session token
    App->>IMDS: SDK asks for credentials
    IMDS-->>App: temporary credentials with expiry time
    App->>S3: GetObject signed with temporary credentials
    S3-->>App: allowed if the role permissions policy grants it
    Note over App,IMDS: SDK refetches before expiry, nothing stored on disk
```

Session length: `DurationSeconds` can be **900 s (15 min) up to the role's maximum session duration**, which you set between **1 and 12 hours**. If you don't pass a duration, the credentials last **1 hour**. Role chaining (using a role session to assume another role) is capped at 1 hour.

One subtle consequence: when you assume a role, **you give up your own permissions** for that session. You act as the role session, with only the role's permissions.

## Consequences and trade-offs

| | IAM user | IAM group | IAM role |
|---|---|---|---|
| Credentials | Long-term (password, access keys) | None | Temporary, from STS |
| Can authenticate | Yes | No | Yes, by being assumed |
| Can be a `Principal` | Yes | **Never** | Yes |
| Typical use | Break-glass, tools that cannot use roles | Grouping human users | Workloads, cross-account, federation |

Why roles win almost every time: nothing secret is stored on the machine, credentials rotate automatically, and you revoke access by editing one role instead of hunting down copies of a key. The trade-off is a dependency on STS and a little more setup (trust policy, instance profile).

**The root user** is special. You **cannot attach identity-based policies to it** and **cannot set a permissions boundary on it**. Best practice: enable MFA, don't create root access keys, and use root only for the few tasks that require it (closing a standalone account, changing some account settings, restoring IAM permissions when the only admin locked themselves out).

**On the exam:** the only way to restrict a member account's root user is an **SCP** from AWS Organizations ([[aws-008-organizations-scps-rcps|SCPs]]). **As of 2026:** that is still true, and Organizations can now also **centrally remove root credentials** from member accounts (once centralized root access is enabled, new accounts created in the org have none by default), with the management account performing the few privileged root tasks.

## When to use which

- **Humans:** AWS now recommends federation through **IAM Identity Center** so people get temporary credentials, not IAM users ([[aws-007-iam-identity-center-federation|Identity Center]]).
- **Workloads on AWS (EC2, Lambda, ECS):** a **role**. On EC2 the role is wrapped in an **instance profile**, and the SDK fetches the credentials from instance metadata.
- **Another AWS account:** a **cross-account role** it can assume ([[aws-006-iam-roles-deep-dive|roles deep dive]]).
- **IAM user:** only for break-glass access or third-party tools that genuinely cannot assume a role.

## Worked scenario: kill the access key

A backend service on EC2 reads `reports-bucket`. Today it uses an IAM user's access key in `/etc/app.env`. Replace it with a role.

Trust policy on the role `ReportsReader` (who may assume it):

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Principal": { "Service": "ec2.amazonaws.com" },
    "Action": "sts:AssumeRole"
  }]
}
```

Attach a permissions policy allowing `s3:GetObject` on `arn:aws:s3:::reports-bucket/*`, attach the role to the instance through an instance profile, delete the key from the file, then deactivate and delete the IAM user's access key. Verify from the instance:

```bash
aws sts get-caller-identity
# illustrative output
# "Arn": "arn:aws:sts::111122223333:assumed-role/ReportsReader/i-0abc123def456"
```

The ARN starts with `assumed-role`: the call is made by a **role session**, not by a user. No secret lives on disk any more.

## Exam tips & traps

- **Stem keywords:** "EC2 / Lambda / ECS task needs to access S3 or DynamoDB" → **IAM role** (instance profile on EC2). "Credentials must expire automatically" → STS temporary credentials, i.e. a role. "Many developers need the same permissions" → **group** + one policy.
- **Classic wrong answer:** "store access keys on the instance / in the AMI / in environment variables". Always wrong when a role is possible.
- **A new IAM user has no permissions**, not read-only.
- **Groups:** cannot nest, cannot be a `Principal`, cannot be "logged in as". "Put group A inside group B" is impossible.
- **Root:** IAM policies and boundaries cannot restrict it; an **SCP** can restrict a member account's root, and SCPs never affect the management account.
- **Numbers:** 5,000 users per account and 10 groups per user (both not adjustable); 2 access keys per user; role sessions 15 min minimum, 1 hour default, up to 12 hours maximum.
- **IAM is global**: no Region choice when you create a user or role.
