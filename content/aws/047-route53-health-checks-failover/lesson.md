---
id: aws-047-route53-health-checks-failover
domain: aws
title: "Route 53 Health Checks & Failover Routing"
order: 47
section: "Route 53"
sources:
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/dns-failover-determining-health-of-endpoints.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/health-checks-creating-values.html
  - https://docs.aws.amazon.com/Route53/latest/APIReference/API_HealthCheckConfig.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/health-checks-how-route-53-chooses-records.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/dns-failover-types.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/dns-failover-private-hosted-zones.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/dns-failover-router-firewall-rules.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/routing-policy-simple.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/resource-record-sets-values-weighted.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/health-check-sources.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/DNSLimitations.html
  - https://aws.amazon.com/route53/pricing/
  - https://aws.amazon.com/about-aws/whats-new/2026/11/route-53-private-endpoint-health-checks/
preQuestions:
  - "A failover record pair has a health check on the primary only. The primary and the secondary web servers both crash. Which IP address does Route 53 hand out: the primary's, the secondary's, or none?"
  - "Your HTTPS site's TLS certificate expired an hour ago, and browsers show a warning. Does a Route 53 HTTPS health check on that site report healthy or unhealthy?"
---

# Route 53 Health Checks & Failover Routing

## The problem: DNS has no idea whether a server is alive

With the **simple** routing policy, you can put three IP addresses in one record, and Route 53 returns all of them in random order. If one server dies, clients keep receiving its address: simple routing has **no health checking at all**.

Route 53 needs a way to measure health (**health checks**) and a policy that uses the result, the simplest being **failover**.

## Mechanism 1: what a health check is

A health check is a **separate object** with its own ID and bill, attached to one or more records. There are three classic kinds:

| Kind | What it watches |
|---|---|
| **Endpoint** | An IP address or domain name plus a port, over HTTP, HTTPS or TCP |
| **Calculated** | Other health checks, combined with OR, AND, or "at least X of Y" |
| **CloudWatch alarm** | The data stream of a CloudWatch alarm in the same account |

### How an endpoint check decides

Route 53 runs **health checkers in many AWS Regions** on the public internet. Each checker probes your endpoint on its own, at the **request interval**:

- **30 seconds** is standard.
- **10 seconds** is fast and costs extra.

Checkers don't coordinate, so at 30 s your server still sees a request about every 2 s. One probe passes when these conditions hold:

- **TCP:** the connection opens within **10 s**.
- **HTTP/HTTPS:** the TCP connection opens within **4 s**, and a **2xx or 3xx** status arrives within **2 s** after that.
- **With string matching:** additionally, the body arrives within 2 more seconds, and your search string appears entirely within the **first 5,120 bytes**.

Each checker flips its own verdict only after the **failure threshold** number of consecutive results. The threshold is 1 to 10, and the default is **3**. Route 53 then aggregates the verdicts: the endpoint is **healthy if more than 18% of checkers say healthy**. The low bar is deliberate. A network problem that isolates one or two checker locations shouldn't mark your site down.

Details that trip people up:

- **HTTPS checks don't validate the certificate.** An expired or invalid certificate still passes. Turn on **SNI** if the server needs the host name during the TLS handshake.
- **Standard checkers can't reach private addresses.** Private, local and non-routable ranges can't be checked, because the checkers are outside your VPC.
- **The firewall must let checkers in.** The easiest way is a security group rule that allows the AWS-managed prefix list `com.amazonaws.<region>.route53-healthchecks`.
- **A new check counts as healthy** until enough data arrives.
- **Disabled** means *always healthy*, and it is still billed. To force a resource out of rotation, **invert** the check instead.
- **Alerts:** add a CloudWatch alarm on the health-check metric with an SNS topic. The topic must be in **us-east-1**.

### Calculated and alarm-based checks

A **calculated** check is a parent that counts how many of its child checks are healthy. A calculated check can't watch another calculated check. An **alarm-based** check follows the alarm's *data stream*, OK or ALARM. When the data is insufficient, you choose healthy, unhealthy or last known status. Alarm-based checks are the classic way to health-check something **private**:

```
EC2 in private subnet -> CloudWatch metric (e.g. StatusCheckFailed)
  -> CloudWatch alarm -> Route 53 health check of type CLOUDWATCH_METRIC
```

The alarm has limits. It must be in the **same account** as the health check, and it must use a **standard-resolution** metric with the `Average`, `Minimum`, `Maximum`, `Sum` or `SampleCount` statistic. Route 53 does **not** support high-resolution metrics, extended statistics, "M out of N" alarms or alarms that use **metric math** to query several metrics. So a scenario that needs such an expression to judge a private resource's health can't be wired straight into Route 53.

**On the exam**, that alarm-based chain is *the* answer for private resources. **As of November 2026**, Route 53 also offers **private endpoint health checks**. You create a **health check source** in your VPC, with three subnets in three AZs (two subnets in a Region that has only two AZs). Checkers then probe private IPs or names directly, including on-premises targets over Direct Connect or VPN. The limits are 5 sources per account and 200 checks per source. Teach yourself both, but answer exam questions with the alarm pattern.

## Mechanism 2: how Route 53 uses health

Health status is computed **continuously in the background**, never at query time. When a query arrives, Route 53 applies a few rules to the group of records that share a name and type:

