---
id: aws-021-igw-routing-bastion
domain: aws
title: "Internet Gateway, Route Tables & Bastion Hosts"
order: 21
section: "Virtual Private Cloud (VPC)"
sources:
  - https://docs.aws.amazon.com/vpc/latest/userguide/VPC_Internet_Gateway.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/RouteTables.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/subnet-route-tables.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/route-tables-priority.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/configure-subnets.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/amazon-vpc-limits.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/using-instance-addressing.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/elastic-ip-addresses-eip.html
  - https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/connect-with-ec2-instance-connect-endpoint.html
preQuestions:
  - "You attach an internet gateway to a VPC and launch an instance with a public IP into a subnet. Nobody touched the route tables. Can you SSH to the instance from your laptop?"
  - "You run `ip addr` on an EC2 instance that has the public IP 54.1.2.3. Does 54.1.2.3 appear anywhere in the output?"
---
# Internet Gateway, Route Tables & Bastion Hosts

## The problem: a sealed network needs doors and signposts

A fresh custom VPC is sealed: no traffic in or out (see [[aws-020-vpc-fundamentals-subnets|VPC fundamentals]]). To serve a website you need a **door** to the internet and **signposts** telling each subnet's traffic where to go. To administer servers that must stay unreachable from the internet, you need a controlled way in. Those three needs map to the **internet gateway**, the **route table** and the **bastion host** (or, in modern designs, no bastion at all).

## The mechanism

### Route tables: the signposts

Every VPC has an **implicit router** that you never see or manage. You control it through **route tables**. A route has a **destination** (a CIDR or prefix list) and a **target** (an internet gateway, NAT gateway, network interface, peering connection…).

- **Local route.** Every route table contains a route for the VPC's own CIDR with target `local`, one per IPv4 CIDR block and one for the IPv6 block. That is why all subnets of a VPC can reach each other with no setup. You can change the local route's target (for middlebox inspection) but the route itself is always there.
- **Main route table.** Created with the VPC; it **can't be deleted**. Any subnet without an explicit association uses it **implicitly**.
- **Custom route tables.** You create them and associate them with subnets.
- **Association rules.** A subnet is associated with **exactly one route table at a time**; one route table can serve **many subnets**.

AWS's own suggested protection: leave the main route table at its default (local route only) and explicitly associate every subnet with a custom table. Then a subnet you forget to configure ends up **isolated**, not accidentally public.

**Route priority.**

1. **Longest prefix match.** The most specific route wins: `10.10.2.15/32` beats `10.10.2.0/24`, which beats `0.0.0.0/0`.
2. If two routes have the same destination, **static routes** (IGW, NAT gateway, peering, ENI, endpoints…) beat **propagated** VPN or Direct Connect routes.
3. IPv4 and IPv6 routes are **independent**. A `0.0.0.0/0` route does nothing for IPv6; you need `::/0` too.

One hard rule: you can't create routes into `169.254.168.0/22`. That link-local range serves AWS services such as the instance metadata service and the Amazon DNS server, and packets to it are never forwarded.

### The internet gateway: the door, and a translator

An **internet gateway (IGW)** is a horizontally scaled, redundant, highly available VPC component. It is **not** an appliance you size or place in an AZ, and AWS states it causes **no availability risk or bandwidth constraint**. It is free; you pay normal data transfer. A VPC can have **only one IGW attached at a time**.

Making a subnet reach the internet takes three things:

1. **Attach** the IGW to the VPC.
2. **Route**: add `0.0.0.0/0 → igw-…` to the subnet's route table. A subnet whose route table has a route to an IGW is, by definition, a **public subnet**; without one it is **private**.
3. **Address**: the instance needs a **public IPv4 or Elastic IP** (or an IPv6 address).

Attaching alone does nothing, which answers the first pre-question: with no route to the IGW, the subnet is private and the SSH attempt times out.

