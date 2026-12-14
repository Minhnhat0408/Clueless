---
id: aws-024-nat-part-1
domain: aws
title: "NAT — Part 1: How NAT Gateway Works"
order: 24
section: "Virtual Private Cloud (VPC)"
sources:
  - https://docs.aws.amazon.com/vpc/latest/userguide/vpc-nat-gateway.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/nat-gateway-basics.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/nat-gateway-scenarios.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/nat-gateway-troubleshooting.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/nat-gateways-regional.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/amazon-vpc-limits.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/custom-network-acl.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/VPC_Internet_Gateway.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/nat-gateway-pricing.html
  - https://aws.amazon.com/about-aws/whats-new/2025/11/aws-nat-gateway-regional-availability/
preQuestions:
  - "A private-subnet instance must download patches from the internet. Which component does it route through, and in which subnet does that component live?"
  - "Two hundred private instances share one NAT gateway with a single public IP. When a reply arrives from the internet, how does the gateway know which instance it belongs to?"
---
# NAT — Part 1: How NAT Gateway Works

## The problem: private instances still need to call out

A **private subnet** has no route to the internet gateway, and its instances have only **private IPv4 addresses** (RFC 1918 ranges such as `10.x`). Those addresses aren't routable on the internet: even if a packet got out, nothing could send a reply back to `10.0.2.50`.

Yet private instances need outbound access all the time: OS patches, third-party APIs, AWS APIs without a VPC endpoint. The security requirement is asymmetric: **they may start connections out, but nobody outside may start a connection in.** That is exactly what **NAT (network address translation)** provides, and AWS's managed implementation is the **NAT gateway**.

Compare it with the internet gateway from [[aws-021-igw-routing-bastion|IGW and routing]]:

| | Internet gateway | NAT gateway |
|---|---|---|
| Translation | **1:1**: each instance needs its own public IP | **Many:1**: many instances share the gateway's address |
| Instance has a public IP? | Yes | No |
| Inbound connections from the internet | Possible, if SG and NACL allow | **Never** |
| Serves | Public subnets | Private subnets |

## The mechanism

### Where it sits and how traffic is routed

A **public** NAT gateway is created **in a public subnet** and must be given an **Elastic IP** at creation. Two route tables make it work:

| Route table of | Destination | Target |
|---|---|---|
| Public subnet (holds the NAT gateway) | `0.0.0.0/0` | `igw-…` |
| Private subnet (holds the app) | `0.0.0.0/0` | `nat-…` |

That answers the first pre-question: the private instance routes through the **NAT gateway**, which lives in a **public subnet** so that it can itself reach the internet gateway.

### Two translations, not one

AWS describes the path precisely: the NAT gateway maps the instance's private source address to **the NAT gateway's own private IPv4 address**. Then the **internet gateway** maps that private address to the NAT gateway's **Elastic IP**, using the same 1:1 NAT it does for any instance. Replies come back the same way, and the NAT gateway translates the destination back to the original instance.

```mermaid
flowchart LR
    APP["App 10.0.2.50, private subnet"] -->|"src 10.0.2.50:51922"| NGW["NAT GW 10.0.1.10, public subnet"]
    NGW -->|"src 10.0.1.10:1053"| IGW["Internet gateway"]
    IGW -->|"src EIP 54.1.2.3:1053"| WEB["api.example.com"]
    WEB -->|"dst 54.1.2.3:1053"| IGW
    IGW -->|"dst 10.0.1.10:1053"| NGW
    NGW -->|"dst 10.0.2.50:51922"| APP
```

So a NAT gateway **can't reach the internet on its own**: it only rewrites addresses. Without the IGW and the public subnet's route to it, nothing gets out.

