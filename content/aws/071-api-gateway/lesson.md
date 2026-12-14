---
id: aws-071-api-gateway
domain: aws
title: "Amazon API Gateway"
order: 71
section: "Serverless & Application Services"
sources:
  - https://docs.aws.amazon.com/apigateway/latest/developerguide/welcome.html
  - https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-vs-rest.html
  - https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-api-endpoint-types.html
  - https://docs.aws.amazon.com/apigateway/latest/developerguide/apigateway-private-apis.html
  - https://docs.aws.amazon.com/apigateway/latest/developerguide/apigateway-resource-policies.html
  - https://docs.aws.amazon.com/apigateway/latest/developerguide/apigateway-resource-policies-examples.html
  - https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-request-throttling.html
  - https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-caching.html
  - https://docs.aws.amazon.com/apigateway/latest/developerguide/apigateway-use-lambda-authorizer.html
  - https://docs.aws.amazon.com/apigateway/latest/developerguide/apigateway-integrate-with-cognito.html
  - https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-api-integration-types.html
  - https://docs.aws.amazon.com/apigateway/latest/developerguide/supported-gateway-response-types.html
  - https://docs.aws.amazon.com/apigateway/latest/developerguide/limits.html
  - https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-execution-service-limits-table.html
  - https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-quotas.html
  - https://aws.amazon.com/about-aws/whats-new/2024/06/amazon-api-gateway-integration-timeout-limit-29-seconds/
preQuestions:
  - "A REST API in API Gateway calls a Lambda function that takes 45 seconds to generate a report. The function's own timeout is 2 minutes. What does the client receive, and why?"
  - "During a launch, an API returns HTTP 429 to many clients while the back-end Lambda functions show low concurrency. Where is the request being rejected, and what limit is likely involved?"
---
# Amazon API Gateway

## The problem: a front door for back ends

You have business logic in Lambda functions, containers or an on-premises service, and you want to expose it as an HTTPS API to browsers, mobile apps and partners. Each back end would otherwise have to implement TLS, authentication, rate limiting, request validation, CORS, logging, versioned stages and protection against floods, and that work would be repeated in every service.

**Amazon API Gateway** is a managed **front door**: it terminates client HTTPS, decides whether to admit each request, transforms it, calls an **integration** (the back end), and returns the response. You pay per request, with no servers.

## The mechanism: the life of a request

```mermaid
flowchart LR
  C["Client"] -->|"HTTPS"| E["Endpoint: edge, Regional or private"]
  E --> R{"Resource policy and authorizer"}
  R -->|"denied"| X["403"]
  R --> T{"Throttle check"}
  T -->|"no token left"| Y["429"]
  T --> K{"Stage cache hit?"}
  K -->|"hit"| C
  K -->|"miss"| I["Integration: Lambda, HTTP, AWS service"]
  I -->|"slower than timeout"| Z["504"]
  I --> C
```

