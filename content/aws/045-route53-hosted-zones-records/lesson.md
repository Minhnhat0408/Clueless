---
id: aws-045-route53-hosted-zones-records
domain: aws
title: "Route 53 Fundamentals, Hosted Zones & Record Types"
order: 45
section: "Route 53"
sources:
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/hosted-zones-working-with.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/SOA-NSrecords.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/hosted-zone-public-considerations.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/hosted-zone-private-considerations.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/hosted-zone-private-associate-vpcs-different-accounts.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/hosted-zone-private-public-dns-fallback.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/hosted-zone-tiers.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/domain-register.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/ResourceRecordTypes.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/routing-policy.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/DNSLimitations.html
  - https://aws.amazon.com/route53/pricing/
  - https://aws.amazon.com/about-aws/whats-new/2026/11/route-53-public-dns-fallback/
  - https://aws.amazon.com/about-aws/whats-new/2026/11/route-53-affinity-routing/
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/welcome-dns-service.html
preQuestions:
  - "You delete a Route 53 public hosted zone by mistake, then recreate it with exactly the same records. Does your domain start resolving again on its own? Why or why not?"
  - "A VPC is associated with a private hosted zone named example.com that holds only db.example.com. An instance in that VPC looks up www.example.com, which exists in public DNS. What answer does it get?"
---

# Route 53 Fundamentals, Hosted Zones & Record Types

## The problem: two jobs hidden behind one name

"We use Route 53" can mean two unrelated things. Route 53 is a **domain registrar**: you pay it yearly to own `example.com`, and it tells the `.com` registry which name servers are authoritative for that name. Route 53 is also an **authoritative DNS service**: it runs the name servers that hold your records and answer queries. The two are independent. You can register with one company and host DNS with another, and [[aws-049-route53-interoperability-dnssec|the interoperability lesson]] walks through every combination. This lesson is about the hosting side: **hosted zones** and the records inside them.

A **hosted zone** is a container of records for one domain and its subdomains, and it has the same name as the domain. It comes in two flavours that behave very differently:

- A **public hosted zone** answers anyone on the internet.
- A **private hosted zone** answers only queries that come from VPCs you have associated with it.

## Mechanism 1: a public hosted zone

When you create a public hosted zone, Route 53 does two things automatically.

1. It assigns a **delegation set** of **four name servers**, with names like `ns-2048.awsdns-64.com`, `…awsdns-65.net`, `…awsdns-66.org` and `…awsdns-67.co.uk`. The NS record at the zone apex lists them. Nothing reaches this zone until the parent (the `.com` registry, via your registrar) has NS records pointing at these four servers.
2. It creates an **SOA record** (start of authority). For you, the important field is the last one, the **minimum TTL**. A resolver that gets NXDOMAIN ("no such name") or NODATA ("name exists, but not this type") caches that negative answer for the **lesser** of the SOA minimum and the SOA record's own TTL. The default SOA TTL is 900 seconds.

The four name servers belong to *that zone*, not to your domain. Two zones with the same name get different name servers, and Route 53 never answers from a zone the registrar doesn't point to. So if you delete a zone and recreate it, the new zone gets **new name servers**, and the domain stays broken until you update the NS records at the registrar. If you manage many domains and want one fixed set of name servers for all of them, create a **reusable delegation set**. It is available through the API only, not the console.

**Subdomain delegation** works the same way, one level down. Create a separate hosted zone `dev.example.com`, often in another team's account. Then add an NS record named `dev` in the `example.com` zone, listing the child zone's four name servers.

