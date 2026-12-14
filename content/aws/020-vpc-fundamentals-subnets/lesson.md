---
id: aws-020-vpc-fundamentals-subnets
domain: aws
title: "VPC Fundamentals & Subnets"
order: 20
section: "Virtual Private Cloud (VPC)"
sources:
  - https://docs.aws.amazon.com/vpc/latest/userguide/vpc-subnet-basics.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/configure-subnets.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/vpc-cidr-blocks.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/subnet-sizing.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/default-vpc-components.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/AmazonDNS-concepts.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/amazon-vpc-limits.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/VPC_Internet_Gateway.html
  - https://docs.aws.amazon.com/vpc/latest/peering/vpc-peering-basics.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/dedicated-instance.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/change-tenancy-vpc.html
  - https://aws.amazon.com/blogs/aws/new-aws-public-ipv4-address-charge-public-ip-insights/
preQuestions:
  - "You create a subnet with CIDR `10.0.0.0/28`. How many EC2 instances can you launch into it, at most, if each needs one private IP?"
  - "You want your VPC to survive the loss of one Availability Zone. Do you create one VPC per AZ, or something else?"
---
# VPC Fundamentals & Subnets

## The problem: you need your own network inside someone else's

When you launch an EC2 instance or an RDS database, it needs an IP address, a way to reach its neighbours, and a boundary that keeps strangers out. On-premises you would buy switches and routers and plan an address range. In AWS you get a **VPC (Virtual Private Cloud)**: a virtual network dedicated to your account and **logically isolated** from every other network in AWS. You choose its IP range, cut it into pieces, and decide what may enter or leave.

Every networking question on SAA-C03 sits on top of two objects, the **VPC** and the **subnet**. If you get their scope and sizing rules wrong, everything built on them (routing, NAT, peering, load balancers) goes wrong too.

## The mechanism

### Two scopes: Region and Availability Zone

- A **VPC spans all the Availability Zones (AZs) of one Region.** It is not "in" any AZ.
- A **subnet** is a slice of the VPC's address range that **lives entirely in one AZ** and cannot span zones. Subnets are where you actually launch resources.

So high availability inside a VPC means **subnets in several AZs**, not several VPCs. That answers the second pre-question.

```mermaid
flowchart TB
    subgraph R["Region: one VPC 10.0.0.0/16"]
      subgraph A["AZ a"]
        S1["Subnet 10.0.0.0/20"]
        S2["Subnet 10.0.16.0/20"]
      end
      subgraph B["AZ b"]
        S3["Subnet 10.0.32.0/20"]
        S4["Subnet 10.0.48.0/20"]
      end
    end
```

