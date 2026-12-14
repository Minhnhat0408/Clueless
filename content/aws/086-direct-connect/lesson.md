---
id: aws-086-direct-connect
domain: aws
title: "AWS Direct Connect"
order: 86
section: "Hybrid Environments & Migration"
sources:
  - https://docs.aws.amazon.com/directconnect/latest/UserGuide/Welcome.html
  - https://docs.aws.amazon.com/directconnect/latest/UserGuide/dedicated_connection.html
  - https://docs.aws.amazon.com/directconnect/latest/UserGuide/hosted_connection.html
  - https://docs.aws.amazon.com/directconnect/latest/UserGuide/WorkingWithVirtualInterfaces.html
  - https://docs.aws.amazon.com/directconnect/latest/UserGuide/virtualgateways.html
  - https://docs.aws.amazon.com/directconnect/latest/UserGuide/resiliency_toolkit.html
  - https://docs.aws.amazon.com/directconnect/latest/UserGuide/MACsec.html
  - https://docs.aws.amazon.com/directconnect/latest/UserGuide/encryption-in-transit.html
  - https://docs.aws.amazon.com/directconnect/latest/UserGuide/lags.html
  - https://docs.aws.amazon.com/directconnect/latest/UserGuide/routing-and-bgp.html
  - https://docs.aws.amazon.com/directconnect/latest/UserGuide/limits.html
  - https://docs.aws.amazon.com/vpn/latest/s2svpn/private-ip-dx.html
preQuestions:
  - "Direct Connect traffic travels over a private fibre instead of the public internet. Is it encrypted by default?"
  - "VPC A in us-east-1 and VPC B in eu-west-1 are both associated with the same Direct Connect gateway, and your office reaches both. Can an instance in VPC A reach VPC B through that gateway?"
---
# AWS Direct Connect

## The problem

A Site-to-Site VPN ([[aws-085-site-to-site-vpn|Site-to-Site VPN]]) rides the public internet. Its latency changes with internet weather, and each standard tunnel tops out around 1.25 Gbps. That is fine for an office, but not for a trading platform that needs steady latency, or for a data centre that pushes tens of terabytes a day to AWS.

**AWS Direct Connect (DX)** replaces the internet hop with a **physical, dedicated network connection** between your network and AWS. Packets never touch the public internet, so latency and bandwidth stay predictable.

## The mechanism

### The physical path

A **Direct Connect location** is a third-party colocation data centre where AWS has routers. Each location is associated with an AWS Region. Inside it:

- AWS's **DX router** sits in the AWS cage, and your router (or a partner's) sits in a customer cage.
- A **cross-connect**, a fibre cable inside the facility, joins your port to the AWS port.
- If your data centre isn't in that building, a telco or a **Direct Connect Partner** extends a circuit from your premises to the location. This last mile is part of your resilience design too.

```mermaid
flowchart LR
    subgraph dc["Your data centre"]
      r["Your router<br/>BGP, 802.1Q VLANs"]
    end
    subgraph loc["Direct Connect location"]
      cr["Customer or partner cage"]
      ar["AWS DX router"]
      cr ---|"cross-connect, single-mode fibre"| ar
    end
    subgraph region["AWS"]
      vpc["VPCs<br/>private VIF or transit VIF"]
      pub["Public AWS endpoints<br/>S3, DynamoDB... public VIF"]
    end
    r ---|"telco or partner circuit"| cr
    ar --> vpc
    ar --> pub
```

You order a connection in one of two ways:

| | Dedicated connection | Hosted connection |
|---|---|---|
| Ordered from | AWS (console or API) | a Direct Connect Partner |
| Port speeds | 1, 10, 100 or 400 Gbps | 50 Mbps up to 25 Gbps |
| Virtual interfaces | up to **51** in total, of which at most 4 transit | **1** |

For a dedicated port, AWS issues an **LOA-CFA** (Letter of Authorization and Connecting Facility Assignment). This is the document the facility needs before it installs the cross-connect. Your equipment must use **single-mode fibre** and support **802.1Q VLANs** and **BGP**. Because this is physical work, a new connection takes far longer to set up than a VPN. **Billing starts** when the port becomes active or **90 days after the LOA is issued**, whichever comes first.

### Virtual interfaces: logical links on one cable

One physical connection carries several **virtual interfaces (VIFs)**. Each VIF is a **VLAN tag plus its own BGP session**, and there are three types:

- **Private VIF**: reaches a VPC using **private IPs**. Attached directly to a virtual private gateway, it reaches **one VPC in the same Region**.
- **Public VIF**: reaches **all AWS public services in all Regions** (S3, DynamoDB, public service endpoints) using public IPs. It does **not** give you general internet access. Only AWS prefixes are advertised to you.
- **Transit VIF**: reaches **transit gateways** through a Direct Connect gateway ([[aws-084-transit-gateway|Transit Gateway]]).

