---
id: aws-082-vpc-endpoints
domain: aws
title: "VPC Endpoints: Gateway vs Interface (PrivateLink)"
order: 82
section: "Advanced VPC Networking"
sources:
  - https://docs.aws.amazon.com/vpc/latest/privatelink/gateway-endpoints.html
  - https://docs.aws.amazon.com/vpc/latest/privatelink/vpc-endpoints-s3.html
  - https://docs.aws.amazon.com/vpc/latest/privatelink/privatelink-access-aws-services.html
  - https://docs.aws.amazon.com/vpc/latest/privatelink/concepts.html
  - https://docs.aws.amazon.com/vpc/latest/privatelink/create-interface-endpoint.html
  - https://docs.aws.amazon.com/vpc/latest/privatelink/privatelink-share-your-services.html
  - https://docs.aws.amazon.com/vpc/latest/privatelink/create-endpoint-service.html
  - https://docs.aws.amazon.com/vpc/latest/privatelink/vpc-endpoints-access.html
  - https://docs.aws.amazon.com/vpc/latest/privatelink/vpc-limits-endpoints.html
  - https://docs.aws.amazon.com/vpc/latest/privatelink/aws-services-cross-region-privatelink-support.html
  - https://docs.aws.amazon.com/whitepapers/latest/building-scalable-secure-multi-vpc-network-infrastructure/aws-privatelink.html
  - https://aws.amazon.com/about-aws/whats-new/2024/11/aws-privatelink-across-region-connectivity/
preQuestions:
  - "Servers in your data centre reach a VPC over Direct Connect. The VPC has an S3 gateway endpoint. Can the on-premises servers use it to reach S3 privately?"
  - "An interface endpoint for SQS has a network interface in only one Availability Zone. That AZ fails. Can instances in the other AZs still reach SQS through the endpoint?"
---
# VPC Endpoints: Gateway vs Interface (PrivateLink)

## The problem: private subnets can't reach AWS services

Most AWS service APIs (S3, SQS, KMS, CloudWatch…) live in the AWS public zone and answer on public endpoints such as `sqs.us-east-1.amazonaws.com`. An instance in a private subnet has no route to them ([[aws-003-public-vs-private-aws-zones|public vs private zones]]). The traditional fix is a **NAT gateway**, which has three drawbacks:

- it **bills per GB processed**, which hurts when a batch job moves terabytes to S3;
- it gives the subnet a path to the **whole internet**, when you only wanted one service;
- it can't be used from **on-premises** networks or **peered** VPCs, since edge-to-edge routing isn't allowed.

A **VPC endpoint** is a private entry point to a service. The exam cares about two kinds, and they work in completely different ways.

## Mechanism 1: gateway endpoints

A **gateway endpoint** exists only for **Amazon S3 and DynamoDB**, and it has **no network interface and no IP address**. It is a **route table target**.

1. You create the endpoint and pick route tables.
2. AWS adds a route to each one: destination = the service's **AWS-managed prefix list** (`pl-…`, the service's IP ranges in this Region), target = the endpoint (`vpce-…`). You can't edit or delete that route.
3. Instances still resolve and call the **public** S3 name. Their packets match the prefix-list route and go to the endpoint instead of the IGW or NAT.

