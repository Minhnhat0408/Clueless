---
id: aws-019-s3-advanced-features
domain: aws
title: "S3 Advanced Features: Presigned URLs, Events, Access Points & More"
order: 19
section: "Simple Storage Service (S3)"
sources:
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/ShareObjectPreSignedURL.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/EventNotifications.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/access-points.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/access-points-policies.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/access-points-restrictions-limitations-naming-rules.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/MultiRegionAccessPointRequests.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/MultiRegionAccessPoints.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/selecting-content-from-objects.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/amazons3-ol-change.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/ServerLogs.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/WebsiteEndpoints.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/WebsiteAccessPermissionsReqd.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/website-hosting-custom-domain-walkthrough.html
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/private-content-restricting-access-to-s3.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/cors.html
  - https://docs.aws.amazon.com/AmazonS3/latest/userguide/RequesterPaysBuckets.html
preQuestions:
  - "A backend on EC2 uses its instance role to generate a presigned download URL with a 7-day expiry. Will a partner still be able to use the URL on day 3?"
  - "A Lambda function runs on every ObjectCreated event in a bucket and writes a thumbnail back into the same bucket and prefix. What happens after the first upload?"
---
# S3 Advanced Features: Presigned URLs, Events, Access Points & More

This lesson covers S3 features that appear in exam scenarios: temporary access, reacting to changes, access for many consumers, websites and browsers, and who pays for downloads. It ends with three features AWS has since made legacy or changed.

## Presigned URLs

### The problem

A user without AWS credentials must download one private invoice, or a mobile app must upload a 2 GB video, without a public bucket or proxying gigabytes through your backend.

### The mechanism

A **presigned URL** is an ordinary S3 URL with a **Signature Version 4 signature** and an expiry in its query string. Someone who *does* have permission computes the signature with their own credentials, for one operation (`GetObject` or `PutObject`) on one key. Whoever holds the URL can perform that operation. It is a **bearer token**: anyone with the URL can use it.

```mermaid
sequenceDiagram
    participant C as Client app
    participant B as Backend with IAM role
    participant S as S3
    C->>B: request an upload slot
    B->>B: sign PutObject for key uploads/123 with own credentials and expiry
    B-->>C: presigned URL
    C->>S: HTTP PUT file directly to the URL
    S->>S: verify signature, expiry and the signer's current permissions
    S-->>C: 200 OK or 403
```

The key point: S3 evaluates the request **as the signer, at the time of use**. Three consequences follow.

- If the signer loses the permission, or their credentials are deactivated, the URL stops working **before** it expires.
- The maximum lifetime depends on how the URL was signed:
  - the S3 console allows **1 minute to 12 hours**;
  - the CLI and SDKs allow up to **7 days**, with IAM user long-term credentials;
  - with **temporary credentials** (an EC2 instance role, a Lambda role, STS), the URL **dies when the session does**, whatever expiry you requested.
- A presigned PUT to an existing key **replaces** that object.

Bucket policy conditions such as `s3:signatureAge` can constrain presigned use further.

## Event notifications

S3 can publish an event when objects are created or removed, restores complete, replication or lifecycle actions happen, and more. You can filter by prefix and suffix. There are **four destinations**:

| Destination | Use it for |
|---|---|
| **Lambda** | Run code per object: resize, scan, index |
| **SQS** (standard) | Buffer work so consumers pull at their own pace and retry |
| **SNS** | Fan out one event to many subscribers |
| **EventBridge** | Rich filtering and routing to many targets, including **SQS FIFO**, which plain notifications can't target |

Two behaviours shape the design:

- **At-least-once delivery.** An event is typically delivered in seconds, sometimes a minute or more, and **may arrive twice**. Consumers must be idempotent.
- **The recursion trap.** A function triggered by `ObjectCreated` that writes into the same bucket and prefix triggers itself, again and again. Write to a second bucket, or scope the trigger to an `incoming/` prefix that the function never writes to.

## Access points

### The problem

One data-lake bucket serves 40 teams with different prefixes, permissions and network rules. One bucket policy for all of them becomes huge, fragile and hits its size cap.

