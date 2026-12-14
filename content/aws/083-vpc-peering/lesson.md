---
id: aws-083-vpc-peering
domain: aws
title: "VPC Peering"
order: 83
section: "Advanced VPC Networking"
sources:
  - https://docs.aws.amazon.com/vpc/latest/peering/what-is-vpc-peering.html
  - https://docs.aws.amazon.com/vpc/latest/peering/vpc-peering-basics.html
  - https://docs.aws.amazon.com/vpc/latest/peering/vpc-peering-routing.html
  - https://docs.aws.amazon.com/vpc/latest/peering/vpc-peering-security-groups.html
  - https://docs.aws.amazon.com/vpc/latest/peering/vpc-peering-dns.html
  - https://docs.aws.amazon.com/vpc/latest/peering/vpc-peering-connection-quotas.html
  - https://docs.aws.amazon.com/vpc/latest/tgw/tgw-vpc-attachments.html
  - https://docs.aws.amazon.com/vpc/latest/tgw/tgw-nat.html
  - https://docs.aws.amazon.com/vpc/latest/tgw/doc-history.html
preQuestions:
  - "VPC A is peered with VPC B, and VPC A is also peered with VPC C. Every route table is configured. Can an instance in B reach an instance in C?"
  - "Two VPCs both use 10.0.0.0/16. You only need them to talk between two small subnets that don't overlap anything. Can you peer them?"
---
# VPC Peering

## The problem: VPCs are islands

A VPC is an isolated network ([[aws-020-vpc-fundamentals-subnets|VPC fundamentals]]). Two VPCs, even in the same account and Region, cannot exchange a single packet by default. Teams often split workloads across VPCs and accounts: shared services, prod, a partner's analytics. Before **VPC peering**, the options were going over the internet or running your own VPN instances between VPCs. Both add hardware to maintain, a bottleneck and a single point of failure.

## The mechanism

A **VPC peering connection** (`pcx-…`) is a private, **one-to-one** link between exactly two VPCs. The two VPCs can be in the **same or different accounts** and the **same or different Regions**. Instances then talk using **private IPv4 or IPv6 addresses**, as if they shared one network.

Peering is **not a gateway, VPN or appliance**. AWS implements it in the existing VPC network fabric, so there is **no single point of failure and no bandwidth bottleneck**. Inter-Region peering traffic is **encrypted**, stays on the **AWS global backbone** and never crosses the public internet.

### Setting it up: five steps, two sides

```mermaid
flowchart LR
    s1["1. Owner of A requests"] --> s2["2. Owner of B accepts within 7 days"]
    s2 --> s3["3. Routes on BOTH sides to pcx"]
    s3 --> s4["4. SG and NACL rules allow the peer"]
    s4 --> s5["5. Optional: DNS resolution support"]
```

1. **Request.** The owner of the *requester* VPC sends a request to the *accepter* VPC.
2. **Accept.** An unanswered request **expires after 7 days** (168 hours, not adjustable).
3. **Route on both sides.** Each owner adds a route to the **other VPC's CIDR** (or part of it) with the `pcx-` ID as target. Without a route in **each** VPC, no traffic flows, even though the connection shows `active`. A route added while the connection is still `pending-acceptance` sits in the **`blackhole`** state until acceptance.
4. **Open the firewalls.** Security groups and NACLs must allow the peer's traffic.
   - **Same Region:** an SG rule can reference the **peer's security group**, written as `123456789012/sg-1a2b3c4d` when the peer is another account.
   - **Different Regions:** you must use the peer's **CIDR block**.
   - If the peer deletes a referenced group, or the peering is deleted, the rule becomes **stale**.
5. **DNS (optional).** By default, an instance's **public DNS hostname** resolves to its **public IP**, even when queried from the peer. Enable **DNS resolution support** on the peering so it resolves to the **private IP** and traffic stays on the peering. For **inter-Region** peering you need this even with private RFC 1918 ranges. You also can't query the peer VPC's Amazon DNS server directly.

