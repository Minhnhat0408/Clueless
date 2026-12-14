---
id: aws-084-transit-gateway
domain: aws
title: "AWS Transit Gateway"
order: 84
section: "Hybrid Environments & Migration"
sources:
  - https://docs.aws.amazon.com/vpc/latest/tgw/how-transit-gateways-work.html
  - https://docs.aws.amazon.com/vpc/latest/tgw/tgw-transit-gateways.html
  - https://docs.aws.amazon.com/vpc/latest/tgw/tgw-vpc-attachments.html
  - https://docs.aws.amazon.com/vpc/latest/tgw/tgw-peering.html
  - https://docs.aws.amazon.com/vpc/latest/tgw/tgw-best-design-practices.html
  - https://docs.aws.amazon.com/vpc/latest/tgw/transit-gateway-quotas.html
  - https://docs.aws.amazon.com/vpc/latest/tgw/tgw-nat.html
  - https://docs.aws.amazon.com/vpc/latest/tgw/doc-history.html
  - https://docs.aws.amazon.com/vpn/latest/s2svpn/vpn-limits.html
  - https://aws.amazon.com/transit-gateway/pricing/
preQuestions:
  - "Twenty VPCs and one on-premises VPN must all reach each other. With VPC peering, how many peering connections would the VPCs alone need, and could they share the single VPN?"
  - "Dev and prod VPCs are attached to the same transit gateway, and both must reach a shared-services VPC. Can you stop dev talking to prod without touching any security group?"
---
# AWS Transit Gateway

## The problem: meshes don't scale

[[aws-083-vpc-peering|VPC peering]] is cheap and fast, but it is **one-to-one and non-transitive**. Twenty VPCs that all talk to each other need 20 × 19 / 2 = **190** peerings, each with routes on both sides. Peering also allows **no edge-to-edge routing**, so the VPCs can't share one VPC's Site-to-Site VPN or Direct Connect link. Before transit gateways, every VPC needed its own VPN, or you ran a "transit VPC" of self-managed router instances.

## The mechanism

An **AWS Transit Gateway (TGW)** is a **Regional, highly available virtual router**, managed by AWS, that works at **layer 3**. You connect things to it once, and it routes packets between them **transitively**: VPC A → TGW → VPN → data centre works.

### Attachments

Each connection is an **attachment**, and every attachment is both a source and a destination of packets. Attachment types include:

- **VPC**;
- **Site-to-Site VPN** ([[aws-085-site-to-site-vpn|Site-to-Site VPN]]);
- **Direct Connect gateway**, via a transit virtual interface ([[aws-086-direct-connect|Direct Connect]]);
- **TGW peering**, to another transit gateway in the same or another Region;
- **Connect**, which uses GRE and BGP for SD-WAN appliances.

A **VPC attachment** works like this:

- For each AZ you enable, you pick **exactly one subnet**. The TGW places an ENI there, using one IP.
- Traffic can then reach **every subnet in that AZ**. AZs with no attachment subnet can't be reached directly.
- AWS recommends a **separate small subnet (for example /28)** per attachment, and **several AZs** for availability.
- One VPC attachment carries up to **100 Gbps per AZ in each direction**.

**Two route tables are involved.** The VPC's own route table still needs a route that sends remote CIDRs to the TGW (for example `10.0.0.0/8 → tgw-…`). Inside the TGW, its **own route tables** pick the next attachment.

### TGW route tables: association and propagation

This is the core of the exam's segmentation questions.

- **Association** answers: *when a packet arrives **from** this attachment, which TGW route table do I look it up in?* Each attachment is associated with **exactly one** route table.
- **Propagation** answers: *which route tables **learn my** routes?* A VPC attachment propagates its CIDRs, and VPN or DX attachments using BGP propagate the on-premises prefixes. An attachment can propagate into **many** tables.
- **Static routes** can be added by hand. When a static and a propagated route have the same destination, the **static route wins**. A **blackhole** route drops matching traffic.

By default, a new TGW has one **default route table**. Every attachment is associated with it **and** propagates into it, so everything reaches everything. To segment, create more tables:

```mermaid
flowchart LR
    devA["Dev VPC attachment"] -->|"associated"| rtDev["RT-dev: shared + on-prem routes only"]
    prodA["Prod VPC attachment"] -->|"associated"| rtProd["RT-prod: shared + on-prem routes only"]
    sharedA["Shared VPC attachment"] -->|"associated"| rtShared["RT-shared: dev + prod + on-prem routes"]
    sharedA -.->|"propagates into"| rtDev
    sharedA -.->|"propagates into"| rtProd
    devA -.->|"propagates into"| rtShared
    prodA -.->|"propagates into"| rtShared
```

Dev's packets are looked up in RT-dev, which holds no prod routes, so they can't reach prod. The shared VPC's table knows both sides. No security group had to change.

### Peering transit gateways

A TGW is **Regional**. To connect Regions, create a **TGW peering attachment** (request, then accept):

- **Peering attachments support static routes only.** Nothing propagates across them, so you add routes pointing at the peering attachment by hand.
- Inter-Region traffic is **encrypted** and rides the same backbone as inter-Region VPC peering.
- Route 53 Resolver can't resolve the other Region's private DNS names across the peering.
- Use **unique ASNs** for peered TGWs. Only **one** peering can exist between the same two TGWs.

### ECMP for VPN bandwidth

