---
id: aws-034-ec2-purchase-options-part-1
domain: aws
title: "EC2 Purchase Options — Part 1: On-Demand, Savings Plans & Reserved Instances"
order: 34
section: "Elastic Compute Cloud (EC2)"
sources:
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/instance-purchasing-options.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ec2-on-demand-instances.html
  - https://docs.aws.amazon.com/savingsplans/latest/userguide/what-is-savings-plans.html
  - https://docs.aws.amazon.com/savingsplans/latest/userguide/plan-types.html
  - https://docs.aws.amazon.com/savingsplans/latest/userguide/sp-ris.html
  - https://docs.aws.amazon.com/savingsplans/latest/userguide/sp-applying.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ec2-reserved-instances.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/reserved-instances-scope.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/reserved-instances-types.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/apply_ri.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ri-convertible-exchange.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ri-market-general.html
  - https://aws.amazon.com/ec2/pricing/reserved-instances/
  - https://aws.amazon.com/about-aws/whats-new/2025/12/database-savings-plans-savings/
preQuestions:
  - "You buy a 1-year No Upfront Reserved Instance for an m5.large, then shut the workload down after 3 months. Do you keep paying for the remaining 9 months?"
  - "Your team expects to move from EC2 instances to Fargate containers sometime next year, but compute spend will stay about the same. Which commitment keeps its discount through the move: an EC2 Instance Savings Plan, a Standard RI, or something else?"
---
# EC2 Purchase Options — Part 1: On-Demand, Savings Plans & Reserved Instances

## The problem

The same `m5.large` running the same code can cost very different amounts. The difference depends on **what you promise AWS** in return:

- If you promise nothing, you pay the full rate.
- If you promise to spend money for 1 or 3 years, the rate drops sharply. You then pay **even when you don't use it**.

Choosing badly either wastes the discount or locks you into a commitment that no longer fits. This part covers the options built on **commitment**. [[aws-035-ec2-purchase-options-part-2|Part 2]] covers the ones built on **spare capacity** and **isolation**: Spot, Capacity Reservations, Dedicated Instances and Dedicated Hosts.

## The options at a glance

| Option | What you commit to | Max discount vs On-Demand |
|---|---|---|
| **On-Demand** | nothing | none |
| **Compute Savings Plan** | **$ per hour** of compute, for 1 or 3 years | up to **66%** |
| **EC2 Instance Savings Plan** | $ per hour, within **one instance family in one Region** | up to **72%** |
| **Convertible RI** | one instance configuration, but exchangeable | up to **66%** |
| **Standard RI** | one instance configuration: type, Region or AZ, OS, tenancy | up to **72%** |

Spot, Capacity Reservations and Dedicated tenancy are in Part 2.

## On-Demand: the baseline

You pay **by the second** while the instance is `running`, with a **60-second minimum** each time it starts. There is no commitment and no upfront payment, but it is the highest rate.

On-Demand suits short, spiky or unpredictable workloads that **must not be interrupted**: dev and test environments, a new service whose load you can't predict yet, and the burst above your committed baseline.

On-Demand **doesn't reserve capacity**. If an AZ runs short of a type, a launch can fail. Guaranteed capacity is a Part 2 topic.

## Savings Plans: commit to dollars, not to instances

A **Savings Plan** is a promise to spend a fixed amount of **$ per hour** for **1 year** (365 days) or **3 years** (1,095 days).

Each hour, AWS bills your eligible usage at the discounted Savings Plan rates until that hour's commitment is used up. Any usage beyond the commitment is billed at On-Demand rates. If you use less, you still pay the full commitment for that hour. The unused part is simply lost.

```mermaid
flowchart TD
    U["This hour's EC2, Fargate and Lambda usage"] --> RI{"Matching RI?"}
    RI -->|"yes"| R["Billed at the RI rate"]
    RI -->|"no"| SP{"Savings Plan commitment<br/>left this hour?"}
    SP -->|"yes"| D["Billed at the SP rate<br/>highest savings percent first"]
    SP -->|"no"| O["Billed On-Demand"]
```

The order matters:

1. **RIs are applied first.** Savings Plans apply to whatever usage is left.
2. Within that usage, the plan covers the items with the **highest savings percentage first**.
3. Savings Plans **don't apply to Spot**.
4. In an AWS Organization with consolidated billing, the discount can be **shared across accounts** according to your sharing preferences (see [[aws-008-organizations-scps-rcps|Organizations]]).

The plan types:

- **Compute Savings Plans** give **up to 66%** off.
  - They apply regardless of **instance family, size, Region, OS and tenancy**.
  - They also cover **AWS Fargate** and **AWS Lambda**.
  - This is the "we will keep spending, but the shape will change" plan.
- **EC2 Instance Savings Plans** give **up to 72%** off.
  - They are locked to **one instance family in one Region**, for example `m5` in us-east-1.
  - Inside that family you may change size, OS and tenancy freely.
- **SageMaker AI Savings Plans** give up to 64% off SageMaker instance usage. They are outside the SAA focus.
- **Database Savings Plans** are newer than the exam (announced **December 2025**). They give up to 35% off a range of AWS database services, with a 1-year term.

Both compute plan types also cover the EC2 instances inside **EMR, EKS and ECS** clusters. They don't cover the EKS control-plane charge or the **$2/hour Dedicated Instance fee**.