![One Direct Connect connection carrying public, private and transit virtual interfaces on separate VLANs](https://docs.aws.amazon.com/images/directconnect/latest/UserGuide/images/dx-vifs.png)
*Figure: public, private and transit VIFs on one connection. Source: [Direct Connect guide: What is Direct Connect](https://docs.aws.amazon.com/directconnect/latest/UserGuide/Welcome.html)*

### Direct Connect gateway

A **Direct Connect gateway (DXGW)** is a **global** object. You attach a private VIF to it and associate it with **virtual private gateways in any Region and any account** (except China). Its rules:

- **Up to 20** virtual private gateways and **up to 6** transit gateways per DXGW. Neither limit can be raised.
- The associated VPCs **must not have overlapping CIDRs**.
- It carries traffic **between on premises and the VPCs only**. It does **not** route VPC to VPC, not even by hairpinning through your data centre. For that, use peering or a transit gateway.
- **No public VIF** can attach to a DXGW.
- AWS charges nothing extra for using a DXGW.

## Consequences and trade-offs

**It is not encrypted.** AWS states plainly that Direct Connect doesn't encrypt traffic in transit by default. There are three fixes:

1. **MACsec** (IEEE 802.1AE) encrypts at layer 2, **point to point**, between your router and the AWS device. It is available on **dedicated 10, 100 and 400 Gbps** connections at selected locations. It is **not end-to-end**: it protects only that hop.
2. **IPsec VPN over a public VIF.** The VPN endpoints of a VGW or TGW are public IPs, and a public VIF is how DX reaches AWS public IPs. So you run a normal Site-to-Site VPN *inside* the DX link and get IPsec end-to-end encryption with DX consistency. Throughput is then limited by the VPN tunnels.
3. **Private IP VPN** runs the IPsec VPN over a **transit VIF** to a transit gateway using only private addresses. It was built for regulated industries that don't want public endpoints at all.

**One connection is a single point of failure**: one port, one device, one building. AWS's **Resiliency Toolkit** describes the standard designs:

| Model | Design | Survives | SLA |
|---|---|---|---|
| Maximum resiliency | separate connections on separate devices in **more than one location** | device, fibre and whole-location failure | **99.99%** |
| High resiliency | one connection in each of **two locations** | fibre cut, device or location failure | **99.9%** |
| Development and test | separate connections on separate devices in **one location** | device failure only | none |

![Maximum resiliency model: two connections in each of two Direct Connect locations](https://docs.aws.amazon.com/images/directconnect/latest/UserGuide/images/dc-max-resiliency.png)
*Figure: maximum resiliency across two locations. Source: [Direct Connect guide: Resiliency toolkit](https://docs.aws.amazon.com/directconnect/latest/UserGuide/resiliency_toolkit.html)*

A cheaper option is **DX plus a Site-to-Site VPN backup** to the same gateway. For identical prefixes AWS prefers the DX-learned route, so the VPN carries traffic only when DX is down.

**A LAG (link aggregation group)** bundles same-speed connections (up to **4** below 100 Gbps, **2** at 100 or 400 Gbps) into one logical link using LACP. Every member must terminate on the **same DX endpoint in the same location**, so a LAG adds bandwidth and port redundancy, but **no location resilience**.

**Cost** has two parts: **port-hours**, which depend on speed and on dedicated vs hosted, and **data transfer out**.

## When to use it, and when not

Use DX for consistent latency, sustained high bandwidth, large ongoing transfers, or a private path to AWS public services. Start with a VPN when you need connectivity *this week*, and add DX later. Don't use DX alone when the requirement says "encrypted": pair it with MACsec or IPsec.

## Worked scenario: one DX, two Regions, S3, and a backup

A company has a 10 Gbps dedicated connection at a location near Frankfurt. It needs private access to VPCs in `eu-central-1` (account A) and `us-east-1` (account B), private-path access to S3, and protection against a DX outage.

| Piece | Configuration |
|---|---|
| Private VIF, VLAN 101 | attached to a DXGW, which is associated with the VGWs of both VPCs (CIDRs `10.10.0.0/16` and `10.20.0.0/16`, no overlap) |
| Public VIF, VLAN 102 | the company advertises its public prefix and learns AWS public prefixes, so S3 traffic stays off the internet |
| Backup | Site-to-Site VPNs from a second router to each VGW, with BGP |

Normal day: VPC route tables learn `192.168.0.0/16` over DX and VPN. The VGW prefers the DX route. Fibre cut: the DX BGP session drops, its routes are withdrawn, and the VPN routes take over automatically. Note that VPC `10.10.0.0/16` still can't reach `10.20.0.0/16` through the DXGW, so that needs a transit gateway or peering.

## Exam tips & traps

- **Stem keywords:** "consistent network performance", "dedicated private connection", "bypass the internet", "large ongoing data transfer" → **Direct Connect**.
- **Classic wrong answer:** "Direct Connect is encrypted". It isn't. Add **MACsec** (one hop, dedicated 10/100/400 Gbps) or an **IPsec VPN over a public VIF**, or use a **private IP VPN** over a transit VIF.
- **"Access S3 over DX without the internet"** → **public VIF**. A public VIF never means internet access.
- **One DX to VPCs in several Regions or accounts** → **Direct Connect gateway**. It never routes VPC to VPC.
- **Most resilient design for critical workloads** → two connections on separate devices at each of **two or more locations** (maximum resiliency, 99.99%). One connection per location is only high resiliency (99.9%), and two connections in one location only survive a device failure.
- **Needed next week** → VPN first. DX is physical and slow to provision.
- **Numbers:** dedicated 1/10/100/400 Gbps · hosted 50 Mbps–25 Gbps with 1 VIF · 51 VIFs per dedicated connection (at most 4 transit) · 20 VGWs per DXGW · billing after 90 days at the latest.
