---
id: aws-092-waf-shield
domain: aws
title: "AWS WAF & AWS Shield"
order: 92
section: "Security, Deployment & Operations"
sources:
  - https://docs.aws.amazon.com/waf/latest/developerguide/waf-chapter.html
  - https://docs.aws.amazon.com/waf/latest/developerguide/how-aws-waf-works.html
  - https://docs.aws.amazon.com/waf/latest/developerguide/web-acl.html
  - https://docs.aws.amazon.com/waf/latest/developerguide/web-acl-creating.html
  - https://docs.aws.amazon.com/waf/latest/developerguide/web-acl-default-action.html
  - https://docs.aws.amazon.com/waf/latest/developerguide/waf-rule-action.html
  - https://docs.aws.amazon.com/waf/latest/developerguide/waf-rule-statement-type-geo-match.html
  - https://docs.aws.amazon.com/waf/latest/developerguide/waf-rule-statement-type-rate-based-high-level-settings.html
  - https://docs.aws.amazon.com/waf/latest/APIReference/API_RateBasedStatement.html
  - https://docs.aws.amazon.com/waf/latest/APIReference/API_ByteMatchStatement.html
  - https://docs.aws.amazon.com/waf/latest/developerguide/aws-waf-capacity-units.html
  - https://docs.aws.amazon.com/waf/latest/developerguide/web-acl-setting-body-inspection-limit.html
  - https://docs.aws.amazon.com/waf/latest/developerguide/limits.html
  - https://docs.aws.amazon.com/waf/latest/developerguide/ddos-standard-summary.html
  - https://docs.aws.amazon.com/waf/latest/developerguide/ddos-advanced-summary.html
  - https://docs.aws.amazon.com/waf/latest/developerguide/ddos-advanced-summary-capabilities.html
  - https://docs.aws.amazon.com/waf/latest/developerguide/ddos-protections-by-resource-type.html
  - https://docs.aws.amazon.com/waf/latest/developerguide/ddos-srt-support.html
  - https://docs.aws.amazon.com/waf/latest/developerguide/ddos-request-service-credit.html
  - https://aws.amazon.com/shield/pricing/
preQuestions:
  - "A botnet hits your site twice: once with a flood of TCP SYN packets, once with millions of valid-looking HTTP GETs on your search page. Which of the two does the free AWS Shield Standard handle, and what handles the other?"
  - "A WAF rate-based rule on your ALB allows each IP 1,000 requests per 5 minutes. The ALB sits behind CloudFront. Whose IP addresses does WAF count by default?"
---
# AWS WAF & AWS Shield

## The problem: two very different attacks

A public web application faces two kinds of attack, and they need different defences.

- **Network and transport layer attacks (layers 3 and 4).** Floods of packets or half-open connections, such as a **SYN flood** or **UDP reflection** (spoofed DNS or NTP replies aimed at you), that exhaust bandwidth or connection tables.
- **Application layer attacks (layer 7).** These are well-formed HTTP requests. Some carry a malicious payload, like `' OR 1=1 --` (SQL injection) or a `<script>` tag (cross-site scripting). Others are simply too many: an **HTTP flood** of valid GETs on an expensive search page.

Security groups and network ACLs see only IP addresses, ports and protocols ([[aws-022-sg-nacl-part-1|SGs and NACLs]]). Once they allow TCP 443, a login and an injection attack look identical to them. AWS splits the job between two services:

- **AWS WAF** is a layer 7 firewall. It reads each HTTP request and decides.
- **AWS Shield** is DDoS protection: **Standard** for everyone, **Advanced** as a paid tier.

## AWS WAF: the mechanism

### Where it attaches

A supported front end forwards each request to WAF and acts on the verdict. Protected resource types include **CloudFront distributions, ALBs, API Gateway REST APIs, AppSync GraphQL APIs, Cognito user pools, App Runner services, Verified Access instances and Amplify apps**. **NLBs and EC2 instances are not on the list.** To protect them, put an ALB or CloudFront in front. Containers on ECS are protected through their ALB.

### Web ACLs and rules