![A VPC drawn inside one Region and stretched across three Availability Zones](https://docs.aws.amazon.com/images/vpc/latest/userguide/images/vpc-diagram.png)
*Figure: a VPC spans all Availability Zones of its Region. Source: [Amazon VPC User Guide: VPCs and subnets](https://docs.aws.amazon.com/vpc/latest/userguide/vpc-subnet-basics.html)*

### CIDR: how address ranges are written

A **CIDR block** such as `10.0.0.0/16` is a base address plus a **prefix length**. The `/16` means the first 16 bits are fixed and the remaining 16 bits are free, so the block holds 2^16 = 65,536 addresses. Each extra prefix bit halves the size: `/24` = 256 addresses, `/28` = 16.

AWS's rules for IPv4:

- A VPC's CIDR must be between **`/16` (65,536 addresses)** and **`/28` (16 addresses)**.
- A subnet's CIDR uses the same `/16`–`/28` range and must fit inside the VPC's block. Subnets in one VPC **cannot overlap**.
- You can later add **secondary IPv4 CIDR blocks** to grow a VPC. The quota is **5 IPv4 CIDR blocks per VPC** (primary included), adjustable up to 50. You can remove a secondary block, but you **cannot disassociate the primary** block the VPC was created with.

AWS recommends RFC 1918 private ranges (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`). Pick a range that does **not overlap** with any network you might connect to later. AWS refuses to peer VPCs with matching or overlapping CIDR blocks, and overlapping ranges make routing to on-premises ambiguous (see [[aws-083-vpc-peering|VPC peering]]).

### The five reserved addresses

In **every** subnet, AWS keeps the **first four and the last** IPv4 address. For `10.0.0.0/24`:

| Address | Reserved for |
|---|---|
| `10.0.0.0` | Network address |
| `10.0.0.1` | The VPC router |
| `10.0.0.2` | DNS (Amazon-provided resolver) |
| `10.0.0.3` | Future AWS use |
| `10.0.0.255` | Broadcast address (VPCs don't support broadcast, so it is simply reserved) |

A `/28` therefore has 16 − 5 = **11 usable addresses**. That answers the first pre-question: at most 11 instances, fewer if anything else (a load balancer node, a NAT gateway, a Lambda ENI) also takes an IP.

The DNS resolver itself sits at the **base of the VPC's primary CIDR + 2** (`10.0.0.2` in a `10.0.0.0/16` VPC) and also at the link-local address `169.254.169.253`. AWS still reserves "base + 2" in every other subnet too.

### What a new VPC comes with

Every VPC is created with a **main route table**, a **default network ACL**, a **default security group** and a **default DHCP option set**. A custom VPC has **no internet gateway** and no route out, so nothing can get in or out until you add one. What makes a subnet "public" is purely its route table, covered in [[aws-021-igw-routing-bastion|IGW and route tables]].

### Instance tenancy: a VPC-level attribute

Every VPC also carries an **instance tenancy** attribute, `default` or `dedicated`. It decides what *hardware* instances launched into the VPC run on:

- **`default` tenancy (the norm):** instances run on shared hardware, so other AWS accounts may use the same physical server. You can still ask for single-tenant hardware **per instance** at launch by setting that instance's tenancy to `dedicated`.
- **`dedicated` tenancy:** **every** instance launched into the VPC runs as a **Dedicated Instance**, on hardware dedicated to your account, with no per-instance opt-out. Dedicated Instances are billed per instance and give no host visibility or host affinity. For per-host billing, visibility of sockets and cores, and affinity you need a **Dedicated Host**, covered in [[aws-035-ec2-purchase-options-part-2|EC2 purchase options, part 2]].

Three consequences to remember. You **cannot change a VPC from `default` to `dedicated`** after creation: a dedicated VPC means creating a new VPC. You *can* switch `dedicated` back to `default`, but only with the CLI or API (`modify-vpc-tenancy`, not the console), and it only affects instances launched afterwards. Finally, some instance types and some AWS services or features are not supported in a dedicated-tenancy VPC, and the EBS volumes of a Dedicated Instance still do not run on single-tenant hardware.

### The default VPC

AWS creates **one default VPC per Region** so a new account can launch an instance with zero setup:

- CIDR **`172.31.0.0/16`**;
- a **`/20` default subnet in every AZ** (4,096 addresses each);
- an internet gateway, attached, with `0.0.0.0/0 → IGW` in the main route table;
- **public IPv4 addresses auto-assigned** to instances launched into default subnets.

So **every default subnet is public**. There is no private tier. A custom VPC, by contrast, does not auto-assign public IPv4 addresses.

### DNS attributes

Two VPC attributes control DNS:

- **`enableDnsSupport`**: whether queries to the Amazon-provided DNS server succeed. Default **true**.
- **`enableDnsHostnames`**: whether instances with a public IP get a **public DNS hostname**. Default **false** in a custom VPC, true in the default VPC.

If you use a **Route 53 private hosted zone** or **private DNS on interface VPC endpoints (PrivateLink)**, **both must be true**. "My private hosted zone doesn't resolve" in a custom VPC is a classic symptom of `enableDnsHostnames = false`.

## Consequences and trade-offs

- **The primary CIDR is a one-way door.** You can grow with secondary blocks, but you cannot shrink or remove the original. Choose a range that is big enough and unique across your organisation.
- **Small subnets waste a larger share.** Five reserved addresses are 31% of a `/28` but under 0.2% of a `/20`.
- **Subnet count multiplies.** Tiers × AZs: a 3-tier app across 3 AZs needs 9 subnets. The default quota is **200 subnets per VPC** and **5 VPCs per Region** (both adjustable).
- **The default VPC is convenient but flat.** Everything is public, and public IPs cost money. **On the exam**, public IPs are free background noise. **As of 2026**, AWS has charged **$0.005 per hour for every public IPv4 address** (in use or idle) since February 1, 2024, so auto-assigning them everywhere has a real cost.

## When to use what

| Situation | Choice |
|---|---|
| Quick experiment in a fresh account | Default VPC is fine |
| Production, anything with a database | Custom VPC with private subnets per AZ |
| VPC running out of addresses | Add a **secondary CIDR block** |
| Will connect to on-prem or other VPCs later | Choose a non-overlapping range now |
| Private hosted zone or PrivateLink private DNS | Enable **both** DNS attributes |

## Worked scenario: carving a VPC

A team plans a 3-tier app across 3 AZs, with room for a fourth tier and AZ later. They take `10.16.0.0/16` (not `10.0.0.0/16` and not `172.31.0.0/16`, both very common) and slice it into `/20` subnets:

```bash
aws ec2 create-vpc --cidr-block 10.16.0.0/16
aws ec2 modify-vpc-attribute --vpc-id vpc-0abc --enable-dns-hostnames '{"Value":true}'

# web tier, AZ a / b / c
aws ec2 create-subnet --vpc-id vpc-0abc --cidr-block 10.16.0.0/20  --availability-zone us-east-1a
aws ec2 create-subnet --vpc-id vpc-0abc --cidr-block 10.16.16.0/20 --availability-zone us-east-1b
aws ec2 create-subnet --vpc-id vpc-0abc --cidr-block 10.16.32.0/20 --availability-zone us-east-1c
# app tier: 10.16.48.0/20, 10.16.64.0/20, 10.16.80.0/20
# db tier:  10.16.96.0/20, 10.16.112.0/20, 10.16.128.0/20
```

A `/16` holds sixteen `/20`s. Nine are used, seven stay spare. Each `/20` has 4,096 − 5 = **4,091 usable** addresses. Six months later the app tier needs more room: `aws ec2 associate-vpc-cidr-block --cidr-block 10.17.0.0/16` adds a secondary block without touching anything already running.

## Exam tips & traps

- **Stem keywords:** "usable IP addresses in a /28" → **11**. "Run out of IP addresses in the VPC" → **add a secondary CIDR block**, not rebuild. "Private hosted zone not resolving" → **`enableDnsHostnames` and `enableDnsSupport` both true**.
- **Classic wrong answer:** "create one VPC per AZ for high availability". A VPC already spans every AZ in its Region; you need **subnets in multiple AZs**.
- **Another trap:** "a subnet spans two AZs". It can't. One subnet = one AZ.
- **Default VPC:** `172.31.0.0/16`, a `/20` per AZ, all subnets public, IGW attached.
- **Numbers:** VPC and subnet CIDR `/16`–`/28`; 5 reserved IPs per subnet; 5 IPv4 CIDRs per VPC (up to 50); 200 subnets per VPC; 5 VPCs per Region (soft limits).
- **"Instances must run on single-tenant hardware, for every instance in the VPC"** → a **dedicated-tenancy VPC**. Tenancy can't be raised from `default` to `dedicated` later, so the answer is a new VPC. If only some instances need it, launch those with `dedicated` tenancy in a default VPC.
- **Overlapping CIDRs** are why a peering request fails; the fix is re-addressing, not a setting.
