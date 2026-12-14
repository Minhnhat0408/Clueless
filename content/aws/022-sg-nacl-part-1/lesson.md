---
id: aws-022-sg-nacl-part-1
domain: aws
title: "Security Groups vs NACLs — Part 1: Stateful vs Stateless & Security Groups"
order: 22
section: "Virtual Private Cloud (VPC)"
sources:
  - https://docs.aws.amazon.com/vpc/latest/userguide/vpc-security-groups.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/security-group-rules.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/default-security-group.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/security-group-assoc.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/security-group-connection-tracking.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/vpc-network-acls.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/amazon-vpc-limits.html
preQuestions:
  - "A web server's security group allows inbound TCP 443 from anywhere, and you delete every outbound rule. Can browsers still load the site?"
  - "An attacker has an open SSH session to an instance. You delete the security group rule that allowed it. Is the session cut immediately?"
---
# Security Groups vs NACLs — Part 1: Stateful vs Stateless & Security Groups

## The problem: responses go to ports nobody can predict

A VPC has two firewalls: **security groups (SGs)**, attached to each network interface, and **network ACLs (NACLs)**, attached to each subnet. Almost every exam question about them comes down to a single difference: one is **stateful**, the other is **stateless**. To see why that matters, look at what a single HTTPS request looks like on the wire.

A browser at `203.0.113.9` opens a connection to your server at `10.0.1.50:443`. The client's OS picks a random high **ephemeral port** as its source port, say `51922`:

- request: `203.0.113.9:51922 → 10.0.1.50:443`
- response: `10.0.1.50:443 → 203.0.113.9:51922`

The response's destination port is whatever the client happened to choose. A firewall that judges every packet on its own, with no memory, must therefore allow a whole range of ephemeral ports in the return direction. A firewall that remembers the connection doesn't have to.

## The mechanism

### Stateful vs stateless

- A **stateful** firewall keeps a **connection tracking** table. When it allows a request, it records the flow (addresses, ports, protocol), and packets belonging to that flow are allowed back automatically. **Security groups are stateful.** AWS: responses to allowed inbound traffic may leave the instance **regardless of the outbound rules**, and vice versa.
- A **stateless** firewall stores nothing. The response is a new packet that must match a rule of its own. **NACLs are stateless**; their rules and ephemeral-port ranges are in [[aws-023-sg-nacl-part-2|Part 2]].

```mermaid
sequenceDiagram
    participant C as Client 203.0.113.9
    participant SG as Security group
    participant E as EC2 10.0.1.50
    C->>SG: SYN to port 443 from port 51922
    Note over SG: Inbound rule allows 443, flow recorded in tracking table
    SG->>E: deliver
    E->>SG: SYN-ACK to port 51922
    Note over SG: Matches a tracked flow, outbound rules not consulted
    SG->>C: deliver
```

That resolves the first pre-question: with **no outbound rules at all**, the server still answers, because the replies belong to tracked inbound connections. It just can't start new outbound connections, for example to download patches.

### What a security group is

A security group is a set of rules attached to an **elastic network interface (ENI)**, the virtual network card. Anything with an ENI can use one: EC2 instances, RDS, load balancers, Lambda functions in a VPC, EFS mount targets, interface endpoints. The rules:

- **Allow rules only.** There is no deny rule, so you cannot block one specific IP with an SG.
- **A new SG** has **no inbound rules** (nothing can get in) and **one outbound rule allowing all traffic**.
- **No rule matches → dropped** (implicit deny).
- **All rules are evaluated together**, with no order and no rule numbers.
- **Several SGs on one ENI** are **merged into a single rule set**. Since there are no denies, one group can never override another.
- **Changes apply immediately** to every resource using the group.
- No charge.