You attach one **web ACL** to a resource. The new console calls it a **protection pack (web ACL)**, but the API still says web ACL and nothing works differently. A web ACL is created for one scope: **CloudFront**, whose web ACLs live in **us-east-1**, or **Regional**, in the resource's own Region.

A web ACL is an **ordered list of rules** plus a **default action**. Each rule is a match **statement** plus an **action**. WAF evaluates the rules in priority order:

```mermaid
flowchart TD
  req["Request reaches CloudFront, ALB or API Gateway"] --> r["Next rule in priority order"]
  r -->|"match, Allow"| fwd["Forward to origin"]
  r -->|"match, Block"| blk["403 or custom response"]
  r -->|"match, Count"| lab["Count and add labels"]
  lab --> r
  r -->|"no match"| r
  r -->|"no rules left"| def["Default action, Allow or Block"]
```

- **Allow** and **Block** are **terminating**: evaluation stops. Block returns **HTTP 403** unless you configure a custom response.
- **Count** is **non-terminating**. WAF counts the request, can add **labels** that later rules match on, and moves on. Use it to test a new rule on real traffic before you let it block.
- **CAPTCHA** and **Challenge** check that the client is a real browser. A valid token lets the request continue, as with Count. A missing or expired token ends evaluation: WAF returns a puzzle or silent challenge instead of forwarding the request.
- If no terminating action applies, the **default action** decides. "Allow most, block bad" means a default of Allow with Block rules. An allow-list means a default of Block with Allow rules.

**What statements can match:** IP sets; **geo match**, by country from the source IP; strings and regexes in the URI, headers, query string or body; **SQL injection** and **XSS** detection; size constraints; labels; and **managed rule groups**. AWS Managed Rules include a core rule set, known bad inputs, an Amazon IP reputation list and Bot Control. AWS Marketplace sellers offer more.

Each rule costs **web ACL capacity units (WCUs)**, a processing budget. A regex costs more than a size check, and a web ACL has a WCU quota.

How much of a body WAF inspects depends on the resource. For an ALB the default is the first **8 KB**, and you can raise it to 64 KB. For CloudFront and API Gateway the default is **16 KB**, also up to 64 KB. Exam-era material often says ALB inspection is fixed at 8 KB. **As of 2026**, only AppSync is fixed at 8 KB.

If WAF itself has an internal error, CloudFront typically **allows** the request, while Regional resources typically **deny** it.

### Rate-based rules

A **rate-based rule** counts requests per **aggregation key** over an **evaluation window** of **60, 120, 300 (default) or 600 seconds**. It applies its action to requests above the **limit**, whose lowest allowed value is **10**. The action can be anything **except Allow**. Limiting is approximate: AWS applies it near the limit you set and does not promise an exact cut-off.

The aggregation key is the **source IP** by default. It can also be an **IP taken from a header** such as `X-Forwarded-For`, a **custom key** such as a query argument, or **all requests** together. This answers the second pre-question. Behind CloudFront, an ALB sees connections from **CloudFront's edge servers**, so by default the rule counts **CloudFront's IPs**, and thousands of users share a handful of counters. Use the forwarded-IP option, or better, attach the web ACL to CloudFront, which sees the real viewer IP.

## AWS Shield: the mechanism

### Shield Standard

**Every AWS customer gets Shield Standard automatically, at no additional charge.** It defends against the most common network and transport layer attacks, such as SYN floods and UDP reflection. It works best at the edge, through **Route 53, CloudFront and Global Accelerator**, which absorb floods before they reach your Region. That answers half of the first pre-question: Shield Standard absorbs the SYN flood. The HTTP flood is layer 7. It needs **WAF** rules, such as rate-based rules and IP reputation lists.

### Shield Advanced

