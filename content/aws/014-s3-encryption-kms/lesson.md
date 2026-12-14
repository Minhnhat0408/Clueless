---
id: aws-014-s3-encryption-kms
domain: aws
title: "S3 Encryption & KMS"
order: 14
section: "Simple Storage Service (S3)"
sources:
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/serv-side-encryption.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/default-bucket-encryption.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/UsingServerSideEncryption.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/UsingKMSEncryption.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/UsingDSSEncryption.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/ServerSideEncryptionCustomerKeys.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/default-s3-c-encryption-setting-faq.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/bucket-key.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpuoverview.html
  - https://docs.aws.amazon.com/kms/latest/developerguide/concepts.html
  - https://docs.aws.amazon.com/kms/latest/developerguide/data-keys.html
  - https://docs.aws.amazon.com/kms/latest/developerguide/rotate-keys.html
  - https://docs.aws.amazon.com/kms/latest/APIReference/API_Encrypt.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/specifying-s3-c-encryption.html
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_elements_condition_operators.html
preQuestions:
  - "Your account has full `s3:*` permissions on a bucket, but `GetObject` on one object returns Access Denied. The object is encrypted with SSE-KMS. Which permission are you most likely missing, and on which resource?"
  - "A bucket serves millions of SSE-KMS reads per hour, and the KMS bill is now larger than the S3 storage bill. Is the fix to switch to SSE-S3, or is there a way to keep KMS?"
---
# S3 Encryption & KMS

## The problem: "encrypted" is not one requirement

Every S3 bucket encrypts new objects by default, so the exam rarely asks *whether* to encrypt. It asks *which* option fits a requirement such as:

- "prove who decrypted this";
- "storage admins must not read contents";
- "we hold the keys";
- "two layers are required by regulation";
- "AWS must never see plaintext".

Each requirement points at a different mechanism. Encryption **in transit** (TLS) is a separate problem, enforced with a bucket policy on `aws:SecureTransport` ([[aws-013-s3-security]]). This lesson is about encryption **at rest**.

## The mechanism: who holds which key

**SSE-S3 (header `AES256`).** S3 encrypts each object with a **unique key**, then encrypts that key with a root key that S3 manages and **rotates regularly**. The cipher is AES-256-GCM. KMS is never involved. The consequences:

- no key policy;
- no CloudTrail record of key use;
- anyone with `s3:GetObject` can read the data.

**Envelope encryption.** Before SSE-KMS, you need this pattern. A **KMS key** lives inside KMS hardware security modules and cannot be downloaded. KMS can encrypt only up to **4 KB** directly. So KMS generates a **data key**, returns it in plaintext and encrypted form, and the data key encrypts the bulk data. The plaintext copy is discarded. The encrypted copy is stored beside the object, and reading it back means asking KMS to decrypt it.

```mermaid
sequenceDiagram
  participant C as Client
  participant S as S3
  participant K as KMS
  C->>S: PutObject, SSE-KMS, key ARN
  S->>K: GenerateDataKey, needs kms:GenerateDataKey
  K-->>S: plaintext data key + encrypted data key
  Note over S: encrypt object, discard plaintext key, store encrypted key with object
  C->>S: GetObject
  S->>K: Decrypt the stored data key, needs kms:Decrypt
  Note over K: key policy and IAM checked, call logged in CloudTrail
  K-->>S: plaintext data key
  S-->>C: decrypted object
```

**SSE-KMS (header `aws:kms`).** This is the same envelope with a key you can govern. Two consequences drive most exam answers:

1. **Role separation.** Reading needs `s3:GetObject` **and** `kms:Decrypt` on the key. An S3 administrator who is not allowed in the **key policy** gets Access Denied, which is how you separate "manages storage" from "may see contents".
2. **Audit.** Every `GenerateDataKey` and `Decrypt` call is a KMS API call recorded in CloudTrail.

A classic trap: **multipart upload** to an SSE-KMS bucket needs **`kms:Decrypt` as well as `kms:GenerateDataKey`**, even though it is a write. S3 must decrypt the parts' data keys to assemble the object, so an uploader with only `GenerateDataKey` sees large uploads fail while small single-PUT uploads succeed.

The KMS key must be in the **same Region** as the bucket. There are three key types:

| | Customer managed key | AWS managed key `aws/s3` | AWS owned key |
|---|---|---|---|
| Key policy | **You edit it** | View only | Not visible |
| Rotation | Optional, you choose | **Mandatory, yearly** | AWS decides |
| Cross-account use | **Yes**, via key policy | **No** | n/a |
| Cost | Monthly fee + per request | Per request only | Free |

`aws/s3` works only when the uploading and reading principals are in the **same account**. Sharing encrypted objects with another account requires a **customer managed key** whose policy allows that account.

**DSSE-KMS (header `aws:kms:dsse`).** Dual-layer encryption. Layer 1 is a KMS-generated data key, as in SSE-KMS. Layer 2 re-encrypts the result with a **separate AES-256 key managed by S3**. It exists for regulations that demand multi-layer encryption. It adds latency and cost, the key must be in the same Region, and it does **not** support Bucket Keys.

**SSE-C.** You send your own 256-bit key in headers on **every** `PUT` and `GET`, over **HTTPS only**. S3 encrypts, keeps only a salted HMAC of the key to verify later requests, and **discards the key**. Lose the key and the object is unrecoverable. AWS services cannot read the data natively, and the console cannot use SSE-C at all.

**Client-side encryption (CSE).** You encrypt before upload, so S3 only ever sees ciphertext. AWS can never read your data, which also means no AWS analytics service can process it.

## Consequences: the KMS bill, and S3 Bucket Keys

