---
id: aws-025-nat-part-2
domain: aws
title: "NAT — Part 2: NAT HA, NAT Instances, IPv6 Egress-Only & Cost"
order: 25
section: "Virtual Private Cloud (VPC)"
sources:
  - https://docs.aws.amazon.com/vpc/latest/userguide/nat-gateway-basics.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/VPC_Internet_Gateway.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/nat-gateways-regional.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/vpc-nat-comparison.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/VPC_NAT_Instance.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/work-with-nat-instances.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/egress-only-internet-gateway.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/nat-gateway-pricing.html
  - https://docs.aws.amazon.com/vpc/latest/privatelink/gateway-endpoints.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/amazon-vpc-limits.html
  - https://aws.amazon.com/about-aws/whats-new/2025/11/aws-nat-gateway-regional-availability/
preQuestions:
  - "A VPC spans AZ-A and AZ-B, and all private subnets route 0.0.0.0/0 to a single NAT gateway in AZ-A. AZ-A goes down. Do the instances in AZ-B still reach the internet?"
  - "You launch an EC2 instance, install iptables NAT rules, and point a private subnet's default route at it. Packets from the private subnet reach it but never leave. Which EC2 setting is still at its default?"
---
# NAT — Part 2: NAT HA, NAT Instances, IPv6 Egress-Only & Cost

[[aws-024-nat-part-1|Part 1]] covered how a NAT gateway rewrites source addresses and ports. This part covers surviving an Availability Zone (AZ) failure, the older NAT instance, the IPv6 replacement for NAT, and why NAT gateways show up so often in cost questions.

## The problem: a NAT gateway lives in one AZ

A **zonal NAT gateway**, the classic kind and still the default, is created in one subnet, so it lives in one AZ. AWS builds redundancy *inside* that AZ, so a single failed server does not take it down. It does **not** spread itself across AZs.

Now look at the pre-question setup. Every private subnet, in both AZs, sends `0.0.0.0/0` to `nat-A` in AZ-A. When AZ-A goes down, the route in AZ-B still points at `nat-A`, and nothing answers. **The AZ-B instances lose internet access** even though their own AZ is healthy. AWS's docs describe exactly this failure.

Compare the **internet gateway** (IGW): AWS describes it as horizontally scaled, redundant and highly available, and you attach **one per VPC** with no AZ to choose. A zonal NAT gateway is only as available as its AZ.

## The mechanism: one NAT gateway per AZ, one route table per AZ

The fix is symmetry:

1. Create a public NAT gateway in a **public subnet in each AZ**.
2. Give the private subnets of **each AZ their own route table**, sending `0.0.0.0/0` to the NAT gateway **in the same AZ**.

```mermaid
flowchart TB
  subgraph AZA["AZ-A"]
    PA["Private subnet A"] -->|"0.0.0.0/0"| NA["NAT GW A, public subnet A"]
  end
  subgraph AZB["AZ-B"]
    PB["Private subnet B"] -->|"0.0.0.0/0"| NB["NAT GW B, public subnet B"]
  end
  NA --> IGW["Internet gateway, one per VPC"]
  NB --> IGW
```

There are two reasons to do this, not one:

- **Resilience.** If AZ-A fails, AZ-B keeps its own exit.
- **Cost.** Traffic from AZ-B to a NAT gateway in AZ-A is cross-AZ data transfer, which AWS bills on top of NAT processing. AWS's cost guidance says to keep resources in the same AZ as their NAT gateway, or to create a NAT gateway in each AZ.

### As of 2026: regional NAT gateways

On **19 November 2025**, AWS added a **regional availability mode** for NAT gateways. Instead of one gateway per AZ, you create one with `--availability-mode regional` and a VPC ID, and no subnet:

- It has a **single NAT gateway ID** for the whole VPC. Every private subnet in every AZ can use the same route entry.
- It **needs no public subnet**. It is a standalone resource, and AWS creates its route table with a route to the IGW.
- It **expands to an AZ automatically** when a network interface appears there, and contracts when the AZ is empty. Expansion can take **up to 60 minutes**. Until then, traffic is handled cross-zone.
- It supports up to **32 IP addresses per AZ**, compared with 8 for a zonal gateway. Each IP adds 55,000 connections to a single destination.
- It **does not support private NAT**. For a private NAT gateway, which has no internet access and is used for routing to other VPCs or on-premises, you still use zonal mode.

AWS now suggests regional mode for every use case except private connectivity. **On the exam:** the SAA-C03 question pool was written before this feature. For "must keep internet access if an AZ fails", the expected answer is **one NAT gateway per AZ with per-AZ route tables**. A regional NAT gateway is the 2026 answer when the stem says "least operational overhead" and lists it as a choice.

## NAT instances: the do-it-yourself version

Before NAT gateways existed, you ran NAT on an ordinary EC2 instance. AWS's NAT AMI is built on Amazon Linux AMI 2018.03, which reached **end of maintenance support on 31 December 2023**. AWS recommends migrating to a NAT gateway. If you really need a NAT instance, you build your own AMI on current Amazon Linux. The exam still asks about NAT instances because they show how routing works.

