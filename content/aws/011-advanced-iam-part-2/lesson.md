---
id: aws-011-advanced-iam-part-2
domain: aws
title: "Advanced IAM — Part 2: ABAC, Access Analyzer, RAM & Organization Policies"
order: 11
section: "IAM, Accounts & Organizations"
sources:
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/id_credentials_passwords_account-policy.html
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/id_credentials_getting-report.html
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/access_policies_last-accessed.html
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/introduction_attribute-based-access-control.html
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/tutorial_attribute-based-access-control.html
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_condition-keys.html
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_variables.html
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/what-is-access-analyzer.html
  - https://docs.aws.amazon.com/ram/latest/userguide/what-is.html
  - https://docs.aws.amazon.com/ram/latest/userguide/getting-started-sharing.html
  - https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies.html
  - https://docs.aws.amazon.com/elasticloadbalancing/latest/application/listener-authenticate-users.html
preQuestions:
  - "Your company starts a new project every week, and each project creates its own EC2 instances. Do you have to edit an IAM policy every time a project starts, or can one policy written today cover projects that don't exist yet?"
  - "A central networking account owns a VPC. An application account wants to launch EC2 instances into one of its subnets. A subnet has no resource-based policy. How does the application account get access?"
---
# Advanced IAM — Part 2: ABAC, Access Analyzer, RAM & Organization Policies

[[aws-010-advanced-iam-part-1|Part 1]] covered directories, cross-account access and MFA. This part is about **governing permissions at scale**: once you have hundreds of users, thousands of resources and dozens of accounts, how do you keep access correct without editing policies by hand all day?

## The problem: hand-written access does not scale

Picture an organization with 40 accounts. Each week:

- new projects start, and each one creates EC2 instances, Secrets Manager secrets and S3 buckets;
- someone shares a bucket or a KMS key with a partner account and forgets about it;
- each account wants its own copy of the network, which wastes IP space and money;
- an auditor asks which users still have old access keys without MFA.

Plain IAM can answer all of this, but only through manual work. AWS has one tool per pain point, and the exam tests whether you can match the tool to the pain.

## Mechanism 1: ABAC, where permissions come from tags

**RBAC** (role-based access control) is the traditional model. You write one policy per job function, and it lists the specific resources that function may use. The AWS docs name its weakness: when new resources appear, *you have to update the policies*.

**ABAC** (attribute-based access control) replaces resource lists with a comparison. AWS calls the attributes **tags**. A single policy allows an action **when the caller's tag equals the resource's tag**:

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Action": ["ec2:StartInstances", "ec2:StopInstances"],
    "Resource": "*",
    "Condition": {
      "StringEquals": { "aws:ResourceTag/project": "${aws:PrincipalTag/project}" }
    }
  }]
}
```

At request time IAM looks up two values:

- `aws:PrincipalTag/project` is the tag on the **caller**, meaning the IAM user, the role, or a **session tag** passed in at federation;
- `aws:ResourceTag/project` is the tag on the **resource** being touched.

If both say `heart`, the request is allowed. A new project, `lightning`, needs only a role tagged `project=lightning`. The policy stays as it is. Two more keys close the loop:

- `aws:RequestTag/<key>` checks the tags being *set* in the request, so you can force every new instance to carry the creator's project tag;
- `aws:TagKeys` limits which tag keys a request may use.

**Policy variables also solve the simpler "one policy, one folder per user" case.** `${aws:username}` is a **policy variable**: IAM replaces it with the caller's IAM user name when the request is evaluated. One policy attached to a *group* can therefore give each member only their own S3 prefix:

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Action": ["s3:GetObject", "s3:PutObject"],
    "Resource": "arn:aws:s3:::acme-home/${aws:username}/*"
  }]
}
```

Alice gets `acme-home/alice/*` and Bob gets `acme-home/bob/*`, with no per-user policy. Three catches. The `Version` must be `2012-10-17` or later, or `${aws:username}` is treated as a literal string. A variable works in the `Resource` element (after the fifth colon of the ARN) and in string or ARN condition operators. And `aws:username` exists only for **IAM users**: for assumed roles, federated users and the root user it is *not present*, so use `${aws:PrincipalTag/...}` or `${aws:userid}` for those.

