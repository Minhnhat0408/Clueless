---
id: aws-046-route53-alias-vs-cname
domain: aws
title: "Route 53 Alias Records vs CNAME"
order: 46
section: "Route 53"
sources:
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/resource-record-sets-choosing-alias-non-alias.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/resource-record-sets-values-alias.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/resource-record-sets-values-alias-common.html
  - https://docs.aws.amazon.com/Route53/latest/APIReference/API_AliasTarget.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/routing-to-ec2-instance.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/History.html
  - https://aws.amazon.com/route53/pricing/
preQuestions:
  - "You want the bare domain example.com (no www) to point at an Application Load Balancer, whose IP addresses change over time. Which DNS record type would you create, and why can't it be a CNAME?"
  - "You run `dig example.com` against a Route 53 alias record that points at a load balancer. What record type does dig show in the answer: ALIAS, CNAME or A?"
---

# Route 53 Alias Records vs CNAME

## The problem

AWS front doors such as load balancers, CloudFront distributions, API Gateway custom domains and S3 website endpoints give you a **DNS name**, not a stable IP address. An Application Load Balancer, for example, adds and removes nodes as it scales, so its IPs change without notice. Hard-coding those IPs in an A record would break the next time AWS changes them.

Standard DNS has one tool for "this name is really that other name": the **CNAME**. It works for `www.example.com`, but the DNS standard forbids a CNAME at the **zone apex** (`example.com`), because the apex must also hold the zone's NS and SOA records, and a CNAME can't share its name with any other record. A CNAME also costs an extra round trip, because the resolver must look up the target name afterwards.

Route 53's answer is the **alias record**: a Route 53-only extension that points a name at an AWS resource, or at another record in the same hosted zone, and answers with that target's addresses directly.

## Mechanism: who does the second lookup?

```mermaid
sequenceDiagram
    participant C as Client resolver
    participant R as Route 53 name server
    participant O as Other authoritative DNS
    Note over C,R: CNAME www to app.partner.net
    C->>R: A query for www.example.com
    R-->>C: CNAME app.partner.net
    C->>O: A query for app.partner.net
    O-->>C: A 198.51.100.7
    Note over C,R: Alias apex to an ALB
    C->>R: A query for example.com
    R->>R: look up current ALB addresses internally
    R-->>C: A 203.0.113.10 and 203.0.113.11
```

With a CNAME, the **client's resolver** follows the chain. With an alias, **Route 53 follows it internally** and returns ordinary A or AAAA records. Three consequences follow:

1. **The apex works.** The alias at `example.com` is an A record as far as DNS is concerned, so it doesn't conflict with NS and SOA.
2. **Route 53 tracks changes.** When the load balancer's IPs change, Route 53 starts answering with the new ones. You never edit the record.
3. **Clients can't tell.** `dig` and `nslookup` show an alias as the type you chose, such as A or AAAA. The "alias" flag is visible only in the Route 53 console or API, for example `list-resource-record-sets`.

An alias record stores an **AliasTarget** with three fields:

- `DNSName`: the target, such as `my-alb-123.us-east-1.elb.amazonaws.com`.
- `HostedZoneId`: the *target's* zone. For CloudFront it is always `Z2FDTNDATAQYW2`.
- `EvaluateTargetHealth`: whether the record inherits the target's health.

## Alias vs CNAME, rule by rule

| | Alias | CNAME |
|---|---|---|
| Points to | Supported AWS resources, or a record of the **same type in the same hosted zone** | Any DNS name, at any provider |
| Zone apex | Allowed | Never allowed |
| Answers when | Query **name and type** both match | Name matches, whatever type was asked |
| TTL | Can't be set for an AWS target (Route 53 uses the resource's default). For a same-zone target, it uses that record's TTL | You choose it |
| Query price | **Free** when the target is an AWS resource | Charged. A CNAME to a name in Route 53 is billed as **two** queries |
| Health | `EvaluateTargetHealth` | Needs a separate health check |

**Supported alias targets** include:

- ELB load balancers (ALB, NLB, CLB)
- CloudFront distributions
- API Gateway custom domains
- S3 buckets configured as static websites
- VPC interface endpoints
- Global Accelerator
- Elastic Beanstalk environments with a regionalized name (`env.us-west-2.elasticbeanstalk.com`)
- App Runner, AppSync and OpenSearch custom domains
- another record in the same zone, of any type except NS and SOA

As of 2025, VPC Lattice service domains are on the list too, added in June 2025 according to the doc history. **EC2 instances and RDS endpoints are not on the list.** For EC2, use an A record with an Elastic IP. For RDS, use a CNAME on a subdomain such as `db.example.com`.

### Target-specific rules the exam likes