![Private subnet instances reach Amazon S3 and DynamoDB through gateway endpoints](https://docs.aws.amazon.com/images/vpc/latest/privatelink/images/gateway-endpoints.png)
*Figure: gateway endpoints for S3 and DynamoDB. Source: [AWS PrivateLink Guide: Gateway endpoints](https://docs.aws.amazon.com/vpc/latest/privatelink/gateway-endpoints.html)*

Consequences of "it's only a route":

- **Free.** There is no hourly or per-GB endpoint charge.
- **Can't be reached from outside the VPC.** Resources on the far side of a **VPN, Direct Connect, VPC peering or transit gateway** can't use it, because a route in *your* table means nothing to *their* packets.
- **Security groups** can reference the prefix list in an outbound rule (TCP 443 → `pl-…`). **NACLs can't** reference prefix lists, so a NACL needs the service's CIDR ranges written out.
- **Creating or modifying it resets open TCP connections** to the service through those route tables, so avoid doing it during a long upload.
- **Source IPs change.** S3 now sees the instance's **private** IP, so a bucket policy using `aws:SourceIp` stops matching. Use **`aws:VpcSourceIp`**, **`aws:SourceVpce`** (this endpoint) or **`aws:SourceVpc`** (this VPC) instead.

**Quotas:** **20 gateway endpoints per Region** by default (adjustable), with a hard maximum of 255 per VPC.

## Mechanism 2: interface endpoints (AWS PrivateLink)

An **interface endpoint** is built on **AWS PrivateLink**. You pick **one subnet per AZ**, and AWS creates an **endpoint network interface (ENI)** with a private IP in each. The service then appears *inside* your VPC as those IPs.

- **DNS does the steering.** With **private DNS** enabled, AWS creates a hidden private hosted zone, so `sqs.us-east-1.amazonaws.com` resolves to the ENIs' **private** IPs. SDKs and code need no change. Private DNS is on by default for every service **except S3**.
- **Security group on the endpoint.** The ENIs have a security group, the VPC's default SG if you pick none. It must allow **inbound 443** from clients. A wrong SG shows up as a timeout.
- **Routable from anywhere that can reach the VPC.** On-premises clients (VPN, Direct Connect), peered VPCs and transit gateway spokes can all send packets to those private IPs. On-premises DNS needs a Route 53 Resolver **inbound endpoint** to get the private answers.
- **AZ placement matters.** With ENIs in two AZs, DNS returns a healthy one round-robin. With an ENI in **only one AZ**, clients in every AZ use it, and if that AZ fails, **every AZ loses access**. Production needs at least two AZs.
- **Billed per hour per AZ, plus per GB processed.**
- **Capacity:** 10 Gbps per AZ by default, scaling automatically to 100 Gbps per AZ. MTU is 8,500 bytes. Quota: **50 interface + GWLB endpoints per VPC** (adjustable).

**One-way.** Only the consumer opens connections, and the AWS service can't initiate anything back through the endpoint.

![Interface endpoint network interfaces in two AZs serving instances that reach CloudWatch](https://docs.aws.amazon.com/images/vpc/latest/privatelink/images/interface-endpoint-multi-az.png)
*Figure: an interface endpoint with an endpoint network interface in each of two AZs. Source: [AWS PrivateLink Guide: Access AWS services through PrivateLink](https://docs.aws.amazon.com/vpc/latest/privatelink/privatelink-access-aws-services.html)*

```mermaid
flowchart LR
    subgraph vpc["VPC 10.0.0.0/16"]
      app["App in private subnet"]
      rt["Route table: pl-s3 to vpce-gw"]
      eni["Interface endpoint ENI 10.0.1.25, SG allows 443"]
    end
    app -->|"S3 call"| rt --> gw["Gateway endpoint, free"] --> s3["Amazon S3"]
    app -->|"DNS sqs name gives 10.0.1.25"| eni -->|"PrivateLink"| sqs["Amazon SQS"]
    onprem["On-premises via DX or VPN"] -->|"reaches ENI IP"| eni
    onprem -.->|"cannot use"| gw
```

### Exposing your own service

PrivateLink also works for **your** services. A provider puts the application behind a **Network Load Balancer** and creates an **endpoint service** (see [[aws-063-alb-nlb-gwlb|ALB vs NLB vs GWLB]]). It then allows specific AWS principals and chooses manual or automatic acceptance. Consumers in any account create interface endpoints to it.

- **Overlapping CIDRs are fine.** Consumers reach an ENI in their own VPC, so nothing is routed between the two networks. VPC peering can't do this.
- **Only one service is exposed**, not the provider's whole VPC.
- **Source IP:** the app sees the **NLB's private IPs**. Enable **Proxy Protocol v2** on the NLB to recover the consumer's address.

**Exam era vs now.** On the exam, an interface endpoint reaches a service **in the same Region**. As of 2026, providers can make an endpoint service available to consumers in other Regions (cross-Region PrivateLink, launched November 2024), and some AWS services (for example S3, ECR, KMS) can be reached through an interface endpoint in another Region ("Enable cross Region endpoint"). Exam questions written earlier still assume same-Region.

## The contrast

| | Gateway endpoint | Interface endpoint |
|---|---|---|
| Services | S3, DynamoDB only | Most AWS services (S3 and DynamoDB too), partner and your own services |
| How | Route table → prefix list | ENI with private IP, via PrivateLink |
| Cost | **Free** | **Per AZ-hour + per GB** |
| Security | Endpoint policy, bucket/IAM policy | **Security group** + endpoint policy + IAM/resource policy |
| From on-prem, peered VPC, TGW | **No** | **Yes** |
| DNS | Public name, private path | Private DNS → private IPs |

Both kinds take an **endpoint policy**: a resource policy (max 20,480 characters, must name a `Principal`) that limits what can be done *through* this endpoint. It never grants anything by itself. The default allows full access. An endpoint policy listing only your company's buckets is the classic **data-exfiltration** control: an insider can't copy data to their own bucket through it.

There is a catch. That allow-list also blocks every bucket you do not own. Some AWS services and agents on your instances download logs, drivers or agents from **AWS-owned S3 buckets**, and those requests travel through your S3 gateway endpoint too. AWS's S3 endpoint guide says to make sure the endpoint policy allows `s3:GetObject` on the buckets those services need. A policy that names only your own buckets can therefore break a package, agent or driver download that worked before.

## When to use which

- **S3 or DynamoDB from inside the VPC** → **gateway endpoint**. It is free and cuts NAT data-processing charges ([[aws-025-nat-part-2|NAT cost]]).
- **Any other service, or S3 from on-premises or a peered VPC** → **interface endpoint**.
- **Selling a service to many customer VPCs** with unknown CIDRs → **endpoint service + PrivateLink**, not peering ([[aws-083-vpc-peering|VPC peering]]).
- **Not** an endpoint: general internet egress still needs NAT.

## Worked scenario: S3 for both VPC and data centre

A company's VPC instances and its data centre (over Direct Connect) both upload to S3. It wants no internet path and minimum cost.

1. Create an **S3 gateway endpoint** on the private route tables. VPC traffic now goes there for free.
2. Create an **S3 interface endpoint** in two AZs and choose **"private DNS only for inbound Resolver endpoint"**. On-premises DNS queries for S3, forwarded to the Resolver inbound endpoint, return the interface ENIs' private IPs. VPC instances keep resolving S3 to public IPs, which route to the free gateway endpoint.
3. Lock the bucket to the company's network paths:

```json
{
  "Effect": "Deny",
  "Principal": "*",
  "Action": "s3:*",
  "Resource": ["arn:aws:s3:::corp-data", "arn:aws:s3:::corp-data/*"],
  "Condition": { "StringNotEquals": { "aws:SourceVpce": ["vpce-0gw1111", "vpce-0if2222"] } }
}
```

Result: only on-premises bytes pay interface-endpoint processing. If you had enabled full private DNS instead, VPC traffic would also go through the paid interface endpoint. Note that this Deny also blocks console access from outside the VPC, so real policies add an exception for admin roles.

## Exam tips & traps

- **Stem keywords:** "without traversing the internet", "private subnet must reach S3/DynamoDB", "reduce NAT gateway costs" → **gateway endpoint**. "SQS/KMS/Secrets Manager from a private subnet", "from on-premises over Direct Connect" → **interface endpoint**.
- **Classic wrong answer:** a gateway endpoint for on-premises or a peered VPC. It only serves sources inside the VPC.
- **Classic wrong answer:** "interface endpoints are free". They bill per AZ-hour and per GB.
- **Expose one service to hundreds of VPCs, overlapping CIDRs** → **PrivateLink** (NLB + endpoint service), not peering or a transit gateway.
- **Endpoint times out** → check the **endpoint's security group** (inbound 443) and that private DNS is on.
- **Endpoint policy limited to our buckets, and a service download broke** → the policy also blocks the **AWS-owned buckets** that services use for logs, drivers or agents. Allow `s3:GetObject` on those buckets too.
- **`aws:SourceIp` broke after adding an endpoint** → use `aws:VpcSourceIp` or `aws:SourceVpce`.
- **Numbers:** 20 gateway endpoints per Region (adjustable). 50 interface endpoints per VPC. 10 → 100 Gbps per AZ. Endpoint policy max 20,480 characters.
