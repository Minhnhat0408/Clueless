---
id: aws-013-s3-security
domain: aws
title: "S3 Security: Bucket Policies, ACLs & Block Public Access"
order: 13
section: "Simple Storage Service (S3)"
sources:
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/bucket-policies.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/access-policy-language-overview.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/example-bucket-policies.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/access-control-block-public-access.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/about-object-ownership.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/acl-overview.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/security-best-practices.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/create-bucket-overview.html
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_evaluation-logic-cross-account.html
  - https://aws.amazon.com/blogs/aws/heads-up-amazon-s3-security-changes-are-coming-in-april-of-2023/
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/cloudtrail-logging-s3-info.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/logging-with-S3.html
preQuestions:
  - "A bucket policy says `\"Principal\": \"*\", \"Action\": \"s3:GetObject\"`, yet anonymous users get 403 Access Denied. Name the most likely cause."
  - "Account A's bucket policy allows account B's role to read objects. Account B's role has no S3 permissions in its own IAM policies. Can the role read the objects?"
---
# S3 Security: Bucket Policies, ACLs & Block Public Access

## The problem: many doors to the same data

Every S3 bucket and object is **private by default**: only the owning account can touch it. Real systems need exceptions. A partner account must upload files. A website needs public images. Your whole organization needs read access, but only over HTTPS. S3 offers several overlapping mechanisms for this, and one leaked public bucket can become a headline. The exam tests two things: which mechanism fits which requirement, and how S3 combines them when they disagree.

## The mechanism: four layers

**1. IAM identity-based policies.** These are attached to a user, group or role and answer "what may *this principal* do?". They have no `Principal` element because the principal is implied. Use them for your own people and workloads, often across many buckets.

**2. Bucket policy.** A resource-based policy, written in IAM's JSON language, attached to the bucket. It answers "who may touch *this bucket*?" and **must** name a `Principal`. There is one per bucket, at most **20 KB**. It is the tool for **cross-account** access, **public** access, and rules the bucket must force on everyone, such as HTTPS only, a specific encryption, or a VPC endpoint.

**3. ACLs (access control lists).** The pre-IAM mechanism: an XML grant list on a bucket or on an individual object, with up to **100 grants**. A grantee is an AWS account (by canonical user ID) or a predefined group, **never an IAM user**. The groups are the trap:

- **AllUsers** means anyone on the internet;
- **AuthenticatedUsers** means *any* AWS user in the world, not "users of my account".

**4. Block Public Access (BPA).** A set of switches that **override** the three layers above by rejecting or ignoring anything public.

### How S3 combines them

```mermaid
flowchart TD
  R["Request arrives"] --> BPA{"Public grant blocked by BPA at org, account, bucket or access point?"}
  BPA -->|yes| D1["Denied"]
  BPA -->|no| DENY{"Explicit Deny in any policy?"}
  DENY -->|yes| D2["Denied"]
  DENY -->|no| SAME{"Caller in the bucket owner's account?"}
  SAME -->|yes| U{"IAM policy OR bucket policy allows?"}
  SAME -->|no| B{"Caller's IAM policy AND bucket policy both allow?"}
  U -->|yes| OK["Allowed"]
  B -->|yes| OK
  U -->|no| D3["Denied"]
  B -->|no| D3
```

- **Same account:** the **union** applies. If either the identity policy or the bucket policy allows the action, it is allowed.
- **Cross-account:** AWS evaluates both accounts and allows the request **only if both allow it**. The bucket owner's policy must name account B, *and* account B's admin must give its role `s3:GetObject` on that bucket. One side alone is not enough.
- An **explicit Deny anywhere wins**, as in all [[aws-005-iam-policies-evaluation-logic|IAM evaluation]].

### Bucket vs object ARNs

Bucket-level actions such as `s3:ListBucket` target `arn:aws:s3:::my-bucket`. Object-level actions such as `s3:GetObject` and `s3:PutObject` target `arn:aws:s3:::my-bucket/*`. If you put `ListBucket` on `my-bucket/*`, the policy is valid JSON that matches nothing. That is why real policies list both ARNs.

### Object Ownership: why ACLs are off

Historically, an object uploaded by account B into account A's bucket was **owned by B**, and A could not even read it without an ACL grant. **Object Ownership** is a bucket setting that fixes this:

![Bucket owner enforced: ACLs disabled, bucket owner owns all objects, policies grant access, PUTs with other ACLs are denied](https://docs.aws.amazon.com/AmazonS3/latest/userguide/images/bucket-owner-enforced.png)
*Figure: what the Bucket owner enforced setting does. Source: [Amazon S3 User Guide: Controlling ownership of objects and disabling ACLs](https://docs.aws.amazon.com/AmazonS3/latest/userguide/about-object-ownership.html)*

| Setting | Effect |
|---|---|
| **Bucket owner enforced** (default) | ACLs **disabled**. The bucket owner owns every object. Requests that set an ACL fail, although reading ACLs still works. |
| Bucket owner preferred | ACLs on. The owner takes objects uploaded with the `bucket-owner-full-control` canned ACL. |
| Object writer | ACLs on. The uploader owns the object (legacy). |

### Block Public Access: the four switches

| Setting | What it does |
|---|---|
| `BlockPublicAcls` | **Rejects** new requests that set a public ACL. |
| `IgnorePublicAcls` | **Ignores** existing public ACLs. Uploads that carry one still succeed. |
| `BlockPublicPolicy` | **Rejects** `PutBucketPolicy` if the new policy is public. |
| `RestrictPublicBuckets` | If the policy *is* public, only AWS service principals and the owner's account get in. **All cross-account access is cut**. |

BPA applies at the access point, bucket, account and **organization** level, and S3 enforces the **most restrictive** combination. A bucket owner cannot undo an account-level or org-level block. BPA rewrites nothing: switch it off and a public policy is live again immediately.

**What counts as "public"?** S3 starts by assuming a policy is public and then tries to prove it is not. A policy is non-public only if every grant is pinned to **fixed values**: a specific principal, `aws:SourceVpce`, `aws:SourceVpc`, `aws:PrincipalOrgID`, `aws:SourceAccount`, or an `aws:SourceIp` range no broader than `/8`. A wildcard such as `"aws:SourceVpc": "vpc-*"` makes it public. One public statement makes the **whole policy** public, so with `RestrictPublicBuckets` on, even a correctly named partner account loses access.

## Auditing: who actually read the object?

[[aws-105-cloudtrail|CloudTrail]] records S3 activity in two different streams. **Management events** are control-plane calls on the bucket itself, such as `CreateBucket`, `PutBucketPolicy` or `PutBucketLifecycle`, and CloudTrail records them by default. **Data events** are object-level calls such as `GetObject`, `PutObject` and `DeleteObject`. They are **off by default**, they are **billed** (they are high-volume), and the CloudTrail Event history never shows them. So "CloudTrail is enabled" does not mean "we can see who downloaded the file": you must turn on S3 data events for that bucket (or its access points), and you read them from a trail's log files, not from Event history. The alternative is **S3 server access logs**: no extra charge beyond storing the logs, delivered within a few hours, and they also record lifecycle actions and authentication failures. CloudTrail data events arrive in about 5 minutes, can be limited to a prefix, and add log-file integrity validation. AWS recommends CloudTrail for bucket- and object-level logging.

## Exam era vs 2026

**On the exam**, older questions may assume that new buckets accept ACLs and that BPA must be turned on by hand. **Since April 2023**, every new bucket is created with **BPA on and ACLs disabled** (Bucket owner enforced), whether through the console, API, CLI or CloudFormation. **As of 2026** you can also enforce BPA for a whole organization with an **AWS Organizations S3 policy**. Exam-era questions predate that policy type. Their answer is **account-level BPA in every account plus an SCP that denies `s3:PutAccountPublicAccessBlock`** (and usually `s3:PutBucketPublicAccessBlock`), so member-account admins can't switch it off.

## When to use which

- Your own principals → **IAM policies**.
- Another account, everyone in your org, the public, or a rule every caller must obey → **bucket policy**.
- ACLs → almost never. Keep **Bucket owner enforced**.
- Making sure nothing is ever public → **BPA at account or org level**.
- Public content → serve it through CloudFront with Origin Access Control instead of a public bucket ([[aws-079-securing-cloudfront]]).

## Worked scenario: org-wide read, HTTPS only

All accounts in organization `o-a1b2c3d4e5` must read reports, nobody may use plain HTTP, and no account IDs may be listed:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "OrgRead",
      "Effect": "Allow",
      "Principal": "*",
      "Action": ["s3:GetObject", "s3:ListBucket"],
      "Resource": ["arn:aws:s3:::acme-reports", "arn:aws:s3:::acme-reports/*"],
      "Condition": { "StringEquals": { "aws:PrincipalOrgID": "o-a1b2c3d4e5" } }
    },
    {
      "Sid": "DenyHttp",
      "Effect": "Deny",
      "Principal": "*",
      "Action": "s3:*",
      "Resource": ["arn:aws:s3:::acme-reports", "arn:aws:s3:::acme-reports/*"],
      "Condition": { "Bool": { "aws:SecureTransport": "false" } }
    }
  ]
}
```

Walk through it:

- `"Principal": "*"` is safe here because the fixed `aws:PrincipalOrgID` pins it, so BPA treats the policy as **non-public** and accepts it.
- A new account that joins the org gets access automatically. Its roles still need their own IAM `s3:GetObject` allow, because this is cross-account access.
- The HTTPS rule is a `Deny`, so no `Allow` anywhere can override it.

To *require* a VPC endpoint instead, deny when `aws:SourceVpce` is not your endpoint ID ([[aws-082-vpc-endpoints]]).

## Exam tips & traps

- **"Policy allows public read but users get 403"** → **Block Public Access** at the bucket, account or org level.
- **"Grant another account access"** → bucket policy naming that account **plus** an IAM allow in that account. A bucket policy alone is the classic wrong answer.
- **"All accounts in the organization, without listing IDs"** → `aws:PrincipalOrgID`. Remember the bucket policy is capped at **20 KB**.
- **"Force HTTPS"** → `Deny` when `aws:SecureTransport` is `false`.
- **"Objects uploaded by a partner can't be read by the bucket owner"** → **Object Ownership: Bucket owner enforced**.
- **"Ensure no bucket in any account can ever be public"** → BPA at the **account or organization** level, not bucket by bucket. **On the exam:** account-level BPA in every account + an SCP denying `s3:PutAccountPublicAccessBlock`. **As of 2026:** an Organizations S3 policy does it in one place.
- **Traps:**
  - `AuthenticatedUsers` means all of AWS;
  - ACL grantees can't be IAM users;
  - `s3:ListBucket` needs the bare bucket ARN;
  - ACLs are disabled by default since April 2023.
- **"Who downloaded or deleted objects in this bucket?"** → CloudTrail **data events**, which are **off by default** and billed. Management events alone only show bucket-level calls such as `PutBucketPolicy`.
- **"Which buckets are exposed?"** → IAM Access Analyzer for S3. **"Is there PII inside them?"** → Amazon Macie.