### The mechanism

An **access point** is a named network endpoint attached to a bucket, with its **own policy**, its own **Block Public Access** settings and optionally a **VPC-only** network origin. Each team gets its own endpoint (or alias) and its own small policy.

```mermaid
flowchart LR
    A["analytics-ap: read-only, prefix analytics/"] --> B[("data-lake bucket")]
    E["etl-ap: VPC-only, read-write, prefix raw/"] --> B
    P["partner-ap: GetObject on shared/"] --> B
```

- A request through an access point must be allowed by **both** the access point policy and the bucket policy. The recommended pattern is to **delegate**: the bucket policy allows any access made through access points owned by your account (the `s3:DataAccessPointAccount` condition), and the access point policies do the real work.
- Access points only support **object operations** (`GetObject`, `PutObject`, …). You can't delete the bucket or configure replication through one.
- The default limit is **10,000 access points per account per Region**, and it can be increased.

## Multi-Region Access Points (MRAP)

An MRAP gives you **one global endpoint** in front of buckets in several Regions. Requests travel over the AWS global network (via **AWS Global Accelerator**) to the **closest active** bucket, instead of across the public internet. MRAP **does not replicate data**: you set up [[aws-017-s3-lifecycle-replication|Cross-Region Replication]] between the buckets, usually two-way. In an active-passive setup, **failover controls** shift traffic away from a Region **within minutes**. Requests must be signed with **SigV4A**, which current SDKs handle for you.

