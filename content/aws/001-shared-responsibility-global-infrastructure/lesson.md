---
id: aws-001-shared-responsibility-global-infrastructure
domain: aws
title: "Shared Responsibility Model & Global Infrastructure (Regions, AZs, Edge)"
order: 1
section: "AWS Fundamentals"
sources:
  - https://aws.amazon.com/compliance/shared-responsibility-model/
  - https://docs.aws.amazon.com/global-infrastructure/latest/regions/aws-regions-availability-zones.html
  - https://docs.aws.amazon.com/global-infrastructure/latest/regions/aws-regions.html
  - https://docs.aws.amazon.com/global-infrastructure/latest/regions/aws-availability-zones.html
  - https://docs.aws.amazon.com/whitepapers/latest/aws-fault-isolation-boundaries/availability-zones.html
  - https://docs.aws.amazon.com/whitepapers/latest/aws-fault-isolation-boundaries/regions.html
  - https://docs.aws.amazon.com/whitepapers/latest/aws-fault-isolation-boundaries/zonal-services.html
  - https://docs.aws.amazon.com/whitepapers/latest/aws-fault-isolation-boundaries/regional-services.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/accelerated-recovery.html
  - https://docs.aws.amazon.com/whitepapers/latest/aws-fault-isolation-boundaries/global-services.html
  - https://docs.aws.amazon.com/local-zones/latest/ug/what-is-aws-local-zones.html
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/Introduction.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_UpgradeDBInstance.Maintenance.html
  - https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtimes.html
preQuestions:
  - "A critical OpenSSL vulnerability is announced. Who patches it on (a) your EC2 instance's Ubuntu, (b) your RDS database host, (c) the runtime under your Lambda function: you or AWS?"
  - "You run one EC2 instance and one RDS database, both in a single Availability Zone. A flood takes that AZ offline. Does AWS move them to another AZ for you?"
---
# Shared Responsibility Model & Global Infrastructure

## The problem: who is responsible, and where does it run?

Before any service-specific question, every AWS design decision rests on two foundations:

1. **Who secures what?** AWS runs the hardware, but you configure the software. When a breach happens, the first question is which side owned the failed control.
2. **Where does a resource physically live, and what failure can take it down?** "In the cloud" is not a location. Every resource sits in a specific data center, Availability Zone or Region, and that placement decides its **blast radius** (the scope of what fails together).

## Mechanism 1: the Shared Responsibility Model

AWS splits security into two halves:

- **Security *of* the cloud (AWS):** protecting the infrastructure that runs every service: the hardware, the software, the networking and the facilities. In AWS's words, AWS operates "from the host operating system and virtualization layer down to the physical security of the facilities".
- **Security *in* the cloud (you):** everything you configure. The size of this half **depends on the service you choose**.

The line moves with the level of abstraction:

```mermaid
flowchart LR
    subgraph EC2["EC2: IaaS"]
      E1["You: data, IAM, app, guest OS patches, security groups"]
      E2["AWS: hypervisor, host, network, facility"]
    end
    subgraph RDS["RDS: managed DB"]
      R1["You: data, IAM, network access, encryption choice, maintenance window"]
      R2["AWS: DB engine install and patching, OS, host, facility"]
    end
    subgraph LAM["Lambda / S3 / DynamoDB: abstracted"]
      L1["You: data, code, IAM permissions, encryption options"]
      L2["AWS: OS, platform, runtime patching, scaling, facility"]
    end
```

- **EC2 (Infrastructure as a Service):** you manage the **guest operating system, including updates and security patches**, any software you install, and the **security group** configuration. AWS patches the host and hypervisor below your VM.
- **RDS:** AWS applies operating system and database engine patches during a **maintenance window** you choose. Required security patches are scheduled automatically. You still own who can reach the database (network, security groups), database users, encryption choices and your data.
- **Lambda, S3, DynamoDB (abstracted services):** AWS operates the infrastructure, the OS and the platform. Lambda keeps its managed runtimes patched. You manage your **data** (including encryption options), your **code**, and the **IAM permissions**.

Some controls are **shared**, with each side doing its own part. Patch management is one example: AWS patches the infrastructure and you patch your guest OS and applications. Configuration management and staff training are the others. Physical and environmental controls are fully **inherited** from AWS. **Your data, your IAM configuration and who can reach your resources are always yours**, whatever the service.

## Mechanism 2: the global infrastructure