![Private instance routes through a NAT instance in a public subnet to the internet gateway](https://docs.aws.amazon.com/images/vpc/latest/userguide/images/nat-instance_updated.png)
*Figure: a NAT instance sits in a public subnet, like a public NAT gateway. Source: [Amazon VPC User Guide: NAT instances](https://docs.aws.amazon.com/vpc/latest/userguide/VPC_NAT_Instance.html)*

What you must do, and why:

- **Disable the source/destination check.** By default, every EC2 network interface drops traffic unless the instance itself is the source or the destination. A NAT instance forwards packets whose source is *another* instance, so with the check on it silently drops them. This is the answer to the second pre-question. A NAT gateway has no such setting, because it is not an EC2 instance.
- **Enable forwarding in the OS**: turn on IP forwarding and add an `iptables` masquerade rule.
- **Put it in a public subnet with a public IP or Elastic IP**, like a public NAT gateway.
- **Attach a security group.** AWS's example allows inbound HTTP and HTTPS from the private subnet's CIDR, inbound SSH from your admin network, and outbound HTTP and HTTPS to `0.0.0.0/0`.
- **Route** the private subnet's `0.0.0.0/0` to the **instance**.

| | NAT gateway | NAT instance |
|---|---|---|
| Availability | Redundant within its AZ | You script failover yourself |
| Bandwidth | 5 Gbps, scales to 100 Gbps | Whatever the instance type gives |
| Maintenance | AWS | You patch the OS |
| Security group | **Cannot attach one** | Yes |
| Port forwarding, bastion use | Not supported | Possible |
| Idle timeout | Sends RST | Sends FIN |
| IP fragments | Forwards UDP fragments only | Reassembles UDP, TCP and ICMP |

A NAT instance is the right answer only when the question needs something a gateway cannot do: a security group on the NAT device, port forwarding, or bastion use.

## IPv6: no NAT, an egress-only internet gateway instead

IPv6 addresses in a VPC are **globally unique and public by default**, so there is no address shortage for NAT to solve. The remaining need is to let instances call out while blocking connections that the internet starts. That is the **egress-only internet gateway** (EIGW):

- **IPv6 only.** For IPv4 outbound-only access, you still use NAT.
- **Stateful.** It remembers outbound flows and lets their responses back in.
- **Highly available by design**, like an IGW. You attach **one per VPC**.
- **No security group.** You filter with the subnet's network ACL.
- **No hourly or per-GB charge** for the gateway itself. Normal EC2 data transfer charges still apply.
- Route: `::/0` → `eigw-…`.

Don't confuse it with **NAT64**, where a NAT gateway (with DNS64) lets an IPv6-only workload reach IPv4-only destinations. That bridges address families. It is not "IPv6 outbound only".

## Cost: what a NAT gateway bills, and how to cut it

A NAT gateway bills **for every hour it exists** and **for every GB it processes**. A busy private subnet can easily spend more on NAT processing than on the instances themselves. Two levers come straight from AWS's guidance:

1. **VPC endpoints for AWS services.** A **gateway endpoint** for **S3** or **DynamoDB** is a route-table target with **no additional charge**. Traffic to those services bypasses NAT entirely. Interface endpoints cover many other services. They have their own charges, and AWS points to them as a way to cut NAT data processing costs. See [[aws-082-vpc-endpoints]].
2. **Keep traffic in-AZ**: use a NAT gateway per AZ so you don't pay cross-AZ transfer on top of NAT processing.

In dev and test VPCs, one shared NAT gateway (and its AZ risk) is a fair trade-off.

## Worked scenario: fixing the bill and the single point of failure

A production VPC has private subnets in AZ-a and AZ-b. Both route to one NAT gateway in AZ-a. Nightly jobs in both AZs pull about 5 TB from S3.

Problems:

- AZ-a is a single point of failure.
- All 5 TB pays NAT processing.
- About half of it also pays cross-AZ transfer.

Fix, as illustrative route tables:

```text
rtb-private-a   10.0.0.0/16   local
                0.0.0.0/0     nat-aaaa        (NAT GW in public subnet AZ-a)
                pl-s3-prefix  vpce-s3gw       (S3 gateway endpoint)

rtb-private-b   10.0.0.0/16   local
                0.0.0.0/0     nat-bbbb        (NAT GW in public subnet AZ-b)
                pl-s3-prefix  vpce-s3gw
```

Result: the S3 traffic moves to the free gateway endpoint, removing the largest cost line, and each AZ exits through its own NAT gateway, so one AZ failure no longer cuts off the other.

## Exam tips & traps

- **"Survive an AZ failure" with NAT** → **one NAT gateway per AZ** and **a route table per AZ** pointing to the local one. "One NAT gateway for the whole VPC" is the classic wrong answer, unless the choice is explicitly a 2026 *regional* NAT gateway.
- **"Reduce NAT gateway cost", traffic to S3 or DynamoDB** → **gateway VPC endpoint** (no additional charge). Swapping to a NAT instance or resizing instances is the wrong answer.
- **"IPv6, outbound only"** → **egress-only internet gateway**, not a NAT gateway.
- **"NAT instance not forwarding traffic"** → **source/destination check is still enabled**.
- **"Security group on the NAT device", "port forwarding", "use as bastion"** → only a **NAT instance** can do these. **"Least operational overhead"** → NAT gateway.
- You **cannot attach a security group to a NAT gateway or an EIGW**. Use the subnet's NACL, or security groups on the instances behind it.
- Numbers: NAT gateway **5 → 100 Gbps**. Default quota **5 NAT gateways per AZ** (adjustable). Up to **8 IPs per zonal gateway** and **32 per AZ** for a regional one.
- **Exam era vs 2026:** the pool expects zonal "one per AZ". As of 2026, a **regional NAT gateway** gives multi-AZ HA with one ID and no public subnet, but it **cannot do private NAT**.
