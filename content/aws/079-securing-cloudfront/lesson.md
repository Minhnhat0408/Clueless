---
id: aws-079-securing-cloudfront
domain: aws
title: "Securing CloudFront: OAC, Custom Headers, Signed URLs & Signed Cookies"
order: 79
section: "Global Content Delivery"
sources:
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/private-content-restricting-access-to-s3.html
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/restrict-access-to-load-balancer.html
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/LocationsOfEdgeServers.html
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/private-content-vpc-origins.html
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/PrivateContent.html
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/private-content-trusted-signers.html
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/private-content-choosing-signed-urls-cookies.html
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/private-content-signed-urls.html
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/private-content-creating-signed-url-custom-policy.html
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/private-content-signed-cookies.html
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/cloudfront-limits.html
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/WhatsNew.html
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/DefaultRootObject.html
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/example-function-add-index.html
preQuestions:
  - "An S3 bucket policy allows the principal `cloudfront.amazonaws.com` to call `s3:GetObject`, with no Condition block. Is only your own distribution able to read the bucket? Who else could?"
  - "A paid video course streams as HLS: one playlist plus hundreds of segment files per lesson. Would you hand each student signed URLs or signed cookies, and why?"
---

# Securing CloudFront: OAC, Custom Headers, Signed URLs & Signed Cookies

## The problem: two doors to lock

Putting CloudFront in front of content doesn't make it private on its own. There are two separate risks.

1. **Bypassing CloudFront.** If the S3 bucket or ALB is reachable directly, users skip your WAF rules, geo restriction and signed-URL checks by calling the origin's own URL.
2. **Anyone with the link.** Even when everything goes through CloudFront, a public behaviour serves every viewer. Paid or personal content needs a per-viewer check.

The first is the **origin side**: make the origin accept requests only from your distribution. The second is the **viewer side**: make CloudFront serve only viewers holding a valid signature. You usually need both.

```mermaid
flowchart LR
    u["Viewer with signed URL or cookie"] --> cf["CloudFront private behaviour checks signature"]
    x["Viewer without signature"] -.->|"403"| cf
    cf -->|"OAC: SigV4-signed request"| s3["Private S3 bucket"]
    cf -->|"secret header, prefix-list SG"| alb["ALB"]
    d["Direct request to S3 or ALB"] -.->|"denied"| s3
    d -.->|"denied"| alb
```

## Origin side, S3: origin access control

With **origin access control (OAC)**, CloudFront **signs every request to S3 with SigV4**, AWS's request-signing protocol, as the service principal `cloudfront.amazonaws.com`. The bucket stays private, with Block Public Access on. Its **bucket policy** allows that principal, **on the condition that `AWS:SourceArn` equals your distribution's ARN**.

```json
{
  "Effect": "Allow",
  "Principal": { "Service": "cloudfront.amazonaws.com" },
  "Action": "s3:GetObject",
  "Resource": "arn:aws:s3:::course-media/*",
  "Condition": { "StringEquals": {
    "AWS:SourceArn": "arn:aws:cloudfront::111122223333:distribution/E2EXAMPLE" } }
}
```

The condition is the important part. The principal is the whole CloudFront service, so without the condition **any distribution, in any AWS account**, could be pointed at your bucket. That answers the first pre-question.

Mechanics that catch people out:

- **SSE-KMS objects.** S3 needs to decrypt them for CloudFront. The **KMS key policy** must also allow `cloudfront.amazonaws.com` to `kms:Decrypt` (plus `Encrypt` and `GenerateDataKey*` for uploads), with the same `SourceArn` condition. Without it, the bucket policy alone yields access-denied errors.
- **Writes.** OAC supports `PUT` and `DELETE` through CloudFront, provided the bucket policy grants them.
- **HTTPS.** With "Sign requests (recommended)", traffic from CloudFront to S3 always uses HTTPS.
- **Object Ownership** must be *Bucket owner enforced*, the default, or *Bucket owner preferred*.
- **Website endpoints are out.** A bucket configured as a website endpoint is a custom origin, so OAC (and OAI) can't be used. To keep it private, switch to the REST endpoint ([[aws-076-cloudfront-architecture-origins|origin types]]).
- **The catch of switching: no automatic `index.html` in folders.** An S3 website endpoint returns its index document for every folder (`/docs/` serves `docs/index.html`). The REST endpoint plus OAC doesn't. CloudFront's **default root object** (such as `index.html`) applies **only to the root URL** `/`, not to subdirectories such as `/docs/`, so a request for `/docs/` looks for an object literally named `docs/` and fails (403 or 404). The usual fix is a **CloudFront Function** on the viewer-request event that appends `index.html` to URIs ending in `/` or with no file name ([[aws-077-cloudfront-caching-edge-compute|edge compute]]). The default root object is still worth setting, because it makes `/` serve that file. Pointing it at a path such as `docs/index.html` instead only fixes that one folder, and then `/` no longer serves the site's home page.

**Exam era vs now.**

- On the exam, you will still see **origin access identity (OAI)**: a special CloudFront identity named as the principal in the bucket policy. AWS now recommends OAC, available since August 2022, and documents a migration path.
- OAI doesn't support **SSE-KMS**, `PUT`/`DELETE`, or S3 in **opt-in Regions launched after December 2022**, or needs workarounds for them. Any stem with one of those features points to OAC.
- As of 2026, OAC also protects Lambda function URL and MediaPackage v2 origins (added April 2024).

## Origin side, custom origins: header, prefix list, or VPC origin

An internet-facing ALB can't verify SigV4 from CloudFront, so you layer two checks:

