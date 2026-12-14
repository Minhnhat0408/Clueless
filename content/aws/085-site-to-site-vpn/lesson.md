---
id: aws-085-site-to-site-vpn
domain: aws
title: "AWS Site-to-Site VPN"
order: 85
section: "Hybrid Environments & Migration"
sources:
  - https://docs.aws.amazon.com/vpn/latest/s2svpn/VPC_VPN.html
  - https://docs.aws.amazon.com/vpn/latest/s2svpn/how_it_works.html
  - https://docs.aws.amazon.com/vpn/latest/s2svpn/VPNTunnels.html
  - https://docs.aws.amazon.com/vpn/latest/s2svpn/vpn-static-dynamic.html
  - https://docs.aws.amazon.com/vpn/latest/s2svpn/vpn-route-priority.html
  - https://docs.aws.amazon.com/vpn/latest/s2svpn/vpn-redundant-connection.html
  - https://docs.aws.amazon.com/vpn/latest/s2svpn/accelerated-vpn.html
  - https://docs.aws.amazon.com/vpn/latest/s2svpn/VPN_CloudHub.html
  - https://docs.aws.amazon.com/vpn/latest/s2svpn/cgw-options.html
  - https://docs.aws.amazon.com/vpn/latest/s2svpn/vpn-limits.html
  - https://docs.aws.amazon.com/vpn/latest/clientvpn-admin/what-is.html
preQuestions:
  - "Your VPN to AWS shows two tunnels UP, ending in two different Availability Zones. The single router in your office reboots. Does traffic keep flowing during the reboot?"
  - "A VPN on a virtual private gateway tops out around 1.25 Gbps. You add a second VPN connection to the same virtual private gateway. Does traffic from the VPC to the office now get roughly twice the bandwidth?"
---
# AWS Site-to-Site VPN

## The problem

Your application servers moved into a VPC, but the payroll database, the Active Directory domain controllers and the ERP system still live in the office data centre. The VPC instances need to reach `192.168.0.0/16` on premises using private IPs, and the traffic crosses the public internet on the way. You need a link that is **encrypted**, quick to set up (today, not in six weeks), and cheap.

**AWS Site-to-Site VPN** gives you that: an **IPsec** tunnel over the internet between your office router and an AWS-managed endpoint. IPsec is a set of protocols that builds an encrypted, authenticated tunnel between two peers across an untrusted network.

## The mechanism

### The four pieces

- **Customer gateway device**: the physical router or software appliance in your office (a Cisco or Juniper box, pfSense, and so on).
- **Customer gateway (CGW)**: an AWS *resource* that describes that device to AWS. It holds the device's **static public IP** and, for dynamic routing, its **BGP ASN** (Autonomous System Number, the ID of a routing domain).
- **Target gateway** on the AWS side. This is either:
  - a **virtual private gateway (VGW)**, attached to **a single VPC**, or
  - a **transit gateway (TGW)**, a regional router that serves many VPCs ([[aws-084-transit-gateway|Transit Gateway]]).
- **VPN connection**: the link between the CGW and the target gateway. Every VPN connection contains **two tunnels**, each with its own AWS public IP, and **each tunnel terminates in a different Availability Zone**.

### How a tunnel comes up

IPsec negotiates keys with **IKE** (Internet Key Exchange) in two phases. **Phase 1** authenticates the two peers with a pre-shared key or a certificate and builds a secure channel. **Phase 2** uses that channel to agree the symmetric keys that encrypt the data. IKE runs over **UDP 500**. When your device sits behind NAT, **NAT traversal** wraps everything in **UDP 4500**, so any firewall in front of the device must allow both ports.

By default **your device must start the negotiation** by sending traffic. You can configure AWS to initiate instead.