1. A record with **no health check** is **always healthy**.
2. An **alias** record with **Evaluate Target Health** inherits its target's health (see [[aws-046-route53-alias-vs-cname|alias records]]). For AWS resources that can be alias targets, AWS recommends this instead of a separate health check.
3. If **no record in the group is healthy**, Route 53 treats **all of them as healthy** and answers by the policy. It fails open rather than returning nothing.

## Failover routing: active-passive

```mermaid
flowchart TB
    q["Query for www.example.com"] --> p{"PRIMARY healthy?"}
    p -->|"yes"| a1["Answer PRIMARY"]
    p -->|"no"| s{"SECONDARY has a health check?"}
    s -->|"no check"| a2["Answer SECONDARY, even if it is down"]
    s -->|"check healthy"| a3["Answer SECONDARY"]
    s -->|"check unhealthy"| a4["Both down, answer PRIMARY"]
```

You create two records with the same name and type, and mark one **PRIMARY** and one **SECONDARY**. The primary needs a health check, or Evaluate Target Health if it is an alias. The secondary's health check is **optional**. Without one, the secondary is returned whenever the primary is unhealthy, even if the secondary is dead too. If both are unhealthy, Route 53 returns the **primary**.

Each side can stand for **many** resources. Point the failover alias at a group of weighted records, with Evaluate Target Health on. The primary side then counts as healthy while **at least one** resource in it is healthy. Anything other than failover, such as weighted, latency or multivalue with health checks, gives **active-active** failover, where every healthy record serves traffic. These policies are covered in [[aws-048-route53-routing-policies|routing policies]].

## Trade-offs

- **Speed versus false alarms.** Detection takes about *interval × threshold*. You can make it faster with a 10-second interval or a lower threshold, but you pay more and risk flapping on a brief network blip.
- **The TTL is part of failover time.** Resolvers keep a cached answer until its TTL expires. AWS recommends a TTL of **60 seconds or less** on health-checked records.
- **Route 53 checks are not ELB checks.** An ELB checks the targets *behind* it. Route 53 decides *which DNS answer* to give. For instances behind an ELB, alias to the ELB with Evaluate Target Health rather than adding a Route 53 check per instance.
- **Price (illustrative):**
  - A check on an AWS endpoint costs $0.50 per month, and one on a non-AWS endpoint costs $0.75.
  - Each optional feature (HTTPS, string matching, fast interval, latency measurement) adds $1 per month for an AWS endpoint, or $2 for a non-AWS one.
  - Up to 50 checks on AWS endpoints are free.
  - The default quota is 200 health checks per account.

## When to use failover, and when not

Use **failover** for a hot or warm standby, for example a DR Region or a static "we'll be back" page in S3. If both sites should serve traffic, use an active-active policy instead. If you need near-instant failover, DNS is the wrong layer, because cached answers outlive any health check (see [[aws-002-ha-ft-dr|HA vs FT vs DR]]).

## Worked scenario: maintenance page failover and its timing

The site `www.example.com` runs on an EC2 instance with Elastic IP `198.51.100.20`. The fallback is an S3 static website bucket named `www.example.com` that shows a maintenance page.

1. Create the health check:

   ```bash
   aws route53 create-health-check --caller-reference www-hc-1 \
     --health-check-config Type=HTTP,IPAddress=198.51.100.20,Port=80,\
   ResourcePath=/health,RequestInterval=30,FailureThreshold=3
   ```

2. Create the **PRIMARY** record: an A record for `www` with value `198.51.100.20`, TTL 60, and the health check ID.
3. Create the **SECONDARY** record: an alias A record for `www` that targets the S3 website endpoint, with no health check.
4. Make sure the instance's security group allows the `route53-healthchecks` prefix list on port 80. Without this, the check fails even while the site works.

**Timeline when the instance dies (illustrative):**

| Time | Event |
|---|---|
| t = 0 | `/health` stops answering |
| up to ~90 s | Checkers see 3 consecutive failures, and fewer than 18% still report healthy, so Route 53 marks PRIMARY unhealthy and starts answering with the S3 endpoint |
| + up to 60 s | Resolvers drop their cached EIP answer when the TTL expires |
| ≈ 2.5 min | Nearly all users see the maintenance page |

On recovery, 3 consecutive passes flip it back automatically.

## Exam tips & traps

- **Stem keywords:**
  - "Active-passive", "standby Region" or "maintenance page when the site is down" → **failover routing**. The secondary is often an **S3 website** alias.
  - "Healthy only if the web tier AND the DB tier are OK" → a **calculated** health check.
  - "Health-check an instance with only a private IP" → a **CloudWatch alarm** plus a health check on that alarm. That alarm must be in the same account, standard resolution, and not multi-metric math or "M out of N".
- **Classic wrong answers:**
  - "Simple routing drops unhealthy IPs". It has no health checks.
  - "Disable the check to stop traffic". Disabled means always healthy. Use **invert**.
- **Behaviour to memorise:**
  - Both failover records unhealthy → the **primary** is returned.
  - No healthy records in a group → all are treated as healthy.
  - A record with no health check → always healthy.
- **"Checks fail but the site works"** → the firewall or security group blocks the checkers. Allow the `route53-healthchecks` prefix list.
- **Numbers:**
  - 30 s or 10 s interval; failure threshold 1–10, default 3
  - healthy if more than **18%** of checkers agree
  - TCP 10 s; HTTP 4 s + 2 s; search string within **5,120 bytes**
  - at least 3 checker Regions; SNS topic in **us-east-1**
  - TTL of 60 s or less on health-checked records