**The trade-off.** ABAC is only as safe as your tags. If a developer can retag a resource, or tag their own role, they can grant themselves access. Real ABAC setups therefore deny `iam:TagRole`, `ec2:CreateTags` and similar actions except where a tag must be set at creation. With a SAML or OIDC identity provider, the tags can come from the corporate directory (department, cost centre) as session tags, so HR attributes drive AWS permissions.

![ABAC: principal tags and resource tags are matched to grant permissions, so one policy covers many projects](https://docs.aws.amazon.com/IAM/latest/UserGuide/images/tutorial-abac-concept-23.png)
*Figure: ABAC compares the tag on the caller with the tag on the resource. Source: [IAM User Guide: What is ABAC for AWS?](https://docs.aws.amazon.com/IAM/latest/UserGuide/introduction_attribute-based-access-control.html)*

## Mechanism 2: IAM Access Analyzer, finding access you didn't mean to give

An **analyzer** is created for a **zone of trust**, which is either your account or your whole organization. It reads the resource-based policies of supported resources and uses logic-based reasoning to prove whether any principal *outside* the zone can reach them. Each such path becomes a **finding**. Supported resources include S3 buckets, IAM roles (their trust policies), KMS keys, Lambda functions, SQS queues, SNS topics, Secrets Manager secrets, EBS and RDS snapshots, ECR repositories, EFS file systems and DynamoDB tables.

Things to know:

- **External access analysis is Regional.** It analyzes only resources in the Region where the analyzer exists, so you create one in **every Region** you use.
- A changed policy is normally re-analyzed within about **30 minutes**, and everything is re-scanned periodically.
- Other analyzer types do different jobs. **Unused access** finds unused roles, access keys, passwords and permissions; it is paid and not Region-specific. **Internal access** shows which principals inside the org can reach critical resources. Access Analyzer can also **validate** policy grammar, run **custom policy checks** ("does this change grant new access?") and **generate** a least-privilege policy from CloudTrail activity.

## Mechanism 3: AWS RAM, sharing what has no resource policy

A bucket can be shared with a bucket policy. A **subnet** or a **Transit Gateway** has no resource policy at all. **AWS Resource Access Manager (RAM)** fills that gap. The owner creates a **resource share** containing resources, principals (accounts, an OU, the whole organization, or for some types specific IAM roles and users) and a **managed permission** that caps what the consumers may do.

```mermaid
flowchart LR
  subgraph NET["Networking account - owner"]
    VPC["VPC + route tables + NAT"]
    SN["Subnet app-a"]
  end
  RS["RAM resource share"]
  subgraph APP["App account - consumer"]
    EC2["Its own EC2 and RDS"]
  end
  SN --> RS
  RS -->|"shared with OU, no invitation"| APP
  EC2 -->|"launched into"| SN
```

This is the **shared VPC** pattern. The networking team keeps control of routing and NAT, while each app team owns, and pays for, the instances it launches into the shared subnet. Behaviour worth memorising:

- After you **enable sharing with AWS Organizations**, shares inside the org need **no invitation**. A share with an account outside the org sends an invitation, which must be accepted.
- The owner **keeps full ownership**. The consumer's own IAM policies and SCPs **still apply** on top.
- RAM itself is **free**. You pay only for the resources used.
- Global resources are shared from the home Region `us-east-1`.

## Mechanism 4: the Organizations policy family

[[aws-008-organizations-scps-rcps|SCPs and RCPs]] are **authorization policies**: they set the maximum permissions for identities (SCP) or resources (RCP), and they **do not affect the management account**. Organizations also has **declarative policies**, which *configure* services instead of capping permissions, and these **do apply to the management account**:

| Need | Policy type |
|---|---|
| Same tag keys and allowed values everywhere | **Tag policy** |
| Every account backs up tagged resources | **Backup policy** |
| Stop AWS AI services storing or using your content | **AI services opt-out policy** |
| Enforce EC2 settings such as IMDSv2 org-wide | **Declarative policy for EC2** |
| Enforce S3 Block Public Access org-wide | **S3 policy** |

All of them require the organization to have **all features** enabled.

**On the exam**, older material calls tag, backup and AI opt-out policies **"management policies"**. **As of 2026**, AWS groups them under the **Declarative** category, together with the declarative policy for EC2. Treat the two names as the same family.

## Mechanism 5: housekeeping tools for credentials

- **Password policy.** The default is a minimum length of 8, three of four character types, and passwords that never expire. You can set a minimum length of 6 to 128, expiry between 1 and 1,095 days, and prevent reuse of the last 1 to 24 passwords. It does **not** apply to the root user or to access keys. It **cannot lock a user out** after failed sign-ins; AWS's answer to that is MFA.
- **Credential report.** One **CSV** covering every IAM user: password last used and last changed, access keys active, last rotated and last used, and MFA status. It can be regenerated at most once every **4 hours**.
- **Last accessed information.** For one user, role, group or policy, it shows which services and actions were used and when. Use it to strip unused permissions.

## Bonus: authentication at the load balancer

To put a login in front of a web app *without changing the app*, add an `authenticate-cognito` or `authenticate-oidc` action to an **Application Load Balancer** listener rule. A Cognito user pool can federate Google, SAML or OIDC identity providers. The ALB keeps a session cookie and passes the user's claims to the targets in `x-amzn-oidc-*` headers. These actions work **only on HTTPS listeners**. Cognito itself is covered in [[aws-074-cognito]].

![Numbered flow of an ALB authenticating users against an identity provider's auth, token and user-info endpoints](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/images/alb-user-auth-flow.png)
*Figure: ALB user authentication with an OIDC identity provider. Source: [Elastic Load Balancing guide: Authenticate users using an Application Load Balancer](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/listener-authenticate-users.html)*

## Worked scenario

An auditor wants three answers by Friday.

1. *Which users have keys older than 90 days or no MFA?* Run `aws iam generate-credential-report`, then `aws iam get-credential-report`, and filter the CSV on `access_key_1_last_rotated` and `mfa_active`.
2. *Is anything shared outside the org?* Create an organization-zone analyzer in each Region you use with `aws accessanalyzer create-analyzer --type ORGANIZATION`, then review the findings.
3. *Can project teams stop touching each other's instances?* Use the ABAC policy above and deny tag changes. New projects then need only a tagged role.

## Exam tips & traps

- **"New resources are created daily, avoid editing policies" or "permissions based on department or project"** → **ABAC** with `aws:PrincipalTag` and `aws:ResourceTag`. One policy per job function is the RBAC wrong answer.
- **"One policy, each user reaches only their own S3 folder"** → a group policy with the variable `${aws:username}` in the `Resource` ARN. It works only for IAM users and needs `Version` 2012-10-17.
- **"Find resources shared with external accounts" or "public buckets across the org"** → **IAM Access Analyzer**. The trap is assuming one analyzer covers all Regions: external access analysis is **per Region**.
- **"Central networking account shares subnets or a Transit Gateway"** → **AWS RAM**. A resource-based policy on a subnet does not exist.
- **"Standardize tag values across accounts"** → **tag policy**. An SCP can block untagged creation but does not standardize values. Remember that declarative policies **do** apply to the management account; SCPs and RCPs don't.
- **"Auditor needs MFA status and key age for all users"** → **credential report** (CSV, at most every 4 hours). **"Remove permissions nobody uses"** → **last accessed information** or Access Analyzer unused access.
- **"Lock users out after N failed logins"** → not possible with the password policy. Use **MFA**.
- **"Authenticate users via Google or a corporate IdP with no code changes"** → ALB `authenticate-cognito` on an **HTTPS** listener.
- Numbers: password length 6–128 (default 8), expiry 1–1,095 days, reuse history 1–24.