![A security group drawn as a boundary around an instance in a public subnet](https://docs.aws.amazon.com/images/vpc/latest/userguide/images/security-group-overview.png)
*Figure: a security group wraps the instance's network interface, not the subnet. Source: [Amazon VPC User Guide: Security groups](https://docs.aws.amazon.com/vpc/latest/userguide/vpc-security-groups.html)*

Each rule has a protocol (TCP 6, UDP 17, ICMP 1, or any number), a port range, and a **source** (inbound) or **destination** (outbound). That can be a CIDR (`203.0.113.1/32` for a single address), a **prefix list**, or **another security group's ID**.

### Security group referencing

Writing `source = sg-web` instead of a CIDR means: "allow traffic from the private IPs of any interface that has `sg-web` attached".

```mermaid
flowchart LR
    NET["Internet"] -->|"443 from 0.0.0.0/0"| ALB["ALB, sg-alb"]
    ALB -->|"source sg-alb"| WEB["Web tier, sg-web"]
    WEB -->|"3306, source sg-web"| DB["RDS, sg-db"]
```

Why this matters:

- **Auto Scaling friendly.** New instances join `sg-web` and are allowed at once, with no IP addresses to edit.
- **Cheap on quota.** A rule referencing an SG counts as **one rule**, however many members it has. A customer-managed prefix list counts as its **maximum size**.
- **Rules are not copied.** Referencing `sg-alb` doesn't inherit `sg-alb`'s rules.
- **Not transitive.** DB allows web and web allows ALB; the ALB still can't reach the DB.
- **Scope.** Inbound references work within the same VPC, across a **peering connection**, or across a **transit gateway**. Outbound references work within the same VPC or across peering. If a referenced group in a peer VPC is deleted, your rule becomes **stale** and you must clean it up.

### The default security group

Every VPC has an SG named `default`. **Inbound**: all traffic, but **only from members of itself**. **Outbound**: all traffic. You **can't delete it** but can edit its rules. If you launch an instance without choosing a group, it gets this one. AWS recommends purpose-built groups instead.

### When tracking does not apply

Not every flow is tracked. If an SG allows **all TCP/UDP traffic from `0.0.0.0/0`** in one direction and **all traffic on all ports to `0.0.0.0/0`** in the other, the flow is **untracked**: responses are allowed by the rules, not by state.

This changes what happens when you edit rules:

- **Tracked flow** (say, SSH allowed only from `198.51.100.7/32`): removing the rule **does not interrupt** the existing session; it continues until it times out.
- **Untracked flow** (SSH from `0.0.0.0/0` with open outbound): removing the rule **drops it immediately**.

So for the second pre-question: usually **no**. To cut tracked connections at once, AWS's answer is a **NACL deny**: a NACL blocking traffic in either direction breaks existing connections. Connections through NAT gateways, Network Load Balancers, interface endpoints and Lambda interfaces are always tracked.

### What SGs never filter

Traffic to the **Amazon DNS resolver**, **DHCP**, **instance metadata**, **Amazon Time Sync** and Windows licence activation bypasses SGs. To filter DNS, use **Route 53 Resolver DNS Firewall**.

## Consequences and trade-offs

- **Simple rules.** Statefulness means you write the inbound rule for a server and you're done; no ephemeral port ranges.
- **No denies.** "Block this attacker's IP" needs a NACL or AWS WAF, never an SG.
- **Quotas** (soft): **60 inbound and 60 outbound rules per SG**, **5 SGs per network interface** (up to 16), with rules × groups capped at **1,000**; 2,500 SGs per Region.
- **As of 2026,** a security group can be **associated with several VPCs in the same Region** (Security Group VPC Associations), except a default SG, and not with a default VPC. Exam questions assume an SG belongs to one VPC.

## Worked scenario: three tiers

```bash
# ALB: HTTPS from the internet
aws ec2 authorize-security-group-ingress --group-id sg-alb \
    --protocol tcp --port 443 --cidr 0.0.0.0/0
# Web: only from the ALB's group
aws ec2 authorize-security-group-ingress --group-id sg-web \
    --protocol tcp --port 8080 --source-group sg-alb
# DB: MySQL only from the web group
aws ec2 authorize-security-group-ingress --group-id sg-db \
    --protocol tcp --port 3306 --source-group sg-web
```

No outbound edits are needed: the default allow-all outbound rule lets the ALB and web tier start their connections, and replies ride on tracked state. When Auto Scaling adds web instances, they inherit DB access the moment they launch with `sg-web`.

## Exam tips & traps

- **Stem keywords:** "stateful" → SG. "instances scale in and out / IPs change" → **reference the security group**, not a CIDR. "only the web tier may reach the database" → DB SG with **source = web SG**.
- **Classic wrong answer:** "add a deny rule to the security group". SGs have **allow rules only**.
- **Trap:** "removing outbound rules stops the server replying". False: replies are tracked.
- **Trap:** "removing the SG rule kills the attacker's session". Not for a tracked flow; use a **NACL deny**.
- **Default SG:** inbound only from itself, outbound all; can't be deleted.
- **Numbers:** 60 rules per direction per SG; 5 SGs per ENI (up to 16); an SG reference = 1 rule.