![A Multi-Region Access Point in an active-passive setup: failover controls shift traffic between an active and a passive Region bucket kept in sync by two-way replication](https://docs.aws.amazon.com/AmazonS3/latest/userguide/images/MultiRegionAccessPointsFailover.png)
*Figure: MRAP failover controls with bidirectional Cross-Region Replication. Source: [Amazon S3 User Guide: Multi-Region Access Points](https://docs.aws.amazon.com/AmazonS3/latest/userguide/MultiRegionAccessPoints.html)*

## Static websites, CORS and Requester Pays

### Static website hosting

Turn on website hosting and S3 serves the bucket at a separate **website endpoint**, `http://<bucket>.s3-website-<region>.amazonaws.com`. It is not the normal **REST endpoint**:

| | REST endpoint | Website endpoint |
|---|---|---|
| Content | public or private | **public-read only** |
| Requests | every S3 operation | `GET` and `HEAD` on objects |
| Request for `/` | lists keys | returns the **index document** |
| Errors and redirects | XML errors | HTML error document, redirects |
| HTTPS | yes | **no, HTTP only** |

Visitors get **403 Access Denied** unless all three are true: hosting is enabled, Block Public Access is off (bucket *and* account), and a bucket policy grants `s3:GetObject` to everyone. For a custom domain in Route 53, the **bucket name must equal the domain** (`example.com`) so that an **alias record** can point at the website endpoint.

For **HTTPS**, a certificate on your own domain, or a bucket that must stay private, put **CloudFront** in front. The private pattern is **origin access control (OAC)** with the bucket's **REST endpoint** as the origin: BPA stays on and only CloudFront can read. OAC can't be used with a website endpoint, which CloudFront treats as a plain custom origin. An SSE-KMS bucket must use the OAC pattern, because anonymous visitors can't call KMS.

### CORS

A browser enforces the **same-origin policy**: JavaScript loaded from `https://app.example.com` can't read responses from a different origin (scheme, host and port), such as a bucket endpoint, unless that origin opts in. **Cross-origin resource sharing (CORS)** is the opt-in. You add a CORS configuration to the **bucket being called**, listing `AllowedOrigins`, `AllowedMethods` and `AllowedHeaders`. S3 answers the browser's **preflight** `OPTIONS` request with the first matching rule. CORS grants no permission by itself: bucket policies and ACLs still apply. Exam signal: "the page loads, but the browser blocks fonts or API calls to the other bucket" → CORS on the other bucket.

### Requester Pays

On a **Requester Pays** bucket the requester, not the owner, pays for **requests and downloads**. The owner still pays for storage. Every request must be **authenticated**, so anonymous access is impossible, and must carry `x-amz-request-payer: requester` (CLI `--request-payer requester`). Without it S3 returns 403. A Requester Pays bucket also can't serve a website endpoint. Use it to share a large dataset with other AWS accounts without paying their egress.

For organization-wide usage and cost insight, use **S3 Storage Lens**. For a daily or weekly CSV or Parquet list of objects and their metadata, use **S3 Inventory**.

## Legacy and changed features

- **S3 Select**
  - **On the exam:** S3 Select runs a subset of SQL on **one** CSV, JSON or Parquet object and returns only matching rows. For SQL over **many** objects, the answer is [[aws-102-athena-redshift|Athena]].
  - **As of 2026:** it is closed to new customers. AWS points to Athena or other query engines instead.
- **S3 Object Lambda**
  - **On the exam:** an Object Lambda access point sits on top of a normal access point and runs your Lambda function on `GET`, `HEAD` and `LIST`. Use it to redact PII or resize images on the way out, without storing a second copy.
  - **As of 7 November 2025:** it is available only to existing customers and selected partners. AWS suggests invoking Lambda directly instead (function URLs, API Gateway or CloudFront).
- **Server access logging**
  - Server access logs are per-request records, delivered **best-effort** within a few hours. For a complete audit trail, use **CloudTrail data events**.
  - **On the exam:** logs go to a bucket in the **same account and Region**.
  - **As of 2026:** they can also go to **CloudWatch Logs**. That path is structured, KMS-encryptable, and can aggregate across accounts and Regions.

## Worked scenario: direct-to-S3 uploads with processing

Users of a photo app upload directly to S3 without AWS credentials, each upload must be thumbnailed, and bursts of 10,000 uploads a minute must not be lost.

1. The backend (with an IAM role) signs a 15-minute `PutObject` URL for `incoming/<user>/<uuid>.jpg` and returns it to the app.
2. The app sends an HTTP `PUT` straight to S3.
3. The bucket sends `s3:ObjectCreated:*` events with prefix `incoming/` to an **SQS queue**.
4. A Lambda function polls the queue in batches, writes thumbnails to `thumbs/`, and skips any key it has already processed.

```python
url = s3.generate_presigned_url(
    "put_object",
    Params={"Bucket": "photos", "Key": f"incoming/{user}/{uuid}.jpg",
            "ContentType": "image/jpeg"},
    ExpiresIn=900,
)
# illustrative: https://photos.s3.amazonaws.com/incoming/u42/9f1c.jpg?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Expires=900&X-Amz-Signature=...
```

Writing to `thumbs/` doesn't re-trigger the `incoming/` filter, SQS absorbs the burst, and idempotent processing handles duplicate events.

## Exam tips & traps

- **Presigned URLs:**
  - "Unauthenticated user downloads/uploads **one private object temporarily**" → **presigned URL**, not a public bucket or a new IAM user.
  - **Trap:** a URL signed with a **role** can't outlive the role session, whatever the expiry says.
  - **Numbers:** **12 h** maximum from the console, **7 days** from the CLI or SDK.
- **Event notifications:**
  - "One upload notifies **several** systems" → S3 to **SNS** to several SQS queues.
  - "**FIFO** destination" → **EventBridge**.
- **Access points:**
  - "**Many teams**, one bucket, separate permissions" → **access points**.
  - "Only from our VPC" → a **VPC-only access point**.
  - Both the access point policy and the bucket policy must allow the request.
- **MRAP:** "single global endpoint, nearest Region, fail over in minutes" → **MRAP**. **Trap:** MRAP needs CRR, because it only routes.
- **Website:** "403 on the website endpoint" → BPA still on or no public-read policy. "HTTPS" or "keep the bucket private" → **CloudFront + OAC** on the REST endpoint. "Browser blocks calls to another bucket" → **CORS** on the called bucket. "Downloaders pay" → **Requester Pays**, never anonymous.
- **S3 Select vs Athena:** S3 Select queries **one object**; Athena queries the **whole dataset**. Server access logs are best-effort, while CloudTrail data events give a complete record.
