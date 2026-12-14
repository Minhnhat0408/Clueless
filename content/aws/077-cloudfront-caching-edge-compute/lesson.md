---
id: aws-077-cloudfront-caching-edge-compute
domain: aws
title: "CloudFront Caching, Invalidations & Edge Functions"
order: 77
section: "Global Content Delivery"
sources:
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/Expiration.html
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/cache-key-understand-cache-policy.html
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/understanding-the-cache-key.html
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/using-managed-cache-policies.html
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/Invalidation.html
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/PayingForInvalidation.html
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/edge-functions-choosing.html
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/lambda-cloudfront-trigger-events.html
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/lambda-at-edge-function-restrictions.html
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/cloudfront-function-restrictions.html
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/cloudfront-limits.html
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/helper-functions-origin-modification.html
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/WhatsNew.html
preQuestions:
  - "Your origin returns `Cache-Control: max-age=60`, but the cache behaviour's policy has a minimum TTL of 3600 seconds. How long does CloudFront keep the object before asking the origin again?"
  - "You need to add a security header to every response at millions of requests per second, and, separately, choose the origin by looking up the user in DynamoDB. Can one kind of CloudFront edge function do both jobs?"
---

# CloudFront Caching, Invalidations & Edge Functions

## The problem: freshness against hit ratio

Every request CloudFront answers from the edge is fast and costs your origin nothing. Every miss costs a round trip and origin load. Two knobs decide how often you miss:

- the **TTL** (time to live): how long a cached copy counts as fresh;
- the **cache key**: which requests count as "the same object".

When content changes before its TTL runs out, you need a way to throw the old copy away. When the request itself needs logic (a redirect, a header, an auth check), you can run code at the edge instead of at the origin.

## Mechanism 1: how the TTL is decided

A **cache policy**, attached to each cache behaviour, holds three TTLs. CloudFront combines them with the origin's headers.

- **Minimum** and **maximum TTL** clamp whatever the origin's `Cache-Control: max-age`, `s-maxage` or `Expires` header says.
- **Default TTL** applies **only when the origin sends none of those headers**. If you don't use a cache policy at all, the default is **24 hours**.
- **Minimum, maximum and default all 0** disables caching.

```mermaid
flowchart TB
    r["Origin response"] --> h{"Cache-Control max-age, s-maxage or Expires present?"}
    h -->|"no"| d["Cache for default TTL"]
    h -->|"yes"| c{"Compare header value to min and max TTL"}
    c -->|"below min"| mn["Cache for min TTL"]
    c -->|"between"| hv["Cache for header value"]
    c -->|"above max"| mx["Cache for max TTL"]
```

Consequences worth knowing:

- **The minimum wins over the origin.** With max-age 60 and a minimum TTL of 3600, CloudFront caches for **3600 s**. That answers the first pre-question. With a minimum TTL above 0, CloudFront caches for at least that long even when the origin says `no-cache`, `no-store` or `private`.
- **Edge and browser can differ.** With both `s-maxage` and `max-age`, CloudFront uses `s-maxage` and browsers use `max-age`. Example: `s-maxage=86400, max-age=60` gives a day at the edge and a minute in the browser.
- **Stale content.** `stale-while-revalidate` serves the old copy while CloudFront refetches in the background. `stale-if-error=86400` keeps serving it for up to a day while the origin returns 5xx errors. Both are capped by the maximum TTL.
- **TTLs are fixed at store time.** Changing a policy doesn't re-time objects that are already cached.
- **Viewers can't force a refetch.** CloudFront ignores `Cache-Control` and `Pragma` headers in viewer requests.

The managed policy **CachingOptimized** uses min 1 s, default 86,400 s and max 31,536,000 s (365 days). **CachingDisabled** sets all three to 0, which is the usual choice for an API behaviour.

## Mechanism 2: the cache key and hit ratio

By default the **cache key** is just the **distribution domain + URL path**. A cache policy can add **query strings, headers and cookies**. Every value you add multiplies the number of cached variants. A `session_id` cookie in the key means one copy per user, which is effectively no caching.

Rules of thumb:

- Put a value in the cache key **only if the response actually varies on it**, for example `Accept-Language` for translated pages.
- If the origin needs a value but the response doesn't vary on it, forward it with an **origin request policy**. It then reaches the origin without fragmenting the cache.
- Values in the cache key are forwarded to the origin automatically.

## Mechanism 3: removing content early

There are two tools for this.

**Invalidation.** You call `CreateInvalidation` with paths such as `/css/site.css` or `/images/*`. CloudFront removes the objects from the POPs **and the regional edge caches**, and the next request goes to the origin.

- The **first 1,000 paths per month are free**, per account across all distributions. After that you pay per path.
- A wildcard path counts as **one path**, even if it removes thousands of files, so `/*` costs the same as one file.
- Requests are throttled at 150 paths per second.
- Invalidation **doesn't clear browsers or corporate proxies**, which may keep the old copy until their own TTL runs out.

**Versioned file names** (`app.3f9c1.js`). Each deploy references a new URL.