1. **Network:** the ALB's security group allows inbound traffic only from the **CloudFront managed prefix list**, `com.amazonaws.global.cloudfront.origin-facing`. AWS keeps it current, so you never maintain IP ranges.
2. **Application:** CloudFront adds a **secret custom origin header**, such as `X-Origin-Verify: 7f3a…`. An ALB listener rule forwards only requests that carry it, and the default rule returns a fixed 403.

The prefix list alone isn't enough, because **every** CloudFront distribution, including an attacker's, sends from those IP ranges. The header proves the request came from *your* distribution. Keep the value secret, rotate it, and use HTTPS so it can't be sniffed.

The cleaner option today is **VPC origins** (since November 2024). The ALB or EC2 instance sits in a private subnet with no public endpoint at all, so there is nothing to bypass.

## Viewer side: signed URLs and signed cookies

Mark a cache behaviour as **Restrict viewer access** and attach one or more **trusted key groups**:

- You upload the **public key** of an RSA 2048 or ECDSA 256 key pair to CloudFront.
- Your application keeps the **private key** and signs.
- The quotas page allows 5 public keys per key group and 4 key groups per cache behaviour.

The legacy alternative, **CloudFront key pairs** owned by the **root user** (at most 2 active per account), is discouraged. Key groups can be managed through IAM and the API.

Request flow:

1. The user logs in to your app, and the app checks entitlement.
2. The app signs a **policy** with the private key and returns it as a **signed URL** (query parameters `Expires` or `Policy`, `Signature`, `Key-Pair-Id`) or as **signed cookies** (`CloudFront-Expires` or `CloudFront-Policy`, `CloudFront-Signature`, `CloudFront-Key-Pair-Id`).
3. CloudFront verifies the signature with the public key, then checks the policy. A failed check gets a **403**. On success, it serves from the cache or the origin as usual.

**Canned vs custom policy.** A **canned** policy holds only an expiry time and gives short URLs. A **custom** policy adds an optional **start time**, an optional **source IP range** (IPv4 CIDR only, so turn off IPv6 on that distribution) and **wildcards** in the resource, so one policy can cover many files.

**URL vs cookie:**

- **Signed URL**: one file, or clients that can't handle cookies, such as a download link in an email.
- **Signed cookies**: many files, with **URLs left unchanged**, such as HLS or DASH video segments or a members' area. That answers the second pre-question: a signed URL per segment would mean rewriting the playlist, while one set of cookies with a wildcard custom policy covers every segment.
- If a request carries both, **the signed URL wins**.

**Details:**

- CloudFront checks the expiry **when the request arrives**. A large download that started before expiry finishes, but a resumed or range request after expiry fails.
- `OPTIONS` requests don't need a signature, so CORS preflights succeed.
- If your normal URLs already use query parameters named `Expires`, `Policy`, `Signature`, `Key-Pair-Id` or `Hash-Algorithm`, you can't use signed URLs or cookies at all.
- Private content is **per behaviour**, and behaviours match first-come. Put `/premium/*` above any broader public pattern.

Compare **S3 presigned URLs** ([[aws-019-s3-advanced-features|S3 advanced features]]): those are signed with IAM credentials and go straight to S3, with no edge cache, no IP condition and no wildcard.

## Worked scenario: an online course platform

- **Origin:** a private S3 bucket using SSE-KMS, reached through OAC. The bucket policy is the JSON above. The KMS key policy allows `cloudfront.amazonaws.com` with the same `SourceArn`.
- **Behaviours:**
  - `/video/*`: restrict viewer access with key group `kg-course`;
  - `/downloads/*`: restrict viewer access;
  - default `*`: public marketing pages.
- **On login**, the app sets signed cookies with a custom policy:

```json
{ "Statement": [ { "Resource": "https://learn.example.com/video/course-42/*",
  "Condition": {
    "DateLessThan": { "AWS:EpochTime": 1830297600 },
    "IpAddress": { "AWS:SourceIp": "203.0.113.0/24" } } } ] }
```

- **For the PDF workbook**, the app emails a signed URL with a canned policy that expires in 24 hours.
- **What an attacker sees:**
  - The S3 URL directly returns AccessDenied: there's no public access, and the request is unsigned.
  - `/video/...` without cookies returns 403 from CloudFront.
  - Another student's cookies from a different IP range also get a 403.

## Exam tips & traps

- **Stem keywords.**
  - "Access S3 content only through CloudFront": **OAC** + bucket policy with `AWS:SourceArn`, bucket private.
  - "SSE-KMS objects through CloudFront": **OAC** (not OAI) + a KMS key policy statement.
  - "ALB reachable only via CloudFront": **prefix list + secret header**, or a **VPC origin**.
  - "Many files, keep URLs": **signed cookies**. "One file" or "client without cookies": **signed URL**.
  - "Restrict by IP or start time": a **custom policy**.
- **Classic wrong answers.**
  - Making the bucket public so CloudFront can read it.
  - Signed URLs on their own, without OAC: users can still go direct to S3.
  - OAC on an S3 website endpoint, which isn't possible.
  - "Fixing `/docs/` returning 403 after moving to REST + OAC" with a default root object alone: it covers only the root `/`. Use a **CloudFront Function** that appends `index.html`.
- **Avoid the root user:** use **trusted key groups**, not CloudFront key pairs.
- **Numbers:**
  - 5 public keys per key group;
  - 4 key groups per cache behaviour;
  - 2 active root key pairs per account (legacy);
  - signatures use RSA 2048 or ECDSA 256.
