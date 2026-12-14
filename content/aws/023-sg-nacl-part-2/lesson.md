---
id: aws-023-sg-nacl-part-2
domain: aws
title: "Security Groups vs NACLs — Part 2: Network ACLs & Choosing Between Them"
order: 23
section: "Virtual Private Cloud (VPC)"
sources:
  - https://docs.aws.amazon.com/vpc/latest/userguide/vpc-network-acls.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/nacl-rules.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/default-network-acl.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/custom-network-acl.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/infrastructure-security.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/amazon-vpc-limits.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/security-group-connection-tracking.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/nat-gateway-basics.html
preQuestions:
  - "A network ACL has rule 100 ALLOW TCP 80 from 0.0.0.0/0 and rule 110 DENY TCP 80 from 198.51.100.7/32. Is 198.51.100.7 blocked?"
  - "Two instances sit in the same subnet. The subnet's network ACL denies all traffic between them. Can they still talk?"
---
# Security Groups vs NACLs — Part 2: Network ACLs & Choosing Between Them

## The problem: you need a subnet-wide guard rail that can say "no"

[[aws-022-sg-nacl-part-1|Part 1]] showed that security groups are stateful, allow-only and attached to each network interface. That leaves gaps:

- you can't **deny** a specific attacker's IP;
- you can't put a rule over a **whole subnet**, so an instance launched with the wrong SG is wide open;
- you can't cut an already-tracked connection right away.

A **network ACL (NACL)** fills those gaps. It is a stateless firewall at the **subnet boundary** with **numbered allow and deny rules**.

## The mechanism

### Where a NACL sits

- **Every subnet must be associated with exactly one NACL.** If you don't choose one, the subnet uses the VPC's **default NACL**.
- One NACL can serve **many subnets**. Associating a new NACL with a subnet removes the old association.
- Rules are evaluated when traffic **enters or leaves the subnet**, **not as it is routed within a subnet**. Two instances in the same subnet talk without touching the NACL. That answers the second pre-question: **yes, they can**. Use security groups to separate them.
- A NACL rule names **CIDR ranges only**. It can't reference security groups.
- No charge.

```mermaid
flowchart LR
    IGW["Internet gateway"] --> RT["Route table"]
    RT --> NIN["NACL inbound, subnet edge"]
    NIN --> SGIN["SG inbound, at ENI"]
    SGIN --> EC2["Instance"]
    EC2 --> SGOUT["SG outbound, skipped for tracked replies"]
    SGOUT --> NOUT["NACL outbound, always checked"]
    NOUT --> IGW
```