- AWS recommends this for content that changes often. Every cache, browsers included, sees a new object.
- It's cheaper, with nothing to invalidate.
- You can roll back by pointing at the old name, or serve different versions to different users.

## Mechanism 4: running code at the edge

There are four points in a request where code can run:

- **viewer request**: on every request, before the cache check;
- **origin request**: **only on a cache miss**, before CloudFront contacts the origin;
- **origin response**: after the origin answers, before the object is cached;
- **viewer response**: on every response, before it goes back to the viewer.

```mermaid
flowchart LR
    v["Viewer"] -->|"viewer request: CF Functions or Lambda@Edge"| e["Edge cache"]
    e -->|"miss only: origin request, Lambda@Edge"| o["Origin"]
    o -->|"origin response, Lambda@Edge"| e
    e -->|"viewer response: CF Functions or Lambda@Edge"| v
```

| | CloudFront Functions | Lambda@Edge |
|---|---|---|
| Events | Viewer request and response only | All four |
| Language | JavaScript | Node.js, Python |
| Scale and duration | Millions of RPS, sub-millisecond | Up to 10,000 RPS per Region, up to 30 s |
| Memory and code size | 2 MB, 10 KB | 128 MB on viewer events and 10,240 MB on origin events; 50 MB code |
| Request body, file system | No | Yes |
| Network | One call per invocation, only to an origin on the same distribution, 1 s timeout | Any destination, including AWS SDK calls |
| Where you build it | Inside CloudFront, with a KeyValueStore for lookup data | Lambda console in **us-east-1**, then replicated |

Lambda@Edge is ordinary [[aws-068-lambda|Lambda]] code with extra restrictions. It can't use:

- VPC access;
- environment variables;
- layers;
- the arm64 architecture.

**Exam era vs now.** On the exam, the rule is "CloudFront Functions have no network access, so any external call means Lambda@Edge". **As of 2026**, the docs allow one small network call per invocation, but only to an origin configured on the same distribution. Calling DynamoDB or a third-party API is still Lambda@Edge territory.

The same goes for **choosing the origin**. On the exam, picking an origin by country or device means **Lambda@Edge on origin request**. As of 2026, a CloudFront Function can also change the origin on **viewer request** with the origin-modification helpers (`selectRequestOriginById()` and similar). AWS suggests that for uncacheable requests, while Lambda@Edge stays cheaper for highly cacheable content because it runs only on misses. A decision that needs a DynamoDB or API lookup still requires Lambda@Edge.

**Choosing:**

- **CloudFront Functions** for cheap, per-request work: normalising the cache key (lower-casing paths, dropping tracking query strings), adding security headers, redirects and URL rewrites, checking a JWT signature.
- **Lambda@Edge** for heavier work, or anything that needs the body, the SDK or origin events: choosing an origin from a database lookup, resizing images on a miss, generating responses.
- **Put expensive logic on origin request**, which runs only on misses, rather than on viewer request, which runs on every hit.

That answers the second pre-question: the header job is a CloudFront Function on viewer response, and the DynamoDB lookup needs Lambda@Edge.

## Worked scenario: a news site after a bad deploy

The site serves `/assets/*` with CachingOptimized and `/api/*` with CachingDisabled. A broken `main.css` goes out with `Cache-Control: max-age=31536000`.

1. Short term: `aws cloudfront create-invalidation --distribution-id E2EXAMPLE --paths "/assets/main.css"`. That is one path, so it is free within the monthly 1,000.
2. Users whose **browsers** cached the file still see the broken version, because invalidation can't reach them.
3. Long-term fix: the build emits `main.<hash>.css`, so a new deploy never needs an invalidation.
4. The hit ratio on `/assets/*` was 70%. Logs show a `utm_source` query string in the cache key. A CloudFront Function on viewer request strips `utm_*` parameters, and the hit ratio rises because many URLs now collapse to one key.

Invalidation cost if they had instead invalidated 2,400 individual paths that month (illustrative): 1,400 paths over the free tier would be charged, while one `/assets/*` path would have cost nothing.

## Exam tips & traps

- **Stem keywords.**
  - "Users still see old content after an S3 update": **invalidate**, or better, **versioned file names**.
  - "Low cache hit ratio": take headers, cookies and query strings out of the cache key, raise TTLs, add [[aws-076-cloudfront-architecture-origins|Origin Shield]].
  - "Modify headers or redirect at the edge, at massive scale, lowest cost": **CloudFront Functions**.
  - "Call DynamoDB or an external API, read the body, pick the origin by country or device": **Lambda@Edge** (as of 2026, simple origin switching also works in CloudFront Functions).
- **Trap:** "the max TTL applies when the origin sends no headers". Wrong: the **default TTL** applies then.
- **Trap:** "CloudFront Functions on origin request". They run on viewer events only.
- **Trap:** "invalidation clears browser caches". It doesn't.
- **Numbers:**
  - default TTL 24 h without a cache policy;
  - 1,000 free invalidation paths a month, with `*` counting as one;
  - CloudFront Functions: 10 KB code, 2 MB memory;
  - Lambda@Edge: 10,000 RPS per Region, authored in us-east-1.