One standard VPN tunnel carries up to **1.25 Gbps**. A TGW can spread traffic across several tunnels and VPN connections with **equal-cost multi-path (ECMP)** routing, adding up their bandwidth. ECMP is a transit gateway option (**VPN ECMP support**) and needs **dynamic (BGP) VPNs**: static VPNs can't use it. It also doesn't work over TGW peering or between VPC attachments.

### Appliance mode

A TGW normally keeps traffic in the source's AZ when it can. Suppose you route traffic through a **stateful firewall** in an inspection VPC. The request might pass the firewall in AZ-a while the reply comes back through AZ-b, and that firewall drops it as unknown. **Appliance mode** on the inspection VPC's attachment pins both directions of a flow to the **same AZ**.

![Appliance mode: both directions between two VPCs pass one appliance in a shared services VPC](https://docs.aws.amazon.com/images/vpc/latest/tgw/images/transit-gateway-appliance.png)
*Figure: appliance mode keeps both directions on one appliance. Source: [Transit Gateway guide: How transit gateways work](https://docs.aws.amazon.com/vpc/latest/tgw/how-transit-gateways-work.html)*

## Consequences and trade-offs

- **Cost.** You pay **per attachment-hour** plus **per GB of data processed**, charged to the account that owns the attachment or sends the data. Peering has neither charge, so for two or three VPCs a TGW is the more expensive choice.
- **Latency and MTU.** Every packet takes an **extra hop**. The TGW's MTU is **8,500 bytes**, while in-Region peering allows 9,001. When migrating from peering, update both VPCs together to avoid dropping jumbo packets.
- **Scale.** Default quotas: **5,000 attachments** per TGW, **20 route tables** per TGW, and **5** TGWs per account per Region (adjustable). There is a combined limit of **10,000 routes**, and a VPC can attach to at most **5** TGWs. One Direct Connect gateway connects to up to **6** TGWs.
- **Multi-account.** Share one TGW across accounts with **AWS RAM**. Other accounts then attach their own VPCs.
- **Centralised egress.** Spoke VPCs send `0.0.0.0/0` to the TGW, which forwards to an **egress VPC** with NAT gateways ([[aws-024-nat-part-1|NAT, Part 1]]). This means one set of NAT gateways instead of one per VPC.

**Exam era vs now.**

1. **Overlapping CIDRs.** On the exam, a TGW **can't** route between attachments with the same CIDR, and the answer for overlapping networks is PrivateLink. As of 2026, **1:1 NAT** (October 22, 2026) translates whole CIDRs on an attachment, for example `10.0.0.0/24 ↔ 100.64.1.0/24`. It is **static and stateless**, **IPv4 only**, and **can't be combined with appliance mode** on the same attachment.
2. **Security groups.** On the exam, only peering lets you reference another VPC's security group. Since September 2024, a TGW supports security group referencing in **inbound** rules between VPCs on the **same** TGW, but not across TGW peering.

## When to use it, and when not

- **Use it** for many VPCs across accounts, VPCs plus on-premises over one VPN or Direct Connect, segmentation (prod / dev / shared), centralised egress or inspection, and multi-Region hubs.
- **Don't use it** for two or three VPCs with no on-premises traffic: peering is cheaper and has no extra hop. Don't use it to expose a single service to many customer VPCs either: PrivateLink does that.

## Worked scenario: a VPN that every VPC can use

The setup is three VPCs (`10.1.0.0/16`, `10.2.0.0/16`, `10.3.0.0/16`) and a data centre (`192.168.0.0/16`).

1. Create the TGW with **ECMP support** enabled, and leave default association and propagation on.
2. Attach each VPC, using a /28 attachment subnet in each of two AZs.
3. Create **two BGP VPN connections** to the TGW, which gives four tunnels and lets ECMP add up their bandwidth.
4. In every VPC route table, add `192.168.0.0/16 → tgw-0abc` and `10.0.0.0/8 → tgw-0abc`.

The default TGW route table then fills itself (illustrative):

| Destination | Attachment | Type |
|---|---|---|
| 10.1.0.0/16 | vpc-1 | propagated |
| 10.2.0.0/16 | vpc-2 | propagated |
| 10.3.0.0/16 | vpc-3 | propagated |
| 192.168.0.0/16 | vpn-a, vpn-b (ECMP) | propagated (BGP) |

A packet from 10.1.4.20 to 192.168.7.9 follows this path:

1. The VPC route table sends it to the TGW.
2. The TGW looks it up in the route table associated with vpc-1, the default.
3. The route points to the VPN attachments, and ECMP picks a tunnel.

One VPN now serves all three VPCs, where peering would have needed three.

## Exam tips & traps

- **Stem keywords:** "hundreds of VPCs", "multiple accounts", "hub-and-spoke", "simplify a mesh of peering connections", "share a VPN or Direct Connect with many VPCs" → **Transit Gateway**.
- **Segmentation** ("dev must not reach prod, both reach shared services") → **multiple TGW route tables** with association and propagation.
- **Classic wrong answer:** "TGW peering propagates routes". It supports **static routes only**.
- **Classic wrong answer:** a TGW for two VPCs "at lowest cost". Use **peering**.
- **"Stateful firewall drops return traffic through the TGW"** → enable **appliance mode**.
- **"Increase VPN throughput beyond one tunnel"** → TGW + **ECMP** + **BGP**.
- **Numbers:** 1.25 Gbps per standard VPN tunnel. Up to 100 Gbps per VPC attachment per AZ. MTU 8,500. 5,000 attachments. 20 route tables. 1 DX gateway → up to 6 TGWs.
