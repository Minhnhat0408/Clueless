---
id: aws-035-ec2-purchase-options-part-2
domain: aws
title: "EC2 Purchase Options — Part 2: Spot, Capacity Reservations & Dedicated Hosts"
order: 35
section: "Elastic Compute Cloud (EC2)"
sources:
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/instance-purchasing-options.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/using-spot-instances.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/spot-best-practices.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/spot-interruptions.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/interruption-behavior.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/spot-instance-termination-notices.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/rebalance-recommendations.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/billing-for-interrupted-spot-instances.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/spot-requests.html
  - https://docs.aws.amazon.com/license-manager/latest/userguide/license-manager.html
  - https://docs.aws.amazon.com/license-manager/latest/userguide/host-resource-group-launch.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/using-spot-instances-request.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/how-spot-instances-work.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/capacity-reservation-overview.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ec2-capacity-reservations.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/dedicated-hosts-overview.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/dedicated-instance.html
  - https://aws.amazon.com/ec2/pricing/dedicated-instances/
  - https://aws.amazon.com/blogs/aws/new-ec2-spot-blocks-for-defined-duration-workloads/
preQuestions:
  - "You buy an On-Demand Capacity Reservation for 10 instances in one AZ and run only 6 of them. How many instances do you pay for, and at what rate?"
  - "A batch job runs on Spot. EC2 needs the capacity back. How much warning does the instance get, and what happens to it by default?"
---
# EC2 Purchase Options — Part 2: Spot, Capacity Reservations & Dedicated Hosts

## The problem: price, capacity and tenancy are separate knobs

[[aws-034-ec2-purchase-options-part-1|Part 1]] covered how to pay less for capacity you use steadily: Savings Plans and Reserved Instances. Three other needs do not fit that model:

1. **Pay much less, and accept being evicted.** That is **Spot**.
2. **Be sure the capacity exists when you need it.** That is a **Capacity Reservation**. A discount alone does not guarantee that an AZ has a free `m5.large` on launch day.
3. **Do not share physical hardware with other customers**, for compliance or for licences counted per socket or per core. That is **Dedicated Instances** or **Dedicated Hosts**.

Keep these three axes apart. Most wrong exam answers mix them up, for example "a Capacity Reservation gives a discount".

## Spot: spare capacity, sold cheaply, taken back

A **Spot Instance** runs on EC2 capacity that nobody is using at the moment. AWS quotes savings of **up to 90%** versus On-Demand. In return, EC2 can **interrupt** the instance when it needs that capacity back.

Terms you need:

- **Spot capacity pool**: unused instances of one instance type in one AZ, for example `m5.large` in `us-east-1a`. Each pool has its own supply.
- **Spot price**: set by EC2 per pool, "adjusted gradually based on the long-term supply of and demand". **There is no bidding.** You may set an optional maximum price, but AWS warns that this makes interruptions *more* frequent. Without one, you never pay more than the On-Demand price.
- **Interruption behaviour**: **terminate** (the default), **stop** or **hibernate**. Stop requires a *persistent* request, and EC2 restarts the instance when capacity returns. While it is stopped, you pay only for the EBS volumes.
- **Request type**: a Spot request is either **one-time** or **persistent**, and one-time is the default. A **one-time** request is done once its instances launch, and if the instance is interrupted the request is **not resubmitted**, so the only valid interruption behaviour is terminate. A **persistent** request is **resubmitted to replenish** an interrupted instance, which is what makes **stop** and **hibernate** possible. It stays active until you cancel it or its optional expiry date passes. Because it is persistent, **terminating** the instance by hand just moves the request back to `open` and EC2 launches a **new** Spot Instance. To stop the workload for good, **cancel the request first**. Cancelling an active request does **not** terminate its running instance, so terminate that yourself afterwards.

What happens when EC2 reclaims capacity:

```mermaid
sequenceDiagram
    participant EC2 as EC2 capacity service
    participant I as Spot instance
    participant EB as EventBridge
    EC2->>I: Rebalance recommendation, elevated risk
    EC2->>EB: Rebalance recommendation event
    Note over I: Optional early action: drain, checkpoint, launch a replacement
    EC2->>I: Interruption notice in metadata instance-action
    EC2->>EB: Spot interruption warning event
    Note over I: About two minutes to finish up
    EC2->>I: Terminate, stop or hibernate
```

1. A **rebalance recommendation** may arrive first. It says the instance is at elevated risk, and it can arrive before the two-minute notice. ASGs and EC2 Fleet can act on it automatically with **Capacity Rebalancing**.
2. The **interruption notice** gives **two minutes** of warning. It appears as an EventBridge event and in instance metadata at `spot/instance-action`. One exception: with **hibernate**, hibernation starts immediately and there is no two-minute window.
3. The instance is terminated, stopped or hibernated.

**Billing detail.** If EC2 interrupts a Linux or Windows Spot Instance in its first hour, you pay nothing for that instance usage. After the first hour, you pay per second.

**Spot and Savings Plans do not stack.** Spot usage is not covered by Savings Plans, and Spot spend does not count toward a Compute Savings Plan commitment.

### Running Spot well

AWS's best-practice rules:

- Be flexible across **at least 10 instance types**, and use **all AZs**. Every type-and-AZ pair is a separate pool, so more pools means fewer interruptions.
- Use the **`price-capacity-optimized`** allocation strategy. It picks the pools with the most spare capacity, then the lowest price.
- Launch through an **Auto Scaling group with a mixed instances policy** (see [[aws-065-launch-templates-asg|Launch Templates & ASGs]]) or **EC2 Fleet**.