Shield Advanced is a **subscription** with a **1-year commitment**, a **monthly fee** (the pricing page's examples use **$3,000 per month**) and data-transfer-out usage fees. One fee covers all subscribed accounts in an AWS Organizations consolidated billing family. It protects **only the resources you add**, either yourself or through a Firewall Manager policy:

- CloudFront distributions, Route 53 hosted zones and Global Accelerator **standard** accelerators;
- **Elastic IP addresses**, and through them **EC2 instances** and **NLBs**;
- ALBs and Classic Load Balancers.

It cannot protect Gateway Load Balancers or custom routing accelerators. It supports IPv4, not IPv6. The default quota is **1,000 protected resources per resource type** per account.

What the subscription adds:

- **Automatic application layer mitigation.** Shield Advanced manages a WAF rule group in your web ACL. This uses **150 WCUs**.
- **WAF fees covered** for standard WAF use on protected resources, up to 1,500 WCUs.
- **Health-based detection** with Route 53 health checks, for faster and more accurate detection.
- **Shield Response Team (SRT)**: AWS DDoS engineers who can analyse WAF logs and write mitigations. Access requires **Business or Enterprise Support**. With **proactive engagement**, the SRT contacts you when a protected resource's health check goes unhealthy during an event.
- **Cost protection**: service credits for bill spikes, such as scaling or data transfer, caused by an attack on protected resources. It requires protection added **before** the attack and, for CloudFront or ALB, a web ACL with a **rate-based Block rule**.

```mermaid
flowchart LR
  u["Users"] --> r53["Route 53, Shield"]
  r53 --> cf["CloudFront, Shield and WAF"]
  cf --> alb["ALB, WAF"]
  alb --> asg["Auto Scaling group in private subnets"]
```

## Trade-offs: when to use which

- **Always on**: Shield Standard. You can't turn it off, and it costs nothing.
- **HTTP content or per-client limits** (injection, geo rules, bad bots, login brute force): **WAF** on CloudFront, the ALB or API Gateway.
- **Business-critical, publicly targeted**, needing a human response team, attack reports or bill protection: **Shield Advanced**.
- **Resilient design**: keep instances private behind an ALB, and put **CloudFront** in front, with origins locked down as in [[aws-079-securing-cloudfront|securing CloudFront]], so floods meet the edge first.

## Worked scenario: a login brute force

Attackers try passwords on `POST /login` from thousands of IPs. The app is CloudFront → ALB → ECS. The team attaches a web ACL to **CloudFront**, created in us-east-1, with a default of Allow and this rule:

```json
{
  "Name": "login-rate-limit",
  "Priority": 1,
  "Action": { "Block": {} },
  "Statement": {
    "RateBasedStatement": {
      "Limit": 100,
      "EvaluationWindowSec": 300,
      "AggregateKeyType": "IP",
      "ScopeDownStatement": {
        "ByteMatchStatement": {
          "SearchString": "/login",
          "FieldToMatch": { "UriPath": {} },
          "TextTransformations": [{ "Priority": 0, "Type": "NONE" }],
          "PositionalConstraint": "STARTS_WITH"
        }
      }
    }
  },
  "VisibilityConfig": { "SampledRequestsEnabled": true, "CloudWatchMetricsEnabled": true, "MetricName": "loginRate" }
}
```

On CloudFront, `IP` is the real viewer address. The scope-down statement counts only login requests. They run it as **Count** for a day first, to confirm real users stay under the limit, then switch to Block. If the rule had to live on the ALB, they would need `FORWARDED_IP` with `X-Forwarded-For`. WAF uses the first address in that header, and a client can put any value at the front.

## Exam tips & traps

- **Stem keywords**: "SQL injection", "cross-site scripting", "block countries", "limit requests per IP" point to **WAF**. "DDoS at no extra cost" points to **Shield Standard**. "24/7 DDoS response team", "cost protection", "attack visibility" point to **Shield Advanced**.
- **Classic wrong answer**: WAF on an **NLB** or directly on EC2. Put CloudFront or an ALB in front. For Shield Advanced, an EC2 instance or NLB is protected **through its Elastic IP**.
- **Trap**: Shield Standard is L3/L4 only. An HTTP flood needs WAF, or Shield Advanced's automatic WAF mitigation.
- **Trap**: the SRT needs **Business or Enterprise Support** on top of Shield Advanced, which has a **1-year** commitment.
- **Trap**: Count does not block. It is for testing rules and adding labels.
- **Numbers**: rate windows **60/120/300/600 s** (default 300), minimum limit **10**. Shield Advanced protects **1,000 resources per type** per account by default.