For the compute plans you choose **All Upfront**, **Partial Upfront** or **No Upfront** (Database Savings Plans: no upfront only). The more you pay upfront, the bigger the discount. **The commitment can't be changed or cancelled.** If your usage grows, you buy an additional plan.

## Reserved Instances: commit to a configuration

A **Reserved Instance (RI)** is **not a server**. It is a **billing discount** that AWS applies automatically to running instances that match its attributes. Those attributes are the **instance type, platform (OS), tenancy and scope**, held for a **1- or 3-year term**.

You choose one of three payment options:

- **All Upfront**: pay everything at the start, with no hourly charge afterwards.
- **Partial Upfront**: pay part at the start, then a discounted hourly rate for **every hour of the term, used or not**.
- **No Upfront**: pay the discounted hourly rate for **every hour of the term, used or not**.

You **can't cancel** an RI. When it expires it **doesn't renew**: the instance keeps running at On-Demand rates.

### Scope: regional vs zonal

| | Regional RI | Zonal RI |
|---|---|---|
| Reserves capacity | **no** | **yes, in that AZ** |
| Where the discount applies | **any AZ** in the Region | only that AZ |
| Instance size flexibility | **yes**: Linux/Unix, default tenancy, within the family | no |
| Price | same | same |

**Size flexibility** works through **normalization factors**. A `large` is worth 4 units, an `xlarge` 8 and a `2xlarge` 16. So one regional `m5.2xlarge` Linux RI (16 units) can cover two `m5.xlarge` instances, or four `m5.large` instances, or half of an `m5.4xlarge`.

### Offering class: Standard vs Convertible

| | Standard RI | Convertible RI |
|---|---|---|
| Discount | **largest**, up to 72% | smaller, up to 66% |
| Modify (AZ, scope, size within the family) | yes | yes |
| **Exchange** for another family, OS or tenancy | **no** | **yes**, any number of times, for equal or greater value |
| Sell in the **RI Marketplace** | **yes** | **no** |

### RIs or Savings Plans?

AWS's own docs now say: **"We recommend Savings Plans over Reserved Instances."**

- An EC2 Instance Savings Plan gives the same maximum discount as a Standard RI without tying you to an OS or tenancy.
- A Compute Savings Plan gives the same discount as a Convertible RI without manual exchanges.

What RIs still offer that Savings Plans don't:

- a **zonal RI reserves capacity**. A Savings Plan never does, but you can pair a plan with an On-Demand Capacity Reservation;
- a **Standard RI can be resold** on the Marketplace.

On the exam, both appear. Match the stem's flexibility words to the product.

## When to use what

- **Unknown or short-lived load, or it can't be interrupted** → **On-Demand**.
- **Steady 24/7 baseline, and the family and Region won't change** → an **EC2 Instance Savings Plan** or a **Standard RI**, with 3 years and All Upfront for the lowest price.
- **Steady spend, but the shape will change** (new instance families, other Regions, Fargate or Lambda) → a **Compute Savings Plan**.
- **You need the discount and reserved capacity in one specific AZ** → a **zonal RI**.
- **You might need to switch families mid-term, and you want an RI** → a **Convertible RI**.

## Worked scenario: sizing a commitment

An illustrative cost calculation with invented round rates; real prices vary by Region.

- **Workload**: 10 `m5.xlarge` instances run 24/7. Another 6 run only during business hours, 8 hours a day.
- **Assumed rates**: On-Demand **$0.20/h**. A 3-year Compute Savings Plan rate of **$0.12/h** (40% off).

The plan:

- **Commit only to the floor.** Ten instances at $0.12/h is a commitment of **$1.20/h**.
- Each hour, those 10 instances cost $1.20 instead of $2.00. That saves **$0.80/h**, about **$7,000 a year**.
- The 6 business-hours instances run On-Demand: 6 × $0.20 × 8 h = $9.60 a day.
- **If you committed to all 16**, you would pay $1.92/h around the clock. During the 16 quiet hours each day, $0.72/h of that commitment buys nothing. That wastes $11.52 a day, nearly three times the $3.84 the extra six save (6 × $0.08 × 8 h). Over-committing costs about **$7.70 a day more**: $46.08 vs $38.40.

**Rule of thumb:** commit to the **minimum** you are confident about. Cover the rest with On-Demand, or with Spot if it can tolerate interruption (see Part 2).

## Exam tips & traps

- **Stem keywords:**
  - "steady state, 1 or 3 years, lowest cost, no changes" → **Standard RI** or **EC2 Instance Savings Plan**, **3-year All Upfront**;
  - "may change instance family, Region, or move to Fargate or Lambda" → **Compute Savings Plan**;
  - "short-term, unpredictable, can't be interrupted" → **On-Demand**.
- **Classic wrong answer:** "buy a regional RI to guarantee capacity". Only a **zonal** RI reserves capacity. Savings Plans never do.
- **Classic wrong answer:** "cancel the RI or Savings Plan when the project ends". Neither can be cancelled. An unused **Standard** RI can be **sold** in the RI Marketplace; a Convertible RI can't.
- **Convertible RIs** can be **exchanged** for another family, OS or tenancy. Standard RIs can only be **modified**: AZ, scope and size within the family.
- **No Upfront still means paying every hour of the term.** An RI is a billing discount, not an instance.
- **Numbers to memorise:**
  - Compute SP up to **66%**;
  - EC2 Instance SP and Standard RI up to **72%**;
  - terms of **1 or 3 years**;
  - On-Demand billed per second with a **60-second** minimum.
