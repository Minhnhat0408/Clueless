---
id: aws-003-public-vs-private-aws-zones
domain: aws
title: "Public vs Private AWS Zones"
order: 3
section: "AWS Fundamentals"
sources:
  - https://docs.aws.amazon.com/vpc/latest/userguide/what-is-amazon-vpc.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/VPC_Internet_Gateway.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/vpc-nat-gateway.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/amazon-vpc-limits.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/nat-gateway-basics.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/nat-gateways-regional.html
  - https://docs.aws.amazon.com/vpc/latest/privatelink/gateway-endpoints.html
  - https://docs.aws.amazon.com/vpc/latest/privatelink/vpc-endpoints-s3.html
  - https://docs.aws.amazon.com/vpc/latest/privatelink/privatelink-access-aws-services.html
  - https://aws.amazon.com/vpc/faqs/
  - https://aws.amazon.com/vpc/pricing/
  - https://aws.amazon.com/blogs/aws/new-aws-public-ipv4-address-charge-public-ip-insights/
preQuestions:
  - "An EC2 instance in a VPC with no internet gateway calls `aws s3 ls`. Does the request reach S3?"
  - "An instance with a public IPv4 address uploads a file to an S3 bucket in the same Region. Does that traffic cross the public internet?"
---
# Public vs Private AWS Zones

## The problem: "public" means two different things

A newcomer's mental model of AWS is usually binary: things are either "on the internet" or "in my private network". That model breaks on the first real question: S3 has a public endpoint, but is S3 "on the internet"? Why can't an instance with no internet access reach S3, even though S3 is an AWS service in the same Region?

Adrian Cantrill's course answers this with a **three-zone network model**. It is a **teaching model, not official AWS terminology**: you won't find "AWS public zone" in the AWS docs. But it predicts real behaviour very well, so it is worth learning precisely.

## The mechanism: three zones

1. **The public internet zone.** The internet at large: your laptop, other companies, attackers.
2. **The AWS public zone.** The AWS-owned network that sits **between** the internet and your VPCs. Services with **public endpoints** live here: S3, DynamoDB, SQS, SNS, STS, and the public API endpoints of every service (including the EC2 API itself). They are reachable from the internet, but access is still governed by IAM. "Public" here means *reachable*, not *open*.
3. **The AWS private zone.** Your **VPCs**. A VPC is an isolated private network: by default **nothing gets in or out**. Resources in it, such as EC2 instances and RDS databases, have private IP addresses only.

```mermaid
flowchart LR
    subgraph INET["Public internet zone"]
      U["Users and laptops"]
    end
    subgraph PUB["AWS public zone"]
      S3["S3, DynamoDB, SQS, service APIs"]
    end
    subgraph PRIV["AWS private zone: VPC"]
      IGW["Internet gateway"]
      PubSub["Public subnet: instance with public IP"]
      NAT["NAT gateway, in public subnet"]
      PrivSub["Private subnet: instance, private IP only"]
      GWE["Gateway endpoint"]
    end
    U <--> S3
    U <--> IGW
    IGW <--> S3
    PubSub --> IGW
    PrivSub --> NAT --> IGW
    PrivSub -.->|"S3 or DynamoDB only"| GWE -.-> S3
```

The key insight is that **the private zone is sealed until you add a door**, and every door is a specific VPC component that you configure in a **route table**.

### Door 1: internet gateway (IGW)

An **internet gateway** is a horizontally scaled, redundant, highly available VPC component that connects a VPC to the AWS public zone and, through it, to the internet. It is free (you pay normal data transfer), and it is not a bandwidth bottleneck. Two steps make it work:

- **Routing.** A subnet whose route table has a route to the IGW (usually `0.0.0.0/0 → igw-…`) is by definition a **public subnet**. A subnet without that route is a **private subnet**.
- **Address translation.** The instance itself only knows its **private** IP. It has no idea what its public IPv4 address is. The IGW performs a **1:1 static NAT**: outbound, it rewrites the private source address to the instance's public IPv4 address, and inbound it does the reverse. Without a public IPv4 or IPv6 address, an instance in a public subnet still cannot talk to the internet.

### Door 2: NAT gateway (outbound only)

A **NAT gateway** lets instances in a **private subnet** start connections out (to download patches, or call S3 over its public endpoint) while **nothing outside can start a connection in**. Private instances route `0.0.0.0/0` to the NAT gateway. The NAT gateway lives in a **public subnet** with an Elastic IP and forwards traffic out through the IGW. It maps many private addresses onto one public one. A standard NAT gateway is **zonal**: it lives in one AZ, so the HA pattern is one per AZ. It supports 5 Gbps and scales automatically up to 100 Gbps. The details are in [[aws-024-nat-part-1|NAT part 1]].