**On the exam**, "Spot Fleet" appears as the way to run a fleet of Spot Instances, and older material mentions **Spot blocks**, Spot with a fixed 1–6 hour duration. **As of 2026**, AWS calls the `RequestSpotFleet` and `RequestSpotInstances` APIs legacy ("DO NOT USE") and points to ASGs or EC2 Fleet. Spot blocks closed to new customers on 1 July 2021, and existing users lost them after 31 December 2022. Never pick Spot blocks.

**Good fits:** batch, data analysis, CI, rendering, containerised and stateless web tiers behind a load balancer. **Bad fits:** a single stateful database, tightly coupled jobs, or anything that cannot lose a node.

## Capacity Reservations: capacity, not a discount

An **On-Demand Capacity Reservation (ODCR)** sets aside capacity for a given **instance type, platform, AZ and tenancy**.

- **Immediate use**: no term. Modify or cancel it at any time.
- **Future-dated**: you choose a start date and a commitment duration. The minimum is 32 vCPUs, and cancelling during the commitment may cost a fee.
- **You pay the On-Demand rate for the reserved capacity whether or not instances run in it.** That answers the first pre-question: you pay for all 10, at the On-Demand rate. The 6 running instances use the reservation, and the 4 empty slots are billed as unused capacity.
- Matching instances use an *open* reservation automatically. A *targeted* reservation only accepts instances that name it.
- A reservation can be **shared with other accounts** and created inside a **cluster placement group**, but not in a spread or partition group.

How it compares with the Part 1 options (from the AWS docs table):

| | Capacity Reservation | Zonal RI | Regional RI | Savings Plans |
|---|---|---|---|---|
| Term | None, or a chosen commitment | 1 or 3 years | 1 or 3 years | 1 or 3 years |
| Reserves capacity | Yes, one AZ | Yes, one AZ | No | No |
| Billing discount | **No** | Yes | Yes | Yes |

To get a discount on reserved capacity, **combine the ODCR with a Savings Plan or a regional RI**. Zonal RI discounts do *not* apply to Capacity Reservations.

**Capacity Blocks for ML** are a separate type: GPU instances reserved for a defined window starting on a future date, for training runs.

## Dedicated Instances vs Dedicated Hosts

Both run your instances on physical servers that no other customer uses. AWS states there are **no performance, security or physical differences** between them. The differences are about control and licensing.

| | **Dedicated Host** | **Dedicated Instance** |
|---|---|---|
| What you get | A whole physical server | Instances on hardware dedicated to your account |
| Billing | Per host | Per instance, plus a **$2 per hour per Region fee** while any runs |
| Sockets, cores, host ID visible | Yes | No |
| Host affinity, same server over time | Yes | No |
| BYOL per socket, core or VM | Full | Partial |
| Capacity Reservations | Not supported | Supported |

Dedicated Hosts can be discounted by up to 70% with a **Dedicated Host Reservation**. They cannot go in placement groups, and Amazon RDS does not run on them.

For **BYOL** on Dedicated Hosts, **AWS License Manager** is the tool that tracks license counts and can enforce hard or soft limits across accounts and Regions (see [[aws-109-other-in-scope-services|other in-scope services]]). An Auto Scaling group reaches Dedicated Hosts through a launch template that names a **host resource group**.

## When to use which

- **Spot**: work that can be retried or checkpointed and can use many instance types.
- **ODCR**: a known event, a DR plan or a regulatory need for guaranteed capacity in a specific AZ, without a 1–3 year term.
- **Dedicated Instance**: "single-tenant hardware" is the only requirement.
- **Dedicated Host**: licences counted per socket or core, or a need to see and keep the physical server.

## Worked scenario: a Black Friday web tier

A retailer runs 20 `m6i.large` web servers all year. On Black Friday it needs 60 in `eu-west-1a` and `eu-west-1b`, and it fears an insufficient-capacity error.

- **Baseline of 20**: a Compute Savings Plan (Part 1).
- **Guarantee the peak**: two immediate-use ODCRs of 20 each, one per AZ, created a week before and cancelled the day after. You pay the On-Demand rate for every reserved slot, used or not.
- **Extra burst**: Spot in the same ASG with a mixed instances policy, 10+ instance types and `price-capacity-optimized`.

```bash
aws ec2 create-capacity-reservation \
  --instance-type m6i.large --instance-platform Linux/UNIX \
  --availability-zone eu-west-1a --instance-count 20 \
  --instance-match-criteria open --end-date-type unlimited
# Output (illustrative): CapacityReservationId cr-0abc..., State active
```

The Savings Plan still discounts matching usage inside the reservation, because a Savings Plan can be combined with an ODCR.

## Exam tips & traps

- **Stem keywords**: "fault-tolerant", "can be interrupted", "flexible start time", "lowest cost" point to **Spot**. "Guarantee capacity in a specific AZ", "no long-term commitment" point to an **ODCR**. "Per-socket or per-core licence", "visibility of the host" point to a **Dedicated Host**.
- **"Stop instead of terminate on interruption"** → a **persistent** Spot request with the stop or hibernate behaviour. A **one-time** request can only terminate.
- **Stopping a persistent Spot workload for good** → **cancel the request, then terminate the instance**. Terminating alone triggers a replacement, and cancelling alone leaves the instance running.
- **"Track and limit BYOL licenses on Dedicated Hosts"** → **AWS License Manager**.
- **Two-minute** interruption notice. The default behaviour is **terminate**. Spot saves **up to 90%**.
- **Classic wrong answer**: "a Capacity Reservation lowers cost". It bills at the On-Demand rate. Pair it with a **Savings Plan or regional RI** for a discount.
- **Regional RIs reserve no capacity.** Only zonal RIs and ODCRs do.
- **Never pick** Spot blocks, bidding, or Spot for a single production database.
- **Dedicated Instance vs Host**: the same isolation. The Host adds socket and core visibility and full BYOL. Dedicated Instances add a $2 per hour per Region fee.