- **Region:** a separate geographic area such as `eu-west-1` (Ireland). Each Region is **isolated** from the others, so a failure stays within one Region. Resources you create in one Region **don't exist in any other** unless you replicate them yourself. Regions introduced after **March 20, 2019** are **opt-in**: you must enable them before use.
- **Availability Zone (AZ):** one or more discrete data centers with **independent, redundant power, networking and connectivity**. A public Region has **at least three AZs**. AZs in a Region are **up to about 100 km (60 miles) apart**: far enough to avoid shared fate (flood, power, fire), close enough for **synchronous replication with single-digit millisecond latency**. AWS operates over 100 AZs worldwide.
- **Local Zones:** a small extension of a Region placed near a large city. They put compute and storage close to users for low latency or data-residency rules, but their control plane stays in the parent Region.
- **Edge locations (points of presence):** sites used by CloudFront and other edge services to cache content and terminate connections close to users. You don't run EC2 there.

### Resilience scope: what fails together

Every service is one of three kinds:

| Scope | Examples | Fails when… | Your job |
|---|---|---|---|
| **Zonal** | EC2 instance, EBS volume, a subnet | its AZ fails | Deploy copies in several AZs |
| **Regional** | S3, DynamoDB, SQS, Lambda | rarely, the whole Region fails; it is already spread over AZs | Replicate to another Region only for DR |
| **Global** | IAM, Route 53, CloudFront | its data plane is distributed; its control plane is in one Region | Avoid depending on control-plane changes during recovery |

So the answer to the flood pre-question: an EC2 instance in a dead AZ is simply down. AWS does **not** move it. Resilience across AZs is **your** design responsibility, using Auto Scaling over multiple AZs or RDS Multi-AZ, for example.

**On the exam:** IAM, Route 53 and CloudFront are "global services". **As of 2026,** AWS's fault-isolation whitepaper adds nuance: their **control plane** (create and update operations) is hosted in **us-east-1**, while the **data plane** (authenticating calls, answering DNS) runs in every Region or at the edge. Existing roles and DNS records keep working if us-east-1 is impaired, but changing them may not. Route 53 is a partial exception: since December 2025 it offers **accelerated recovery**, a standby control plane in us-west-2 for public DNS records. It is **opt-in per public hosted zone**, must be enabled *before* an outage (not during one), and fails over within about **60 minutes**, so it is not automatic protection.

**AZ names vs AZ IDs.** On the exam, `us-east-1a` in your account may be a different physical AZ from `us-east-1a` in another account, so use the **AZ ID** (for example `use1-az1`) to line up AZs across accounts. As of 2026, AWS maps codes the same way for accounts created from November 2025, but older accounts in the oldest Regions keep independent mappings, so the AZ ID is still the reliable identifier.

## When to choose what

- **One AZ** is fine for dev, test, or a batch job you can rerun.
- **Multi-AZ in one Region** is the default for production: it survives the most common large failure, the loss of one AZ.
- **Multi-Region** is for disaster recovery, regulatory requirements, or users spread across the world. It adds cost and complexity ([[aws-002-ha-ft-dr|HA, FT and DR]]).
- **Choose a Region** by compliance and data residency first, then latency to users, service and feature availability, and price.

## Worked scenario: map a workload

A web app runs in `ap-northeast-1` with 2 EC2 instances behind a load balancer in AZs `a` and `c`, an RDS Multi-AZ database, and user uploads in S3.

```bash
aws ec2 describe-availability-zones --region ap-northeast-1 \
  --query "AvailabilityZones[].[ZoneName,ZoneId]" --output text
# illustrative output
# ap-northeast-1a  apne1-az4
# ap-northeast-1c  apne1-az1
# ap-northeast-1d  apne1-az2
```

- **AZ `a` fails:** the load balancer stops sending traffic to the dead instance and the other instance serves alone (size it for that). RDS fails over to its standby. S3 is unaffected because it is regional.
- **A kernel CVE is announced:** you patch the EC2 guest OS. AWS patches the RDS host during your maintenance window and the S3 fleet without telling you.
- **The whole Region is impaired:** everything is down unless you built a DR copy elsewhere.

## Exam tips & traps

- **Stem keywords:** "patch the guest OS", "configure security groups", "encrypt data" → **customer**. "Physical security", "hypervisor", "hardware disposal" → **AWS**.
- **Classic wrong answer:** "AWS patches the OS of my EC2 instance". It doesn't. On RDS it does.
- **Encryption is always the customer's decision**, even when AWS provides the feature (S3, EBS, RDS).
- **"Highly available"** almost always means **multiple AZs**. One AZ is never HA.
- **Numbers:** at least **3 AZs** per public Region, AZs up to about **100 km** apart, Regions launched after **March 20, 2019** are opt-in.
- **Data stays in its Region** unless you replicate it, which matters for data-residency questions.
- **Use AZ IDs**, not AZ names, to align AZs across accounts.
