---
id: aws-048-route53-routing-policies
domain: aws
title: "Route 53 Routing Policies"
order: 48
section: "Route 53"
sources:
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/routing-policy.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/routing-policy-multivalue.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/routing-policy-weighted.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/resource-record-sets-values-weighted.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/routing-policy-latency.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/routing-policy-geo.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/routing-policy-geoproximity.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/routing-policy-ipbased.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/routing-policy-azaffinity.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/routing-policy-edns0.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/health-checks-how-route-53-chooses-records.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/History.html
  - https://aws.amazon.com/route53/pricing/
  - https://aws.amazon.com/about-aws/whats-new/2026/11/route-53-affinity-routing/
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/dns-failover-complex-configs.html
preQuestions:
  - "You create two weighted records for the same name, one with weight 0 and one with weight 0. What share of traffic does each get: none, half, or does Route 53 reject the configuration?"
  - "With geolocation routing, you create records for the United States and for Europe only. A user in Japan looks up your name. Which record do they get?"
---

# Route 53 Routing Policies

## The problem: several records, one name

Once a name has more than one possible answer, such as two Regions, two app versions or a dozen web servers, Route 53 needs a rule for picking. That rule is the record's **routing policy**. You create several records with the **same name and type**, give each one a unique **set identifier**, and choose the same policy for all of them. The previous lessons covered **simple**, which has one record and no health checks, and **failover**, which is active-passive ([[aws-047-route53-health-checks-failover|health checks & failover]]). This lesson covers the rest.

Two mechanics apply to every policy here:

- **Health checks combine with any of them.** Route 53 first picks a record by the policy. If that record is unhealthy, it picks again. If none is healthy, it treats all of them as healthy. A record with no health check is always healthy.
- **Location comes from an IP address.** Geolocation, geoproximity, latency and IP-based routing all need to know where the user is. Route 53 normally sees only the *resolver's* IP. When the resolver supports the **EDNS0 client-subnet** extension, it forwards a truncated version of the user's IP, and Route 53 uses that instead.

## Mechanism, policy by policy

```mermaid
flowchart LR
    q["What should the answer depend on?"] --> a["Nothing but health"]
    q --> b["A fixed percentage"]
    q --> c["Network speed to AWS"]
    q --> d["Where the user is"]
    q --> e["Distance, with a dial"]
    q --> f["Client IP ranges you know"]
    q --> g["Client's own AZ, inside AWS"]
    a --> A["Multivalue answer"]
    b --> B["Weighted"]
    c --> C["Latency"]
    d --> D["Geolocation"]
    e --> E["Geoproximity plus bias"]
    f --> F["IP-based"]
    g --> G["AZ-affinity"]
```

**Multivalue answer.** You create one record per resource, each with its own health check. Route 53 returns **up to 8 healthy records** chosen at random, and different resolvers get different sets. If 8 or fewer are healthy, every query gets all of them. If **all are unhealthy**, it still returns up to 8 of them. Compared with a simple record that holds many IPs, the difference is health checking. AWS states plainly that it is *not a substitute for a load balancer*. It is DNS-level load sharing.

**Weighted.** Each record has a weight from **0 to 255**, and its share of answers is weight ÷ sum of weights. Weights of 1 and 255 send 1/256 of answers to the first record. Weight **0** means "only if every non-zero record is unhealthy". If **all** weights are 0, traffic is split evenly, so you can't switch a group off by accident. Every record in the group must have the same TTL. When the group includes an alias to an ELB, AWS asks for a 60 s TTL on the non-alias records, so that the weights stay accurate.

**Latency.** You tag each record with the **AWS Region** of its resource. Route 53 answers with the Region that has the lowest latency *for that user*, based on latency measurements between users and AWS data centres collected over time. The same user can be sent to Oregon this week and Singapore next week. For a non-AWS server, the real latency can differ from AWS's data, even if the server sits in the same city as a Region.

**Geolocation.** You tag records with a **continent, country or US state**, or with **Default**. The most specific match wins, so a Canada record beats a North America record for Canadian users. Some IPs can't be mapped to any location. Queries from those IPs, and from places you didn't cover, get the Default record. **Without a Default, they get no answer.** The point is *where the user is*, not what is nearest or fastest. Typical uses are language, distribution rights and pinning each country to a predictable endpoint.

**Geoproximity.** Route 53 routes to the **nearest** resource. AWS resources are located by Region or Local Zone group, and other resources by latitude and longitude. A **bias** from −99 to +99 stretches or shrinks a resource's catchment area:

- biased distance = actual distance × (1 − bias/100)
- With +50, a server 150 km away counts as 75 km, so it beats an unbiased server at 100 km.

AWS advises moving the bias in small steps, because many users sit near the borders. **On the exam**, geoproximity requires **Traffic Flow**, the visual policy editor, which costs $50 per policy record per month. **As of 2026**, normal records can use geoproximity too (added to the console in January 2024). Only the map view remains Traffic Flow-only.

