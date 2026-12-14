---
id: aws-076-cloudfront-architecture-origins
domain: aws
title: "CloudFront Architecture, Behaviours & Origins"
order: 76
section: "Global Content Delivery"
sources:
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/Introduction.html
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/HowCloudFrontWorks.html
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/DownloadDistValuesCacheBehavior.html
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/DownloadDistS3AndCustomOrigins.html
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/high_availability_origin_failover.html
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/origin-shield.html
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/private-content-vpc-origins.html
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/georestrictions.html
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/cloudfront-limits.html
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/WhatsNew.html
  - https://aws.amazon.com/about-aws/whats-new/2024/11/amazon-cloudfront-vpc-origins/
  - https://docs.aws.amazon.com/global-accelerator/latest/dg/about-endpoints.html
preQuestions:
  - "A distribution lists two cache behaviours in this order: `/images/*` (public) and then `/images/premium/*` (requires signed URLs). Someone requests `/images/premium/poster.jpg` with no signature. Is the file served or refused?"
  - "An origin group has a primary S3 bucket that starts returning 503 errors. At that moment one viewer GETs an image and another POSTs a form through the same behaviour. Which of the two requests is retried against the secondary origin?"
---

# CloudFront Architecture, Behaviours & Origins

## The problem: one Region, users everywhere

Your application runs in `us-east-1`. A user in Tokyo pays a long round trip for every image and API call, and every request lands on your origin, even for a logo unchanged in a year. Amazon CloudFront is AWS's content delivery network (CDN): it puts caches close to viewers and carries cache misses back to the origin over the AWS network.

## Mechanism: the three tiers a request passes through

**Terms first.**

- **Origin**: where the real content lives, such as an S3 bucket, an ALB, an EC2 instance or any HTTP server.
- **Distribution**: the configuration unit. It holds one or more origins, the cache behaviours and distribution-wide settings, and gets a domain such as `d111111abcdef8.cloudfront.net`.
- **Edge location, or POP** (point of presence): a site with a cache that serves viewers directly.
- **Regional edge cache**: a bigger, mid-tier cache between the POPs and the origin. It keeps objects that are too unpopular to stay in a POP.

```mermaid
flowchart LR
    v["Viewer"] -->|"DNS picks lowest-latency POP"| pop["Edge location POP"]
    pop -->|"cacheable miss"| rec["Regional edge cache"]
    rec -->|"miss"| o["Origin"]
    pop -.->|"PUT POST PATCH OPTIONS DELETE, dynamic"| o
    o --> rec
    rec --> pop
    pop --> v
```

![Viewers reach CloudFront edge locations, which connect through regional edge caches to the origin server](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/images/regional-edge-caches.png)
*Figure: edge locations and regional edge caches between viewers and the origin. Source: [CloudFront guide: How CloudFront delivers content](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/HowCloudFrontWorks.html)*

What happens on a request:

1. **DNS** sends the viewer to the POP that can serve it best, usually the lowest-latency one.
2. **Hit at the POP**: the object comes back immediately.
3. **Miss at the POP**: the POP asks its regional edge cache. On a miss there too, the request goes to the origin. As soon as the **first byte** arrives, CloudFront starts streaming it to the viewer, and it stores the object in both the regional cache and the POP.
4. **Proxy methods** (`PUT`, `POST`, `PATCH`, `OPTIONS`, `DELETE`) and requests CloudFront judges dynamic go **straight from the POP to the origin**, skipping the regional cache. So CloudFront also speeds up uploads and APIs: handshakes end at a nearby POP, and the long haul runs over AWS's network on connections CloudFront keeps open.
5. One exception: if the origin is an S3 bucket in the same Region as the best regional edge cache, the POP goes directly to S3.

CloudFront caches responses to GET and HEAD (and optionally OPTIONS), up to **50 GB** per GET response. Responses to POST, PUT and the other write methods are never cached.

## Cache behaviours: per-path rules

A **cache behaviour** is a rule set attached to a **path pattern** such as `/api/*` or `*.jpg`. Each behaviour chooses:

- the **target origin**, or origin group;
- the **viewer protocol policy**: allow HTTP and HTTPS, redirect HTTP to HTTPS, or HTTPS only;
- the **allowed methods**: GET and HEAD, plus OPTIONS, or all seven;
- the **cache policy and origin request policy** ([[aws-077-cloudfront-caching-edge-compute|caching & edge functions]]);
- **restricted viewer access** with signed URLs or cookies, and any edge function associations.

How CloudFront matches a request:

- Behaviours are checked **in the order listed**, and the **first match wins**. The **default behaviour (`*`)** is always last and catches everything else.
- It is not a longest-match rule. If `/images/*` sits above `/images/premium/*`, every premium request matches the public behaviour first. AWS warns that ordering mistakes like this can expose private content. That answers the first pre-question: the poster is **served**.
- Path patterns are **case-sensitive** (`*.jpg` doesn't match `LOGO.JPG`). Query strings and cookies are ignored when matching.

Settings for the whole distribution include:

- the alternate domain names and the TLS certificate ([[aws-078-acm-cloudfront-tls|ACM & CloudFront TLS]]);
- an AWS WAF web ACL;
- logging, HTTP/2 and HTTP/3, and IPv6;
- **geographic restriction**, an allow list or block list of countries. A blocked viewer gets **403 Forbidden**.

## Origins: what CloudFront can fetch from

| Origin | How it's configured | What to know |
|---|---|---|
| S3 bucket, REST endpoint | S3 origin | Can be kept private with OAC ([[aws-079-securing-cloudfront|securing CloudFront]]). HTTPS to the origin. |
| S3 **website endpoint** | **Custom origin** (`CustomOriginConfig`) | Keeps S3 redirects and index/error documents. The bucket must be public, and the origin connection is HTTP only. |
| ALB, NLB, EC2, API Gateway, on-premises server | Custom origin | Needs a publicly resolvable DNS name. You set the ports, the protocol policy, timeouts and custom headers. |
| Lambda function URL | Custom origin | A serverless web app with no ALB or API Gateway. |
| **VPC origin** | VPC origin | An ALB, NLB or EC2 instance in a **private subnet**, reachable only through CloudFront. |
| MediaPackage, MediaStore | Media origins | Video workflows. |

**Exam era vs now.** On older exam questions, an ALB behind CloudFront had to be internet-facing, then locked down with security groups and a secret header. **As of 2026**, **VPC origins** (launched 20 November 2024) let CloudFront reach an internal ALB, NLB or EC2 instance in a private subnet through a service-managed ENI. The VPC still needs an internet gateway attached, but traffic doesn't route through it. Gateway Load Balancers can't be VPC origins.

## Origin groups: per-request failover

An **origin group** has a **primary** and a **secondary** origin, and a behaviour targets it like any other origin. On a cache miss:

1. CloudFront sends the request to the primary.
2. If the primary returns a status code you picked as a failover criterion (any of **400, 403, 404, 416, 429, 500, 502, 503, 504**), or the connection fails (with 503 selected) or times out (with 504 selected), CloudFront **retries the same request on the secondary**.
3. The next request goes to the **primary again**. Failover is decided request by request, and the origin group doesn't stay on the secondary.

![Origin failover on a cache miss: CloudFront tries primary Origin A, gets an error status, then retries the request on Origin B](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/images/origingroups-overview.png)
*Figure: CloudFront origin group failing over from the primary to the secondary origin. Source: [CloudFront guide: Optimize high availability with origin failover](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/high_availability_origin_failover.html)*

Two limits:

- **Methods.** Failover happens only for **GET, HEAD and OPTIONS**. A POST that hits a failing primary simply fails. So in the second pre-question, only the image GET is retried. OPTIONS fails over only if it is also a cached method on the behaviour.
- **Timing.** By default CloudFront tries to connect to the primary for up to **30 seconds**: 3 attempts of 10 seconds each. To fail over faster, for example for video, lower the **connection timeout** (1–10 s) and the **connection attempts** (1–3). The **response timeout** defaults to 30 s and can be set from 1 to 120 s.

The classic pattern is primary S3 bucket + **Cross-Region Replication** copy as the secondary ([[aws-017-s3-lifecycle-replication|S3 replication]]).

## Origin Shield: one more cache layer

**Origin Shield** adds a cache in **one Region you choose**, usually the one with the lowest latency to your origin. All regional edge caches fetch through it, and simultaneous misses for the same object are consolidated, down to **as few as one origin request**. It helps with viewers spread across many geographies, just-in-time video packaging or image processing, fragile on-premises origins, and multi-CDN setups. It **costs extra** and fits poorly for dynamic or rarely requested content.

## When to use what

- High availability for cacheable reads: an **origin group**.
- Failover for a whole application, including writes: Route 53 failover or Global Accelerator, not an origin group.
- A struggling origin behind many Regions: **Origin Shield**.
- An origin that must never be reachable from the internet: a **VPC origin**.

## Worked scenario: shop.example.com

A shop serves its app from S3, its API from an ALB, and images from S3 with a replica in another Region. Behaviours, in order:

| # | Path pattern | Origin | Methods | Notes |
|---|---|---|---|---|
| 1 | `/api/*` | ALB as a VPC origin | all 7 | caching disabled |
| 2 | `/images/*` | origin group: `img-use1` → `img-euw1` | GET, HEAD | failover on 500, 502, 503, 504 |
| 3 | default `*` | `spa-bucket` (S3) | GET, HEAD | long TTL |

Origin group fragment of the distribution config (illustrative):

```json
"OriginGroups": { "Quantity": 1, "Items": [ {
  "Id": "images-ha",
  "FailoverCriteria": { "StatusCodes": { "Quantity": 4, "Items": [500, 502, 503, 504] } },
  "Members": { "Quantity": 2, "Items": [
    { "OriginId": "img-use1" }, { "OriginId": "img-euw1" } ] } } ] }
```

Here is a request trace during a `us-east-1` S3 problem:

- `GET /images/shoe.jpg` misses the cache. The primary returns 503, so CloudFront retries on `img-euw1` and the viewer gets the image.
- `POST /api/cart` goes to behaviour 1 and straight from the POP to the ALB, unaffected.
- `GET /about` falls through to the default behaviour.
- A `PUT /images/upload` matches behaviour 2, which allows only GET and HEAD, so CloudFront never forwards it.

## Exam tips & traps

- **Stem keywords.**
  - "Global users", "reduce latency for static content", "offload the origin": **CloudFront**.
  - "Static from S3 and dynamic from ALB on one domain": **one distribution, several origins, path-based behaviours**.
  - "Fail over to a second bucket if reads fail": an **origin group**.
- **Behaviour order is first match, not longest match.** Put specific paths above general ones, with the default `*` last.
- **Origin groups don't fail over POST or PUT**, and they aren't application-level multi-Region failover.
- **An S3 website endpoint is a custom origin**: HTTP only, a public bucket, no OAC.
- **CloudFront accelerates writes too.** POST and PUT are proxied to the origin, but their responses are never cached.
- **Numbers:**
  - 75 cache behaviours and 100 origins per distribution, both adjustable;
  - 10 origin groups per distribution;
  - 50 GB maximum cacheable GET response;
  - failover after 3 × 10 s by default;
  - geo-blocked viewers get 403.