- **S3 website:** the record name must equal the bucket name. Since bucket names are globally unique, a weighted or failover group can hold **only one** alias to an S3 bucket.
- **CloudFront:** the distribution must list the record name as an **alternate domain name**. You can't create a CloudFront alias in a **private hosted zone**, and you can't set `EvaluateTargetHealth` to true on it.
- **Cross-account targets** work. The console just won't list them, so you paste the target's DNS name.

## Evaluate Target Health

Setting `EvaluateTargetHealth` to Yes makes the alias record **inherit the health of its target**. It matters only when Route 53 has a choice to make, which means failover, weighted, latency, geolocation and the other non-simple policies. With **simple** routing it has **no effect**, because a lone record is returned whether or not it is healthy.

For an **ALB or NLB**, the rule is strict. The load balancer counts as healthy only if **every target group that contains targets has at least one healthy target**. A target group with **no registered targets counts as unhealthy**. For a Classic Load Balancer or a Beanstalk environment, it is unhealthy when no instances are healthy or the LB itself is unhealthy. For S3, API Gateway, VPC interface endpoints and Global Accelerator, AWS says the setting gives no operational benefit, because those services are highly available by design. Use a Route 53 health check if you need failover there. The full health logic is in [[aws-047-route53-health-checks-failover|health checks & failover]].

## When to use which

- **Alias** whenever the target is a supported AWS resource. It is mandatory at the apex, free to query and maintenance-free. It is also the natural building block for nesting routing policies, where an alias points at another record group in the same zone (see [[aws-048-route53-routing-policies|routing policies]]).
- **CNAME** when the target is outside AWS, or is an AWS endpoint that isn't an alias target, such as RDS. A CNAME also works when the target name lives in a *different* hosted zone, which an alias can't reference.
- **Plain A record** for an EC2 instance with an Elastic IP. In production, prefer a load balancer and an alias.

## Worked scenario: apex to an ALB, plus a partner subdomain

You own `example.com`. The apex and `www` must reach an internet-facing ALB in us-east-1, which has IPv4 and IPv6 (dualstack). `shop.example.com` must reach a SaaS storefront at `stores.partner-saas.net`.

```json
{
  "Changes": [
    { "Action": "UPSERT", "ResourceRecordSet": {
        "Name": "example.com", "Type": "A",
        "AliasTarget": {
          "DNSName": "web-alb-1234.us-east-1.elb.amazonaws.com",
          "HostedZoneId": "Z35SXDOTRQ7X7K",
          "EvaluateTargetHealth": true } } },
    { "Action": "UPSERT", "ResourceRecordSet": {
        "Name": "example.com", "Type": "AAAA",
        "AliasTarget": {
          "DNSName": "web-alb-1234.us-east-1.elb.amazonaws.com",
          "HostedZoneId": "Z35SXDOTRQ7X7K",
          "EvaluateTargetHealth": true } } },
    { "Action": "UPSERT", "ResourceRecordSet": {
        "Name": "shop.example.com", "Type": "CNAME", "TTL": 300,
        "ResourceRecords": [ { "Value": "stores.partner-saas.net" } ] } }
  ]
}
```

For `www`, you could alias to the ALB again, or alias to the `example.com` A record in the same zone. Either way the queries stay free. `HostedZoneId` here is the ALB's Regional zone ID, which you take from `describe-load-balancers` (the value shown is illustrative). Then check the result (illustrative output):

```
$ dig +noall +answer example.com A
example.com.        60  IN  A      203.0.113.10
example.com.        60  IN  A      203.0.113.11
$ dig +noall +answer shop.example.com A
shop.example.com.  300  IN  CNAME  stores.partner-saas.net.
stores.partner-saas.net. 60 IN A   198.51.100.7
```

Notice that the alias shows up as plain A records, with the load balancer's own TTL. The CNAME shows the redirect, then a second answer that came from the partner's DNS. Route 53 bills one query for `shop` and the partner's provider may bill the second. Every `example.com` query costs nothing.

## Exam tips & traps

- **Stem keywords:** "zone apex", "naked or root domain", "point example.com to a load balancer, CloudFront or S3 website", "reduce DNS query cost" → **Alias A (and AAAA)** record.
- **Classic wrong answer:** "CNAME for example.com". It is never allowed at the apex, with any DNS provider.
- "Set a 60-second TTL on the alias to the ALB" is wrong. You **can't set a TTL** on an alias to an AWS resource.
- **Not alias targets:** EC2 (use an A record with an EIP), RDS (use a CNAME), and hostnames outside AWS (use a CNAME). An alias also can't reference a record in a different hosted zone.
- **CloudFront:** requires an alternate domain name equal to the record name, can't be aliased in a private zone, and has no Evaluate Target Health.
- **Evaluate Target Health** does nothing under simple routing. For an ALB, one target group with only unhealthy targets, or with **no** targets, makes the whole ALB unhealthy.
- **Numbers:** alias queries to AWS resources cost $0. A CNAME to a Route 53 name is billed as 2 queries.