**IP-based.** You upload CIDR blocks of up to /24 for IPv4 or /48 for IPv6, group them into named **CIDR locations** such as `isp-a-tokyo`, and group the locations into a **CIDR collection**. Each record points at one location, and the `*` location catches everything else. Use it when you know your clients' networks better than any geo database does, for example to send one ISP's subscribers to an endpoint that is cheap or fast for them. It is the only policy that **isn't supported in private hosted zones**.

**AZ-affinity (new, November 2026).** For queries that arrive through the VPC Resolver, Route 53 knows the client's Availability Zone. It answers with the first healthy match, in this order: **AZ ID → Zone Group → Region → Partition → Global**. That keeps traffic inside one AZ, which lowers latency and cross-AZ data charges. Internet queries match only the Global record. It postdates the SAA-C03 question pool, so treat it as background.

## Consequences and trade-offs

- **DNS caching blurs percentages.** Weights act on DNS answers, not requests. A big corporate resolver caching one answer can send thousands of users to the same target.
- **Price per million queries (illustrative, first billion per month):**

  | Policy | Price |
  |---|---|
  | Standard (simple, weighted, failover, multivalue) | $0.40 |
  | Latency | $0.60 |
  | Geolocation and geoproximity | $0.70 |
  | IP-based | $0.80 |
  | AZ-affinity | $2.40, billed even in private zones |

  Alias A/AAAA queries to supported AWS resources are free under the standard policies.
- **Policies nest.** An alias record can target another record group *in the same hosted zone*. A latency record can point at a weighted group, which can point at failover pairs. Set Evaluate Target Health on the aliases, and an unhealthy branch drops out. Traffic Flow builds the same trees visually.

![Latency records as aliases to weighted records, each weighted record with its own health check](https://docs.aws.amazon.com/images/Route53/latest/DeveloperGuide/images/hc-latency-alias-weighted.png)
*Figure: Nested routing: latency alias records pointing at weighted records, each with a health check. Source: [Route 53 Developer Guide: Creating complex configurations with health checks](https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/dns-failover-complex-configs.html)*

## When to use which, and when not

- **Weighted:** canary and blue/green releases, or migrating gradually. **Not** for keeping users in one country.
- **Latency:** active-active multi-Region where speed matters most. **Not** for compliance, because the answer can change week to week.
- **Geolocation:** legal, licensing or language requirements tied to the user's country. Always add a Default record.
- **Geoproximity:** "send more of the traffic near Region X to Region X" without changing the app.
- **Multivalue:** a handful of servers with no load balancer. **Not** a replacement for an ELB.
- **IP-based:** known ISP or corporate CIDRs. **Not** in private zones.

## Worked scenario: a canary that respects geography

A streaming company runs `play.example.com` in us-east-1 and eu-central-1. For licensing reasons, users in Germany must hit eu-central-1. Everyone else uses whichever Region has the lowest latency. A new version, v2, is being canaried at 5% in eu-central-1.

```
play.example.com  geolocation  Germany  -> alias eu-v2-split.play.example.com
play.example.com  geolocation  Default  -> alias lat.play.example.com

lat.play.example.com  latency  us-east-1     -> alias us-alb    EvaluateTargetHealth=Yes
lat.play.example.com  latency  eu-central-1  -> alias eu-v2-split.play.example.com

eu-v2-split.play.example.com  weighted  w=95 -> alias eu-alb-v1   EvaluateTargetHealth=Yes
eu-v2-split.play.example.com  weighted  w=5  -> alias eu-alb-v2   EvaluateTargetHealth=Yes
```

Here is how some queries resolve (illustrative):

- A resolver in Berlin sends EDNS0 client-subnet `203.0.113.0/24`, which maps to Germany. The answer is v1 about 95% of the time and v2 about 5%.
- A user in Brazil matches no country rule, so the query falls to Default and then to latency, which probably picks us-east-1.
- A Brazilian user whose IP can't be mapped also lands on Default. Without that record, they would get an empty answer.
- If every v2 target fails, Evaluate Target Health marks the 5% branch unhealthy, and all German traffic goes to v1 with no change needed.

The cost per million queries is the geolocation price for the first hop. The alias hops to AWS targets add nothing.

## Exam tips & traps

- **Stem keywords:**
  - "Send 10% of traffic to the new version" or "A/B test" → **weighted**.
  - "Lowest latency" or "best performance across Regions" → **latency**.
  - "Users in country X must…", "restrict content by country" or "localise language" → **geolocation**.
  - "Shift more traffic toward one Region" or "expand a Region's area" → **geoproximity with bias**.
  - "Return several healthy IPs without a load balancer" → **multivalue**.
  - "Route a specific ISP or network" → **IP-based**.
- **Classic wrong answers:**
  - Geolocation for "closest" or "fastest". Geolocation is *where the user is*, geoproximity is *near*, and latency is *fast*.
  - Multivalue as a load balancer replacement.
  - Assuming weight 0 is never used. It takes over if all non-zero records are unhealthy, and all-zero weights split evenly.
- **Geolocation without a Default** → some users get no answer.
- **Numbers:** multivalue returns up to **8**; weights **0–255**; bias **−99 to +99**; IP-based CIDRs up to **/24** (IPv4) or **/48** (IPv6); Traffic Flow costs **$50** per policy record per month.