### Door 3: VPC endpoints (stay private)

A **gateway endpoint** gives a VPC private access to **S3 and DynamoDB only**, without an IGW or NAT. Creating one adds a route whose destination is an AWS-managed **prefix list** (the service's IP ranges in that Region) and whose target is the endpoint. It is **free**, and it only reaches the service **in the same Region**, because prefix lists are Region-specific. An **interface endpoint** (PrivateLink) instead places network interfaces with private IPs in your subnets for many AWS services, and is charged per hour and per GB. See [[aws-082-vpc-endpoints|VPC endpoints]].

### Does "public" traffic cross the internet?

Usually not. AWS's VPC FAQ states that when instances talk to other instances by public IP, or to a **public AWS service endpoint**, packets that start and end on the AWS network **stay on the AWS global network** (with exceptions for the China Regions and the European Sovereign Cloud). So an instance in a public subnet uploading to S3 via the IGW goes VPC → IGW → AWS public zone → S3, never out onto the internet. That answers the second pre-question.

## Consequences and trade-offs

- **A VPC with no IGW, NAT or endpoint cannot reach S3**, even in the same Region, because S3 lives in the public zone and the VPC has no route there. That answers the first pre-question.
- **Public IPv4 addresses cost money.** On the exam, public IPs are effectively free. **As of 2026,** since February 1, 2024, AWS charges **$0.005 per public IPv4 address per hour**, whether in use or idle. That is one more reason to keep instances private and use NAT or endpoints.
- **NAT gateways cost money per hour and per GB processed.** Sending large volumes to S3 through NAT is a classic waste that a gateway endpoint fixes.
- **NAT is not a security boundary for outbound traffic.** It blocks unsolicited inbound connections, but outbound filtering still needs security groups, NACLs or a firewall.

**On the exam:** the HA answer is one **zonal NAT gateway per AZ, in a public subnet**. **As of 2026,** AWS also offers a **regional NAT gateway** that expands across AZs automatically and does not need a public subnet (it can take up to 60 minutes to expand into a newly used AZ, and it does not support private NAT). Know both, but answer exam questions with the zonal pattern.

## When to use which door

| Need | Door |
|---|---|
| Inbound from the internet, such as a public web server or load balancer | IGW + public IP, in a public subnet |
| Private instances need outbound internet | NAT gateway |
| Private instances need S3 or DynamoDB only | **Gateway endpoint** (free) |
| Private access to other AWS services, or from on-premises | Interface endpoint (PrivateLink) |

## Worked scenario: patch servers and S3 backups

A private subnet in `us-east-2` holds app servers that download OS patches and write about 1 TB per month of backups to S3 in the same Region. Route table for the private subnet:

```
Destination        Target
10.0.0.0/16        local
pl-xxxxxxxx (S3)   vpce-0abc...     # gateway endpoint
0.0.0.0/0          nat-0def...      # NAT gateway in public subnet, AZ a
```

The **most specific route wins**. S3 traffic matches the S3 prefix list and goes through the free endpoint. Everything else, such as patch downloads, goes to the NAT gateway.

Illustrative cost, using the `us-east-2` rates from AWS's own NAT example ($0.045 per hour and $0.045 per GB processed; prices vary by Region):

- without the endpoint, 1,000 GB of backups × $0.045 = **about $45 per month** in NAT processing, on top of the NAT hourly charge;
- with the endpoint, **$0** processing for that S3 traffic. The NAT gateway now only carries the small patch downloads.

## Exam tips & traps

- **Stem keywords:** "private subnet must access S3 / DynamoDB without internet" → **gateway endpoint**. "Download patches from the internet, no inbound access" → **NAT gateway** in a public subnet. "Reachable from the internet" → IGW + public IP.
- **Classic wrong answer:** "put a NAT gateway in the private subnet". It must be in a **public** subnet, whose route goes to the IGW.
- **Another trap:** "the instance's OS is configured with its public IP". It isn't; the IGW translates. The OS only sees the private IP.
- **Gateway endpoints:** S3 and DynamoDB only, same Region only, free, route-table based.
- **Public service endpoint ≠ internet:** traffic between AWS resources stays on the AWS network.
- **Numbers:** public IPv4 costs $0.005 per hour since Feb 2024. A NAT gateway supports 5 Gbps and scales up to 100 Gbps.
- Deeper routing and bastions: [[aws-021-igw-routing-bastion|IGW, routing and bastion hosts]].