![Resolver queries root, .com and Route 53 name servers, then reaches the web server](https://docs.aws.amazon.com/images/Route53/latest/DeveloperGuide/images/how-route-53-routes-traffic.png)
*Figure: How a resolver reaches a Route 53 name server, which is why the registrar's NS records must point at the zone. Source: [Route 53 Developer Guide: What is Amazon Route 53?](https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/welcome-dns-service.html)*

## Mechanism 2: a private hosted zone

```mermaid
flowchart TB
    ec2["EC2 in VPC A"] --> res["VPC Resolver at VPC CIDR base +2"]
    res --> rule{"Forwarding rule for this name?"}
    rule -->|"yes"| fwd["Forward to target DNS, rule wins"]
    rule -->|"no"| match{"Associated private zone matches?"}
    match -->|"no"| pub["Recursive lookup on public DNS"]
    match -->|"yes, most specific zone"| look{"Name in that zone?"}
    look -->|"yes"| ans["Answer from private zone"]
    look -->|"no"| nx["NXDOMAIN, no public retry by default"]
```

A private hosted zone has no public name servers. Instead, the **VPC Resolver** answers from it. That is the Amazon-provided DNS server at the VPC CIDR base + 2, older docs call it the Route 53 Resolver, and [[aws-020-vpc-fundamentals-subnets|the VPC lesson]] covers the two VPC DNS attributes it needs. For each query, the Resolver works like this:

1. A **Resolver forwarding rule** for the same domain beats the private zone. The query is forwarded, and the zone is never consulted.
2. Otherwise the Resolver looks for an associated private zone whose name equals the query name or is a parent of it. If several match, the **most specific** wins (`accounting.example.com` beats `example.com`).
3. If no zone matches, the query goes to public DNS as normal.
4. If a zone matches but doesn't contain the name, the answer is **NXDOMAIN**. The Resolver does *not* retry on public DNS. If the name exists but not the requested type, the answer is NODATA.

Step 4 is the classic surprise. Once a private `example.com` zone is associated, that zone is authoritative for the *whole* domain inside the VPC. **On the exam**, the fix is to copy into the private zone every public record the VPC still needs. **As of November 2026**, a private zone on the paid `ADVANCED` tier can turn on **public DNS fallback**, which makes the Resolver retry missing names on public DNS. It is off by default, so the exam behaviour is still the default behaviour.

### Associating VPCs

You can associate a private zone with VPCs in any Region and in other accounts, up to 300 VPCs per zone. Within one account, the console does it. **Across accounts, the console can't do it.** Use the CLI, SDK or API:

1. The zone owner's account runs `CreateVPCAssociationAuthorization` once for each VPC.
2. The VPC owner's account runs `AssociateVPCWithHostedZone`.
3. Optionally, delete the authorization afterwards. The association stays, but you can't re-associate later without a new authorization.

## Consequences and trade-offs

- **Split-view (split-horizon) DNS.** Create a public and a private zone with the same name. Inside associated VPCs, `www.example.com` can point to an internal load balancer. On the internet, it points to the public one. The cost is two copies of every shared record, unless you pay for fallback.
- **Routing policies.** Private zones support simple, failover, weighted, latency, geolocation, geoproximity and multivalue. **IP-based routing is not supported** in a private zone. (AZ-affinity is covered in [[aws-048-route53-routing-policies|routing policies]].)
- **Price (illustrative, us-east-1 list prices).**
  - A hosted zone costs $0.50 per month for each of the first 25 and $0.10 per month after that. A zone deleted within 12 hours of creation isn't charged.
  - Standard queries to public zones cost $0.40 per million for the first billion each month.
  - Queries to private hosted zones are free, except queries to AZ-affinity records.
  - An Advanced zone adds $5 per month.
- **Quotas.** The defaults are 500 hosted zones per account and 10,000 records per zone. Both can be raised, and extra records are billed.

## Record types you will see

| Type | Holds | Note |
|---|---|---|
| A / AAAA | IPv4 / IPv6 address | Can be a Route 53 **alias** |
| CNAME | Another name | Never at the zone apex |
| MX | Mail servers with a priority | |
| TXT | Free text | Domain verification, SPF, DKIM |
| NS | Name servers | Zone apex, or subdomain delegation |
| SOA | Zone metadata | Negative-cache TTL |
| CAA | CAs allowed to issue certificates | Matters for ACM |
| DS | Hash of a child zone's key | DNSSEC chain of trust |
| PTR, SRV, NAPTR, SPF, SSHFP, TLSA, HTTPS, SVCB | Specialised uses | Know that they exist |

On top of these, Route 53 has its own extension, the **alias record**: see [[aws-046-route53-alias-vs-cname|Alias vs CNAME]].

## When to use which

- **Use a public zone** for anything users on the internet must resolve.
- **Use a private zone** for internal names such as `db.corp.internal`, or to override public answers inside VPCs.
- **Don't** put internal names in a public zone: anyone could enumerate your private IPs.
- If on-premises DNS already owns a domain, a forwarding rule may fit better than a private zone, and the rule wins whenever both exist.

## Worked scenario: an internal zone shared with a second account

Account A (111111111111) owns the private zone `corp.internal`, already associated with VPC `vpc-aaa`. Account B (222222222222) has `vpc-bbb` in eu-west-1, which must resolve `db.corp.internal`.

```bash
# In account A: create the zone (it must start with one VPC)
aws route53 create-hosted-zone --name corp.internal \
  --caller-reference 2026-12-14-corp \
  --vpc VPCRegion=us-east-1,VPCId=vpc-aaa \
  --hosted-zone-config PrivateZone=true

# Still in account A: allow vpc-bbb to be associated
aws route53 create-vpc-association-authorization \
  --hosted-zone-id Z0123EXAMPLE --vpc VPCRegion=eu-west-1,VPCId=vpc-bbb

# In account B: perform the association
aws route53 associate-vpc-with-hosted-zone \
  --hosted-zone-id Z0123EXAMPLE --vpc VPCRegion=eu-west-1,VPCId=vpc-bbb
```

From an instance in `vpc-bbb` (illustrative output):

```
$ dig +short db.corp.internal
10.20.3.15
$ dig +short wiki.corp.internal      # not in the zone
$                                    # NXDOMAIN, no public retry
```

If `db.corp.internal` still doesn't resolve, check three things: the two DNS attributes on `vpc-bbb`, a forwarding rule for `corp.internal` that would override the zone, and a custom DNS server in the DHCP options that bypasses the base + 2 Resolver.

## Exam tips & traps

- **"Internal names resolvable only inside our VPCs"** → a private hosted zone associated with those VPCs. **"VPC in another account"** → `CreateVPCAssociationAuthorization` plus `AssociateVPCWithHostedZone` via CLI/API. "Do it in the console" is the wrong answer.
- **"Same name, internal answer inside the VPC, public answer outside"** → split-view: a public zone and a private zone with the same name.
- **Classic wrong answer:** "a name missing from the private zone falls back to the public zone". By default you get **NXDOMAIN**. Fallback exists only as an opt-in on the Advanced tier, since November 2026.
- **Recreated hosted zone** = new four name servers, so you must update the registrar's NS records.
- **"Delegate `dev.example.com` to another team"** → a separate hosted zone plus an **NS record** in the parent zone.
- A **forwarding rule beats a private zone** for the same name. IP-based routing is **not** allowed in a private zone.
- **Numbers:** 4 name servers per zone; $0.50 per zone per month for the first 25; no charge if deleted within 12 hours; 500 zones and 10,000 records per zone by default; 300 VPCs per private zone; private-zone queries are free.