![Peering connection states from pending-acceptance to active, expired, rejected or deleted](https://docs.aws.amazon.com/images/vpc/latest/peering/images/peering-lifecycle-diagram.png)
*Figure: a request that is not accepted in time ends in the expired state. Source: [Amazon VPC Peering Guide: Peering connection basics](https://docs.aws.amazon.com/vpc/latest/peering/vpc-peering-basics.html)*

### What peering does NOT do

**1. It isn't transitive.** If A peers with B and A peers with C, **B cannot reach C through A**, whatever routes you write. A peering connection only carries traffic whose source and destination are the two VPCs it joins. B and C need their own peering.

```mermaid
flowchart LR
    B["VPC B 10.1.0.0/16"] <-->|"pcx-AB"| A["VPC A 10.0.0.0/16"]
    A <-->|"pcx-AC"| C["VPC C 10.2.0.0/16"]
    B -.->|"no path via A"| C
```

**2. No edge-to-edge routing.** VPC B can't use any of A's "edges":

- A's **internet gateway**;
- A's **NAT gateway or NAT instance** (see [[aws-024-nat-part-1|NAT, Part 1]]);
- A's **Site-to-Site VPN** or **Direct Connect** link to the data centre;
- A's **S3 or DynamoDB gateway endpoint**.

An **interface endpoint** in A is different: it is just a private IP, so B *can* reach it over the peering.

**3. No overlapping CIDRs.** If **any** CIDR block of one VPC (IPv4 or IPv6, primary or secondary) overlaps **any** CIDR block of the other, the peering **can't be created**. That holds even if you only meant to route the non-overlapping parts. This is why address planning matters on day one.

**4. Exactly one** peering can exist between the same two VPCs.

## Consequences and trade-offs

**Cost.** There is **no charge to create** a peering connection and **no hourly fee**. Data transfer **within one Availability Zone is free**, even across accounts. Data crossing AZs or Regions is charged at normal data-transfer rates. For two busy VPCs this is usually the cheapest private option.

**Performance.**

- Peering adds **no extra hop**.
- MTU is **9,001 bytes** (jumbo frames) within a Region and **8,500 bytes** across Regions.

**Scale is the weakness.**

- A full mesh of *n* VPCs needs **n × (n − 1) / 2** connections: 10 VPCs need 45 peerings, and 20 VPCs need 190. Each one needs routes on both sides.
- The default quota is **50 active peerings per VPC**, adjustable up to **125**. Each VPC can also have **25** outstanding requests.

Peering also can't share one VPN or Direct Connect link with many VPCs. Those two limits are what pushes larger estates to a transit gateway ([[aws-084-transit-gateway|Transit Gateway]]).

**Shared VPCs.** Only the **VPC owner** can create, accept or delete peerings. Participant accounts can't.

## When to use it, and when not

| Situation | Choice |
|---|---|
| A few VPCs, lowest cost and latency | **Peering** |
| Many VPCs, plus on-premises sharing one VPN or DX | **Transit Gateway** |
| Expose one service to many VPCs, possibly overlapping CIDRs | **PrivateLink** ([[aws-082-vpc-endpoints|VPC endpoints]]) |
| VPCs with overlapping CIDRs that need full connectivity | **Not peering**: re-address, or see below |

**Exam era vs now.** Two old contrasts between peering and a transit gateway have changed:

1. **Security group references.** On the exam, only peering lets you reference a peer VPC's security group. Since September 2024, a transit gateway also supports security group referencing, for **inbound** rules between VPCs attached to the **same** transit gateway.
2. **Overlapping CIDRs.** On the exam, overlapping VPCs can't be connected by peering *or* by a transit gateway. As of 2026 (October 22, 2026), transit gateway **1:1 NAT** can translate overlapping ranges.

Peering itself still rejects any overlap.

## Worked scenario: shared services for two app VPCs

A shared-services VPC `10.0.0.0/16` (logging, a package mirror) must be reachable from `app-1` (`10.1.0.0/16`) and `app-2` (`10.2.0.0/16`). The app VPCs must **not** reach each other. All three are in `eu-west-1`, in different accounts.

Peering's non-transitivity does the isolation for free: create `pcx-1` (shared ↔ app-1) and `pcx-2` (shared ↔ app-2), and no app-1 ↔ app-2 peering.

Route tables (illustrative):

| VPC | Destination | Target |
|---|---|---|
| shared | 10.1.0.0/16 | pcx-1 |
| shared | 10.2.0.0/16 | pcx-2 |
| app-1 | 10.0.0.0/16 | pcx-1 |
| app-2 | 10.0.0.0/16 | pcx-2 |

The log collector's SG in the shared VPC allows TCP 514 from `222233334444/sg-app1` and `333344445555/sg-app2`. That works because all three VPCs are in one Region.

Even if someone added `10.2.0.0/16 → pcx-1` in app-1, packets would stop at the shared VPC. Peering never forwards traffic between two other VPCs.

If app-2 later moved to `us-east-1`, its SG reference would have to become the CIDR `10.2.0.0/16`.

## Exam tips & traps

- **Stem keywords:** "connect two VPCs privately", "lowest cost", "different accounts or Regions", "traffic must not traverse the internet" → **VPC peering**.
- **"Peering is active but instances can't communicate"** → missing **routes on both sides**, or SG/NACL rules.
- **"A peers with B and C, B can't reach C"** → **not transitive**. Add B ↔ C, or use a transit gateway for many VPCs.
- **Classic wrong answer:** use the peer's IGW, NAT, VPN, DX or gateway endpoint. **No edge-to-edge routing.**
- **Classic wrong answer:** peer overlapping VPCs and route only the non-overlapping subnets. Creation **fails**.
- **Cross-Region SG rule** → reference the **CIDR**, not the peer's security group.
- **Numbers:** request expiry **7 days**. **50** active peerings per VPC (adjustable to 125). **1** peering per VPC pair. MTU **9,001** in-Region / **8,500** inter-Region. Free within one AZ.