![API Gateway sits between client types and back ends such as Lambda, EC2 and DynamoDB, with a cache and CloudWatch](https://docs.aws.amazon.com/apigateway/latest/developerguide/images/Product-Page-Diagram_Amazon-API-Gateway-How-Works.png)
*Figure: API Gateway between clients and back-end integrations. Source: [Amazon API Gateway guide: What is API Gateway](https://docs.aws.amazon.com/apigateway/latest/developerguide/welcome.html)*

1. **Endpoint.** A REST API is one of three endpoint types:
   - **Edge-optimized** (the REST default): clients reach the nearest **CloudFront** point of presence, which forwards to the Region. Good for clients spread around the world.
   - **Regional:** served directly from the Region. Use it for same-Region clients, or put **your own** CloudFront distribution in front for control. With the same custom domain in several Regions plus Route 53 latency routing, it also serves multi-Region APIs.
   - **Private:** reachable **only from a VPC through an interface VPC endpoint** for `execute-api`. A **resource policy** with `aws:SourceVpc` or `aws:SourceVpce` decides which VPCs or endpoints may call it.
2. **Access control.**
   - **IAM authorization (SigV4):** callers are AWS principals that sign requests.
   - **Cognito user pool authorizer:** API Gateway validates the user pool's ID or access token itself, with no code ([[aws-074-cognito|Cognito]]).
   - **Lambda authorizer:** your function receives a bearer token (`TOKEN`) or headers and query parameters (`REQUEST`), and returns an **IAM policy** plus a principal ID. The result can be cached, so the function doesn't run on every call.
   - HTTP APIs also have native **JWT authorizers** for any OIDC issuer.
   - **Resource policy** (REST APIs, any endpoint type): a JSON policy attached to the API that allows or denies by **source IP or CIDR block**, by **AWS account** or by **VPC or VPC endpoint**. It isn't only for private APIs: "restrict a public API to the corporate IP range" is a resource policy with an `aws:SourceIp` condition on the allowed (or denied) CIDR blocks.
3. **Throttling** is also applied. It uses a **token bucket**: tokens refill at the steady rate, and the bucket size allows bursts. The default account limit is **10,000 requests per second per Region with a 5,000-request bucket**, shared by all APIs in the account and Region. Some newer Regions default to 2,500 and 1,250. You can set lower stage and method targets, and per-client limits and quotas through **usage plans with API keys**. Over the limit, clients get **429 Too Many Requests**. That answers the second pre-question: the request never reached Lambda, because API Gateway's throttle rejected it. A busy sibling API in the same account and Region can use up the shared limit.
4. **Cache** (REST only): an optional, per-**stage** cache, billed per hour by size. The TTL defaults to **300 seconds**, the maximum is **3,600**, and 0 disables it. Only `GET` methods are cached by default. A hit never touches the back end.
5. **Integration.**
   - **Lambda**, as a proxy that passes the whole request or with mapping templates.
   - **HTTP** endpoints.
   - **AWS service** actions called directly, such as SQS `SendMessage`, DynamoDB `PutItem` or Step Functions `StartExecution`, with **no Lambda in between**.
   - **Mock** responses.
   - **Private integrations** through a **VPC link** to a load balancer in your VPC.
   - The integration has a **timeout**. If it is exceeded, the client gets **504**.

### The integration timeout

- **On the exam:** REST integrations time out after **29 seconds**, full stop.
- **As of 2026:** that is still the default, from 50 ms to 29 s. Since June 2024, **Regional and private** REST APIs can request a higher timeout through Service Quotas, which may lower the account's throttle quota. **Edge-optimized** REST APIs can't be raised. **HTTP APIs** have a fixed **30-second** maximum.

That answers the first pre-question: after 29 seconds API Gateway gives up and returns **504**, even though the Lambda function keeps running to completion. The Lambda timeout doesn't matter. The fix is architectural: accept the request, return **202** with a job ID, do the work **asynchronously**, for example through SQS or Step Functions ([[aws-069-eventbridge-step-functions|Step Functions]]), and let the client poll or be notified.

Payloads are capped at **10 MB**, so large uploads go straight to S3 with presigned URLs.

## REST API vs HTTP API vs WebSocket API

| Feature | REST API | HTTP API |
|---|---|---|
| Endpoint types | Edge-optimized, Regional, **private** | **Regional only** |
| Caching, AWS WAF, API keys and usage plans, request validation, X-Ray | **Yes** | No |
| Resource policies | Yes | No |
| Price and latency | Higher | **Lower** |
| Max integration timeout | 29 s by default (raisable on Regional and private) | 30 s |

**WebSocket APIs** keep a persistent two-way connection, for chat, live dashboards or games. The back end can push messages to connected clients through a callback URL.

## Consequences and trade-offs

- API Gateway adds per-request cost and a few milliseconds. For a single Lambda with no API management needs, a **Lambda function URL** ([[aws-068-lambda|Lambda]]) or an ALB may be cheaper ([[aws-063-alb-nlb-gwlb|ALB]]).
- Throttles are **best-effort targets**, not hard guarantees, and one account limit covers all APIs in a Region.
- Caching reduces back-end load only for identical, cacheable requests, and it costs per hour even when idle.
- Errors tell you where to look. **4xx** comes from the gateway or the client: 403 is access denied or WAF-blocked, 429 is throttled. **5xx** points at the integration side or the gateway itself, for example 504 when the integration times out.

## When to use it, and when not

**Use it** for:

- serverless APIs (API Gateway, Lambda, DynamoDB);
- selling API access with per-customer keys and quotas;
- internal APIs reachable only from VPCs;
- fronting AWS services directly without glue code.

**Skip it** for:

- long-running synchronous calls;
- very large request bodies;
- raw TCP/UDP, which needs an NLB;
- plain container services where an ALB already does the job.

## Worked scenario: an order intake that never drops orders

A shop's checkout must accept orders during flash sales and process them within minutes.

- `POST /orders` is a REST API **AWS-service integration** straight to **SQS `SendMessage`**. A mapping template puts the body into `MessageBody`, and the integration's IAM role allows `sqs:SendMessage` on that queue only.
- Clients get a success response with the SQS message ID within milliseconds. Lambda workers drain the queue at their own pace.
- A **Cognito user pool authorizer** checks the shopper's token. **AWS WAF** on the stage blocks known bad IPs and SQL-injection patterns.
- A **usage plan** gives the partner app 200 requests per second with a 400 burst and 1 million requests per month, identified by its API key.
- `GET /products` has the stage **cache** with a 300-second TTL, so catalogue reads rarely touch DynamoDB.

The numbers are illustrative. There is no Lambda on the write path, so there are no cold starts and no 29-second risk there.

## Exam tips & traps

- Stem keywords: **"serverless REST API"** → API Gateway + Lambda. **"cache responses"**, **"WAF"**, **"API keys / per-customer quotas"**, **"private API only from VPC"** → **REST API**, not HTTP API. **"lowest cost simple proxy"** → **HTTP API**.
- **"Global clients, lower latency"** → **edge-optimized**. **"Same-Region clients"** or **"own CloudFront"** → **Regional**.
- Classic wrong answer: "Raise the Lambda timeout" for a 504 after about 29 s. The **integration timeout** is the cap, so go asynchronous.
- **"Allow only the corporate IP range or one other account to call this API"** → a **resource policy** on the API (source IP, account or VPC conditions). It is not WAF, and not an authorizer.
- Classic wrong answer: a "private API" made by attaching an IAM authorizer. Private is about the **network**: an interface VPC endpoint plus a resource policy.
- **429** = throttled at the gateway. **504** = integration timeout.
- Numbers: **10,000 RPS / 5,000 burst** per account per Region, **29 s** REST and **30 s** HTTP timeout, **10 MB** payload, cache TTL **300 s** default and **3,600 s** max.