![The two tunnels of one VPN connection between a virtual private gateway and a customer gateway](https://docs.aws.amazon.com/images/vpn/latest/s2svpn/images/Multiple_VPN_Tunnels_diagram.png)
*Figure: one VPN connection has two tunnels. Source: [Site-to-Site VPN guide: VPN tunnel options](https://docs.aws.amazon.com/vpn/latest/s2svpn/VPNTunnels.html)*

```mermaid
flowchart LR
    subgraph office["Office 192.168.0.0/16"]
      dev["Customer gateway device<br/>static public IP"]
    end
    subgraph aws["AWS Region"]
      e1["Tunnel endpoint AZ-a"]
      e2["Tunnel endpoint AZ-b"]
      vgw["Virtual private gateway<br/>ASN 64512 by default"]
      rt["VPC route table<br/>192.168.0.0/16 to vgw"]
      e1 --> vgw
      e2 --> vgw
      vgw --> rt
    end
    dev ==>|"Tunnel 1 IPsec, BGP session"| e1
    dev ==>|"Tunnel 2 IPsec, BGP session"| e2
```

### Routing: what enters the tunnel

Encryption does nothing until routing sends packets into the tunnel. You choose one of two routing types per VPN connection:

- **Static**: you type the office prefixes into the VPN connection. This works with any IPsec device.
- **Dynamic (BGP)**: Border Gateway Protocol is how routers tell each other which prefixes they can reach. The device advertises `192.168.0.0/16` inside each tunnel, and the VGW advertises the VPC CIDR back. AWS **recommends BGP**, because its liveness checks detect a dead tunnel, withdraw its routes and move traffic to the other tunnel automatically.

On the VPC side you either add a route to the VGW by hand or turn on **route propagation**. Propagation copies whatever the VGW knows into the route table.

When the VGW learns the **same prefix** from several sources, it prefers, in order:

1. BGP routes learned from **Direct Connect**,
2. **static** routes of a Site-to-Site VPN,
3. **BGP** routes of a Site-to-Site VPN. Between those, the shortest AS_PATH wins, then the lowest MED (multi-exit discriminator).

Longest prefix match is still applied first. Rule 1 is why "Direct Connect as primary, VPN as backup" needs no extra configuration ([[aws-086-direct-connect|Direct Connect]]).

## Consequences and trade-offs

**Two tunnels are not full high availability.** The two tunnels protect you against the failure of one **AWS** endpoint or AZ. Both of them end on **your one device**, so if that router dies, the whole VPN is down. Real redundancy means a **second customer gateway device** with its own **second VPN connection** to the same gateway. Both devices advertise the same prefixes over BGP, and AWS sends traffic to whichever one is alive. Put the second device on a different ISP if the internet link is also a single point of failure.

**Bandwidth is capped per tunnel.** A standard tunnel carries **up to 1.25 Gbps** and **up to 140,000 packets per second**. Neither limit is adjustable. The internet path adds variable latency on top of that.

- On a **VGW**, AWS picks **one egress tunnel across all VPN connections on that gateway**. Adding VPN connections to a VGW therefore adds redundancy, not AWS-to-office bandwidth. Traffic from the office *to* AWS can use both tunnels.
- On a **TGW**, **ECMP** (equal-cost multi-path) spreads traffic across many tunnels. ECMP needs **dynamic (BGP) routing**.
- As of 2026, a TGW or Cloud WAN attachment can also use **Large Bandwidth Tunnels** of **up to 5 Gbps** each. A VGW can't. On the exam, the answer for "more than 1.25 Gbps over VPN" is **TGW + ECMP**.

**Packet size.** The tunnel MTU is **1446 bytes** (MSS 1406). There are no jumbo frames and no Path MTU Discovery, so applications that send large packets with "don't fragment" set can stall.

**IPv6.** A VGW does **not** carry IPv6 traffic. IPv6 inside or outside the tunnels needs a TGW or Cloud WAN.

**Accelerated Site-to-Site VPN.** This option sends each tunnel through **AWS Global Accelerator**, so traffic enters the AWS backbone at the edge location nearest your office instead of crossing the whole internet ([[aws-080-global-accelerator|Global Accelerator]]). The rules:

- It works **only for VPNs attached to a transit gateway**.
- You can't turn acceleration on or off for an existing connection. You create a new one.
- It requires NAT-T.
- It can't be used over a Direct Connect public VIF.

**VPN CloudHub.** Several branch offices each connect a dynamic VPN to **one VGW**. Each branch needs a **unique BGP ASN** and a non-overlapping IP range. The VGW re-advertises each branch's routes to the others, so the branches can reach each other through AWS in a hub-and-spoke design.

**Cost.** You pay per **VPN connection-hour** plus normal data transfer out. Accelerated VPN adds the charges for two accelerators.

## When to use it, and when not

Use Site-to-Site VPN to connect a **network** (an office or a data centre) quickly and cheaply. It also makes a good **backup path** for Direct Connect, and IPsec can run **over** Direct Connect when that link must be encrypted.

Don't use it when the stem asks for **consistent latency** or tens of Gbps: that is Direct Connect. Don't use it for **individual remote employees** either: that is **AWS Client VPN**, which uses a TLS-based OpenVPN client on each laptop.

## Worked scenario: an office VPN with BGP

The office router has public IP `203.0.113.10` and private ASN `65010`. The VPC is `10.16.0.0/16`.

```bash
aws ec2 create-customer-gateway --type ipsec.1 \
  --public-ip 203.0.113.10 --bgp-asn 65010
aws ec2 create-vpn-gateway --type ipsec.1          # Amazon-side ASN defaults to 64512
aws ec2 attach-vpn-gateway --vpn-gateway-id vgw-0abc --vpc-id vpc-0123
aws ec2 create-vpn-connection --type ipsec.1 \
  --customer-gateway-id cgw-0def --vpn-gateway-id vgw-0abc   # dynamic by default
aws ec2 enable-vgw-route-propagation --route-table-id rtb-0456 --gateway-id vgw-0abc
```

Download the vendor configuration file, apply it to the router, and allow UDP 500/4500 through the office firewall. Once BGP is up, the private route table looks like this (illustrative):

| Destination | Target | Origin |
|---|---|---|
| `10.16.0.0/16` | local | — |
| `192.168.0.0/16` | `vgw-0abc` | propagated |

Finally, update the security groups to allow the office range, because routing alone doesn't open any ports.

## Exam tips & traps

- **Stem keywords:** "quickly", "encrypted over the internet", "low cost", "backup for Direct Connect" → **Site-to-Site VPN**. "Remote employees" → **Client VPN**. "Consistent performance" → **Direct Connect**.
- **Classic wrong answer:** "the two tunnels already make it highly available". They share one customer device, so HA needs a **second customer gateway device and a second VPN connection**.
- **More than 1.25 Gbps:** **transit gateway + ECMP** with BGP. A VGW uses one egress tunnel, and static routing can't do ECMP.
- **Accelerated VPN** needs a **transit gateway**. It is never "enable acceleration on the existing VGW connection".
- **Branch-to-branch through AWS** with one VGW, unique ASNs and BGP → **VPN CloudHub**.
- **Identical prefixes at the VGW:** Direct Connect BGP beats VPN static, which beats VPN BGP.
- **Numbers:** 2 tunnels in 2 AZs · 1.25 Gbps and 140,000 pps per standard tunnel · MTU 1446 · UDP 500/4500 · default Amazon ASN 64512.