![Private instance routes through a NAT gateway in a public subnet to the internet gateway](https://docs.aws.amazon.com/images/vpc/latest/userguide/images/public-nat-gateway-diagram.png)
*Figure: the private instance sends traffic to the NAT gateway in a public subnet, which forwards it to the internet gateway. Source: [Amazon VPC User Guide: NAT gateway use cases](https://docs.aws.amazon.com/vpc/latest/userguide/nat-gateway-scenarios.html)*

### Ports are what make many-to-one work

If 200 instances all call `api.example.com:443` and the gateway only rewrote the IP, every reply would arrive at the same address and port, with no way to tell them apart. So the gateway also gives each flow its **own source port** and records the mapping in a translation table (this is **port address translation, PAT**):

| Public side | Private side |
|---|---|
| `54.1.2.3:1053` | `10.0.2.50:51922` |
| `54.1.2.3:1054` | `10.0.2.51:44310` |

A reply to port 1054 is looked up and sent to `10.0.2.51:44310`. That answers the second pre-question. It also explains why unsolicited inbound traffic goes nowhere: with no table entry, there is no instance to forward to. And it explains the connection limit below: ports run out.

### Public vs private NAT gateway

When you create one, you pick a **connectivity type**:

- **Public** (default): reaches the internet through the IGW, needs an **Elastic IP**, lives in a public subnet. It can also send traffic to other VPCs or on-premises through a transit gateway or virtual private gateway; then the traffic leaves from its **private** IP, not the EIP.
- **Private**: for traffic to **other VPCs or on-premises only**, through a transit gateway or virtual private gateway. You **can't** associate an Elastic IP. Traffic arrives from the NAT gateway's private IP. If you route it to an internet gateway, the **IGW drops it**. A typical use is when your VPC overlaps with a partner network: the overlapping instances appear behind one non-overlapping address.

## Characteristics and limits

All from the AWS NAT gateway docs:

- **Protocols:** TCP, UDP and ICMP.
- **Bandwidth:** 5 Gbps, scaling automatically up to **100 Gbps**.
- **Packet rate:** 1 million packets per second, scaling up to **10 million**; beyond that, packets are dropped.
- **Connections:** each IPv4 address supports up to **55,000 simultaneous connections to each unique destination** (destination IP + port + protocol). You can associate up to **8 IPv4 addresses** (1 primary + 7 secondary); a public NAT gateway gets **2 Elastic IPs by default**, adjustable to 8.
- **No security groups.** Control traffic with the SGs of the instances behind it and the **NACL of the NAT gateway's subnet**. NAT gateways use **ports 1024–65535**, so NACL rules must allow that range.
- **Idle timeout:** a connection idle for **350 seconds** times out, and the gateway answers further packets with **RST**, not FIN. Use TCP keepalive under 350 s.
- **Connections must always start inside the VPC.** No port forwarding.
- **MTU:** up to **8,500 bytes**; larger packets are dropped (or fragmented). For internet traffic through a public NAT gateway, keep the instances' MTU at **1,500** or below.
- **Routing limits:** you **can't route traffic to a NAT gateway through VPC peering**, and you can't reach one from Site-to-Site VPN or Direct Connect through a **virtual private gateway**; use a transit gateway for that.
- **Availability:** a standard NAT gateway is created **in one AZ** with redundancy inside that zone. Quota: **5 NAT gateways per AZ** (adjustable).

## Consequences and trade-offs

- **Zonal failure domain.** If private subnets in several AZs share one NAT gateway and its AZ fails, they all lose outbound access. **On the exam**, the answer is **one NAT gateway per AZ**, each AZ's private subnets routing to their local one; details in [[aws-025-nat-part-2|NAT part 2]]. **As of 2026**, AWS also offers a **regional NAT gateway** (launched November 2025): one NAT gateway ID that expands automatically to the AZs where you have workloads (taking up to 60 minutes for a new AZ), needs **no public subnet**, and supports up to 32 IP addresses per AZ. It does **not** support private connectivity. Know both, but answer exam questions with the zonal pattern.
- **More bandwidth doesn't fix port exhaustion.** When new connections to one destination fail at the 55,000 limit, AWS's fixes are more IP addresses on the gateway, more NAT gateways with clients split across them, or fewer connections; a bigger pipe doesn't help.
- **It costs money** per hour and per GB processed, unlike an IGW. Cost tactics are in Part 2.

## When to use it and when not

- **Use** a public NAT gateway when private instances need outbound IPv4 internet access with no inbound exposure.
- **Use** a private NAT gateway to hide overlapping private ranges behind one address on the way to another network.
- **Don't** use it for inbound access (use a load balancer in public subnets) or for admin access (use Session Manager).
- **Don't** send S3 or DynamoDB traffic through it when a free gateway endpoint can carry it (see [[aws-082-vpc-endpoints|VPC endpoints]]).

## Worked scenario: patching a private app tier

```bash
aws ec2 allocate-address --domain vpc                         # -> eipalloc-0aa
aws ec2 create-nat-gateway --subnet-id subnet-0pub-a \
    --allocation-id eipalloc-0aa                               # -> nat-0aa
aws ec2 create-route --route-table-id rtb-0priv-a \
    --destination-cidr-block 0.0.0.0/0 --nat-gateway-id nat-0aa
```

The app at `10.0.2.50` runs `dnf update`. The packet matches `0.0.0.0/0 → nat-0aa`, the NAT gateway rewrites it to `10.0.1.10:1053`, the public subnet's route sends it to the IGW, and the IGW rewrites it to `54.1.2.3:1053`. The mirror image happens on the reply. Running `curl https://checkip.amazonaws.com` from the app would print the NAT gateway's Elastic IP, not anything belonging to the instance (illustrative).

## Exam tips & traps

- **Stem keywords:** "private subnet needs internet access for updates, no inbound connections" → **NAT gateway in a public subnet**, private route `0.0.0.0/0 → nat`.
- **Classic wrong answer:** "put the NAT gateway in the private subnet". It needs a subnet with an IGW route.
- **Trap:** "attach a security group to the NAT gateway". You can't; use instance SGs and the subnet's NACL.
- **Trap:** "share one VPC's NAT gateway with a peered VPC". Routing to a NAT gateway through peering isn't supported.
- **Trap:** "one NAT gateway is highly available". It is zonal; HA is one per AZ (or, as of 2026, regional mode).
- **Numbers:** 5→100 Gbps; 1M→10M pps; 55,000 connections per IP per unique destination; up to 8 IPs (2 EIPs by default); 350 s idle timeout; ports 1024–65535; 5 per AZ (soft).