With plain SSE-KMS, each object operation calls KMS. Millions of requests mean millions of KMS calls, which costs money and can hit KMS request-rate quotas. **S3 Bucket Keys** change this. S3 asks KMS for a short-lived **bucket-level key**, keeps it in S3 for a limited time, and derives a unique data key for each object from it locally. AWS cites up to **99% fewer KMS requests**. Trade-offs:

- The encryption context becomes the **bucket ARN**, not the object ARN. Key policies that condition on object ARNs break, so update them first.
- CloudTrail shows fewer KMS events, logged against the bucket ARN. The key is still fetched at least once per requester, so each requester's access is still recorded.
- **The key policy is not re-checked on every request.** Requests served from the cached bucket-level key make no KMS call and do not validate access against the KMS key policy. AWS describes the bucket-level key as short-lived but does not state a duration.
- Bucket Keys work **only with SSE-KMS**. They apply to **new objects**; existing objects need a `CopyObject` to use one.

![AWS KMS key produces an S3 Bucket Key inside Amazon S3, which generates the data keys for objects in the bucket](https://docs.aws.amazon.com/AmazonS3/latest/userguide/images/S3-Bucket-Keys.png)
*Figure: with an S3 Bucket Key, KMS is called once for the bucket-level key and S3 derives the object data keys itself. Source: [Amazon S3 User Guide: Reducing the cost of SSE-KMS with S3 Bucket Keys](https://docs.aws.amazon.com/AmazonS3/latest/userguide/bucket-key.html)*

## Exam era vs 2026

- **On older exams** objects could be unencrypted by default. **Since 5 January 2023**, SSE-S3 has been the base level of encryption for every new upload, at no extra cost.
- **AWS managed key rotation** changed from every 3 years to **every year** in May 2022.
- **DSSE-KMS** is newer than most courses, which list only SSE-S3, SSE-KMS and SSE-C.
- **As of April 2026**, **SSE-C is disabled by default** on new general purpose buckets, and on existing buckets in accounts with no SSE-C objects. To use it, set `BlockedEncryptionTypes` to `NONE` with `PutBucketEncryption`; otherwise SSE-C writes fail with 403. Exam answers that choose SSE-C for "we must hold the keys" are still correct in the exam's world.

## When to use which

- Simplest, free, no audit needs → **SSE-S3**, which is already the default.
- Audit trail, separation of duties, controlled rotation, cross-account sharing → **SSE-KMS with a customer managed key**, plus **Bucket Keys** for heavy traffic.
- A regulation explicitly requiring two layers → **DSSE-KMS**.
- Keys must never be stored by AWS → **SSE-C**, or **CSE** if AWS must never see plaintext.
- Keys must sit in single-tenant hardware that you control → KMS with a [[aws-093-cloudhsm|CloudHSM]] custom key store.

## Worked scenario: enforce one KMS key bucket-wide

Default encryption on the bucket covers uploads that send no encryption header. Two Deny statements in the bucket policy reject uploads that ask for a different encryption type, or for SSE-KMS with a different key, such as a key in the uploader's own account:

```json
[
  {
    "Sid": "RequireKmsOnPut",
    "Effect": "Deny",
    "Principal": "*",
    "Action": "s3:PutObject",
    "Resource": "arn:aws:s3:::acme-finance/*",
    "Condition": { "StringNotEqualsIfExists": { "s3:x-amz-server-side-encryption": "aws:kms" } }
  },
  {
    "Sid": "RequireOurKey",
    "Effect": "Deny",
    "Principal": "*",
    "Action": "s3:PutObject",
    "Resource": "arn:aws:s3:::acme-finance/*",
    "Condition": { "StringNotEqualsIfExists": {
      "s3:x-amz-server-side-encryption-aws-kms-key-id": "arn:aws:kms:ap-northeast-1:111122223333:key/EXAMPLE" } }
  }
]
```

The key condition must use the full key ARN; an alias does not match.

```bash
aws s3api put-bucket-encryption --bucket acme-finance \
  --server-side-encryption-configuration '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"aws:kms","KMSMasterKeyID":"arn:aws:kms:ap-northeast-1:111122223333:key/EXAMPLE"},"BucketKeyEnabled":true}]}'
```

Both statements use `StringNotEqualsIfExists` on purpose. In IAM, a plain negated operator such as `StringNotEquals` evaluates to *true* when the key is absent from the request, so it would also deny every upload that sends no encryption header. With `IfExists`, header-less uploads fall through to the bucket default (SSE-KMS with this key), and only uploads that ask for something else are denied. Changing default encryption **does not touch existing objects**. To re-encrypt them, generate an **S3 Inventory** list and run an **S3 Batch Operations** copy job.

## Exam tips & traps

- **"Audit key usage" or "S3 admins must not read data"** → **SSE-KMS with a customer managed key**. SSE-S3 is the classic wrong answer because it has no key policy and no KMS audit trail.
- **"Share KMS-encrypted objects with another account"** → **customer managed key** with a key policy for that account. `aws/s3` can't do it.
- **"KMS costs or throttling on a busy bucket"** → **S3 Bucket Keys**, up to 99% fewer KMS calls. They are not supported for DSSE-KMS.
- **"Two layers of encryption required"** → **DSSE-KMS**. **"AWS must never see plaintext"** → **client-side encryption**.
- **"We supply and keep the keys"** → **SSE-C**. It needs HTTPS, the key on every request, and is off by default since April 2026.
- **"Encrypt the millions of objects already stored"** → **S3 Inventory + Batch Operations copy**. Changing default encryption is not retroactive.
- Numbers: KMS encrypts at most 4 KB directly; AWS managed keys rotate yearly; default SSE-S3 since 5 January 2023.