![Public subnet routed to the internet gateway, private subnet with no route to it](https://docs.aws.amazon.com/images/vpc/latest/userguide/images/internet-gateway-basics.png)
*Figure: only the public subnet has a route to the internet gateway. Source: [Amazon VPC User Guide: Internet gateways](https://docs.aws.amazon.com/vpc/latest/userguide/VPC_Internet_Gateway.html)*

The IGW also does **one-to-one NAT** for IPv4. The instance's OS is only configured with its **private** IP. On the way out, the IGW rewrites the source address to the instance's public IP; on the way in, it rewrites the destination back to the private IP. So `ip addr` never shows 54.1.2.3 (second pre-question); to learn it from inside, you query instance metadata.

```mermaid
flowchart LR
    EC2["EC2, OS knows only 10.0.1.50"] -->|"src 10.0.1.50"| IGW["Internet gateway"]
    IGW -->|"src 54.1.2.3"| NET["Internet"]
    NET -->|"dst 54.1.2.3"| IGW
    IGW -->|"dst 10.0.1.50"| EC2
```

IPv6 addresses are globally unique and public by default, so the IGW just routes them with no translation. Blocking unsolicited inbound IPv6 needs an **egress-only internet gateway** ([[aws-025-nat-part-2|NAT part 2]]).

### Public IP vs Elastic IP

- An **auto-assigned public IPv4** comes from Amazon's pool. It is **released when the instance stops, hibernates or terminates**, and a different one is assigned on start.
- An **Elastic IP (EIP)** is a static public IPv4 allocated to **your account** until you release it. You can remap it to another instance to mask a failure. Default quota: **5 EIPs per Region** (adjustable).
- **On the exam**, the classic line is "an EIP is free while attached to a running instance and charged when idle". **As of 2026**, AWS charges for **all** public IPv4 addresses, attached or idle, including EIPs and auto-assigned ones.

### Bastion hosts: the guarded entrance

Private instances have no public IP and no route from the internet, so you can't SSH to them directly. The classic answer is a **bastion host** (jumpbox): a hardened instance in a **public subnet**.

- Bastion's security group: SSH (22) **only from the corporate IP range**, never `0.0.0.0/0`.
- Private instances' security group: SSH **only from the bastion's security group**.
- Admins SSH to the bastion, then hop to the private instance.

The cost: one more internet-exposed instance to patch, monitor and pay for, plus SSH keys to manage.

**AWS Systems Manager Session Manager** removes all of that: **no open inbound ports, no bastion hosts, no SSH keys**. Access is granted by **IAM**, and sessions can be logged. The instance runs the SSM Agent and makes an outbound connection to Systems Manager, through a NAT gateway or through Systems Manager VPC interface endpoints.

A newer no-bastion option is **EC2 Instance Connect Endpoint**: it lets you SSH or RDP from the internet to an instance's private IP with no public IP and no IGW, controlled by IAM and logged to CloudTrail. The exam pool mostly predates it; Session Manager is the usual "most secure" answer.

## When to use which

| Need | Choice |
|---|---|
| Public web server or load balancer | Public subnet: IGW route + public IP |
| Address must survive stop/start or be remapped | Elastic IP |
| Admin access, "no inbound ports", "most secure" | **Session Manager** |
| Question explicitly requires SSH through a jump server | Bastion in a public subnet |
| Private instances need outbound internet | NAT gateway ([[aws-024-nat-part-1|NAT part 1]]) |

## Worked scenario: why can't I reach my web server?

An instance in subnet `10.0.1.0/24` has a public IP and a security group allowing 443 from anywhere, yet the browser times out. The subnet's route table:

```
Destination     Target
10.0.0.0/16     local
```

There is no `0.0.0.0/0` entry. The subnet was never explicitly associated, so it uses the **main** route table, which only has the local route. Fix it with a custom route table:

```bash
aws ec2 create-route-table --vpc-id vpc-0abc                       # -> rtb-0pub
aws ec2 create-route --route-table-id rtb-0pub \
    --destination-cidr-block 0.0.0.0/0 --gateway-id igw-0123
aws ec2 associate-route-table --route-table-id rtb-0pub --subnet-id subnet-0web
```

Now a packet to `93.184.216.34` matches only `0.0.0.0/0` and goes to the IGW, which swaps `10.0.1.50` for the public IP. A packet to `10.0.2.7` matches the more specific `10.0.0.0/16` and stays local.

## Exam tips & traps

- **Stem keywords:** "make the subnet public" → **route `0.0.0.0/0` to an IGW**. "IP changes after stop/start" → **Elastic IP**. "Administer private instances with no inbound ports / no bastion" → **Session Manager**.
- **Classic wrong answer:** "deploy a second IGW for high availability or more bandwidth". An IGW is already redundant and has no bandwidth limit, and a VPC can only have one attached.
- **Another trap:** "configure the public IP inside the OS". The OS only sees the private IP; the IGW translates.
- **Bastion placement:** in a **public** subnet; a bastion in a private subnet is unreachable.
- **Routing rules:** most specific route wins; one route table per subnet, many subnets per table; unassociated subnets use the main table; the local route can't be removed.
- **Numbers:** 1 IGW per VPC; 5 EIPs per Region (soft); 200 route tables per VPC and 500 non-propagated routes per table (soft).