![Two subnets, each guarded by its own network ACL, connected to the VPC router](https://docs.aws.amazon.com/images/vpc/latest/userguide/images/network-acl.png)
*Figure: a network ACL sits at the subnet boundary, between the subnet and the VPC router. Source: [Amazon VPC User Guide: Network ACLs](https://docs.aws.amazon.com/vpc/latest/userguide/vpc-network-acls.html)*

### Rule numbers: first match wins

Each rule has a **number from 1 to 32766**, plus a protocol, a port range, a CIDR and **ALLOW or DENY**. AWS evaluates rules **from the lowest number up** and **stops at the first match**. Later rules that contradict it are never read. It works like an `if / else if` chain.

So in the first pre-question, rule 100 (allow port 80 from anywhere) matches 198.51.100.7 first, and the deny at 110 **never runs**. The IP is **not blocked**. A deny must have a **lower number** than the broader allow it carves a hole in: deny at 90, allow at 100. AWS suggests numbering in steps of 10 or 100 so you can insert rules later.

Every NACL ends with a rule numbered **`*`**, a catch-all **DENY** that you can't modify or delete. IPv4 and IPv6 rules are evaluated **separately**: an IPv4 rule never matches IPv6 traffic.

### Default vs custom NACL

| | Default NACL | Custom NACL (one you create) |
|---|---|---|
| Rules | 100 ALLOW all IPv4 (+101 ALLOW all IPv6), then `*` DENY | Only `*` DENY |
| Effect | **Allows everything** in and out | **Denies everything** until you add rules |

The default NACL is open, so in most VPCs the security groups do all the filtering. Associate a fresh custom NACL with a subnet and everything stops, including replies, until you add rules for **both directions**.

### Ephemeral ports: the stateless tax

Because a NACL keeps no state, every request rule needs a matching rule for the **response**, which travels to the client's ephemeral port. Who picks that port decides the range:

| Client initiating the connection | Ephemeral range |
|---|---|
| Many Linux kernels, including Amazon Linux | 32768–61000 |
| Windows Server 2008 and later | 49152–65535 |
| Windows through Server 2003 | 1025–5000 |
| Elastic Load Balancing, NAT gateway, Lambda | 1024–65535 |

- Your instance is the **server**: open the ephemeral range **outbound**, toward the clients.
- Your instance is the **client** (for example `yum update`): open the ephemeral range **inbound**, for the replies.
- In practice, to cover every client, AWS suggests opening **1024–65535**, with lower-numbered denies for any ports in that range you want to block.

### What NACLs can't filter

Like SGs, NACLs don't filter traffic to the **Route 53 Resolver** (the VPC + 2 address), **instance metadata (IMDS)**, DHCP, Amazon Time Sync, Windows licence activation or the router's reserved IPs. Use **Route 53 Resolver DNS Firewall** for DNS, and the instance metadata options (IMDSv2, hop limit) for IMDS.

## Comparison

| | Security group | Network ACL |
|---|---|---|
| Level | Instance (ENI) | Subnet |
| Rules | Allow only | Allow and deny |
| Evaluation | All rules together | Lowest number first, first match wins |
| Return traffic | Automatic (stateful) | Must be allowed explicitly (stateless) |
| Sources | CIDR, prefix list, SG ID | CIDR only |
| Same-subnet traffic | Filtered | Not filtered |
| Cuts tracked connections | No | Yes, a deny breaks existing connections |
| Per attachment | Up to 5 SGs per ENI (16 max) | Exactly 1 NACL per subnet |

## When to use which

AWS's guidance: use **security groups as the primary mechanism**, and network ACLs for **stateless, coarse-grained control**. NACLs work as a **secondary control**, for example to deny a specific subset of traffic, or as **subnet guard rails** in case an instance is launched without the right security group.

| Requirement in the stem | Answer |
|---|---|
| Tier A may call tier B | SG referencing SG |
| Block a specific IP or range | **NACL deny** (lower number than the allow) |
| Stop an active session now | **NACL deny** |
| Guard rail for a whole subnet | NACL |
| Isolate two instances in the same subnet | SG |

## Worked scenario: a public web subnet with a custom NACL

Web servers in `10.0.1.0/24` serve HTTPS to the internet and download patches over HTTPS. One abusive IP, `198.51.100.7`, must be blocked.

```
INBOUND
 90  TCP 443          198.51.100.7/32  DENY   # before the allow
100  TCP 443          0.0.0.0/0        ALLOW  # clients' requests
140  TCP 1024-65535   0.0.0.0/0        ALLOW  # replies to our patch downloads
 *   ALL              0.0.0.0/0        DENY
OUTBOUND
100  TCP 443          0.0.0.0/0        ALLOW  # our patch requests
140  TCP 1024-65535   0.0.0.0/0        ALLOW  # replies to clients' ephemeral ports
 *   ALL              0.0.0.0/0        DENY
```

Forget outbound rule 140 and the symptom is classic: the server receives requests, but browsers time out, because every reply is dropped at the subnet edge. If the subnet sits behind a load balancer, remember that requests from Elastic Load Balancing use source ports 1024–65535, so the outbound reply rule must cover that whole range.

The default quota is **20 rules per direction per NACL**, adjustable up to **40 inbound and 40 outbound**; AWS warns that network performance might be affected. Long IP blocklists therefore belong in AWS WAF or Network Firewall, not a NACL.

## Exam tips & traps

- **Stem keywords:** "deny", "block a specific IP", "stateless", "ephemeral ports", "subnet level" → **NACL**.
- **Classic wrong answer:** a deny numbered **higher** than a matching allow. First match wins, so it never fires.
- **Trap:** "the default NACL blocks all inbound". The **default** NACL allows all; a **custom** NACL denies all.
- **Trap:** "the NACL filters traffic between instances in the same subnet". It doesn't.
- **Troubleshooting order:** route table → NACL **both directions** (ephemeral ports) → SG inbound → OS firewall.
- **Numbers:** rules 1–32766; 20 rules per direction (up to 40); Linux 32768–61000, Windows 2008+ 49152–65535, ELB/NAT GW/Lambda 1024–65535; one NACL per subnet.
