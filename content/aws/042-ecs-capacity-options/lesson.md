---
id: aws-042-ecs-capacity-options
domain: aws
title: "ECS Capacity Options: EC2, Fargate & Managed Instances"
order: 42
section: "Containers & ECS"
sources:
  - https://docs.aws.amazon.com/AmazonECS/latest/developerguide/Welcome.html
  - https://docs.aws.amazon.com/AmazonECS/latest/developerguide/capacity-launch-type-comparison.html
  - https://docs.aws.amazon.com/AmazonECS/latest/developerguide/fargate-tasks-services.html
  - https://docs.aws.amazon.com/AmazonECS/latest/developerguide/fargate-task-storage.html
  - https://docs.aws.amazon.com/AmazonECS/latest/developerguide/using_data_volumes.html
  - https://docs.aws.amazon.com/AmazonECS/latest/developerguide/ebs-volumes.html
  - https://docs.aws.amazon.com/AmazonECS/latest/developerguide/fargate-capacity-providers.html
  - https://docs.aws.amazon.com/AmazonECS/latest/developerguide/cluster-auto-scaling.html
  - https://docs.aws.amazon.com/AmazonECS/latest/developerguide/ManagedInstances.html
  - https://docs.aws.amazon.com/AmazonECS/latest/developerguide/ecs-anywhere.html
  - https://docs.aws.amazon.com/AmazonECS/latest/developerguide/service_definition_parameters.html
  - https://aws.amazon.com/fargate/pricing/
  - https://aws.amazon.com/ecs/pricing/
  - https://aws.amazon.com/about-aws/whats-new/2025/09/amazon-ecs-managed-instances/
  - https://aws.amazon.com/about-aws/whats-new/2025/06/amazon-ecs-capacity-provider-configuration-ecs/
  - https://aws.amazon.com/about-aws/whats-new/2026/06/amazon-ecs-fargate-32vcpu/
preQuestions:
  - "A service uses FARGATE with base 2, weight 1 and FARGATE_SPOT with weight 3. It scales to 10 tasks. How many run on Spot?"
  - "Fargate Spot has no spare capacity at the moment. Does ECS start the tasks on regular Fargate instead?"
---

# ECS Capacity Options: EC2, Fargate & Managed Instances

## The problem: who owns the servers?

[[aws-041-ecs-concepts|ECS]] decides *what* to run. The **capacity** decides *where*. The ECS control plane (scheduler and API) is always AWS's job. The **data plane**, the compute that actually runs your tasks, can be owned by you or by AWS, and that choice drives cost, isolation and features.

ECS offers four kinds of capacity:

- **EC2 instances**: you choose instance types and you run, patch and scale the hosts.
- **Fargate**: serverless. You ask for vCPU and memory per task, and there are no hosts to see.
- **ECS Managed Instances**: EC2 instances in your account that AWS provisions, patches and scales.
- **ECS Anywhere**: your own on-premises servers or VMs, registered as *external instances*.

![ECS layers: provisioning tools, the ECS scheduler, and EC2, Fargate or on-premises capacity](https://docs.aws.amazon.com/images/AmazonECS/latest/developerguide/images/ecs-layers.png)
*Figure: the ECS scheduler (controller) is separate from the capacity it places tasks on. The figure predates ECS Managed Instances, which also sits in the capacity layer. Source: [Amazon ECS Developer Guide: What is Amazon ECS](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/Welcome.html)*

## The mechanism: capacity providers

Older material talks about **launch types** (`EC2`, `FARGATE`, `EXTERNAL`) set on each task or service. AWS now recommends **capacity providers** for launching, and launch types only for declaring compatibility (`requiresCompatibilities` in the task definition).

A **capacity provider** is a named source of capacity attached to a cluster:

- `FARGATE` and `FARGATE_SPOT`, which exist on every cluster;
- an **Auto Scaling group** (ASG) capacity provider, for self-managed EC2;
- a **Managed Instances** capacity provider.

A service then uses a **capacity provider strategy**, a list of providers with two numbers:

- **`base`**: the minimum number of tasks on that provider. Only one provider in a strategy may have a base.
- **`weight`**: how the tasks beyond the base are split. Weights 1 and 3 mean one task on the first provider for every three on the second.

Rules worth knowing:

- A strategy can hold only **one provider type**: Fargate providers *or* ASG providers *or* Managed Instances, never a mix. A cluster can hold all of them.
- Up to **20** providers per strategy.
- `launchType` and `capacityProviderStrategy` are mutually exclusive on a service.

On the exam, moving an existing service between EC2 and Fargate meant creating a new service. As of 2026 (since June 2025), `UpdateService` can switch a service's capacity provider, for example from an ASG provider to Fargate, without recreating it.

## Fargate in detail

**Sizing.** Task-level CPU and memory are required and come in fixed combinations, from 0.25 vCPU with 512 MiB up. On the exam, the largest task is **16 vCPU / 120 GB**. As of 2026 (June 2026), Fargate also offers **32 vCPU** with 60, 120 or 244 GB on Linux.

**Billing.** You pay for the vCPU, memory and OS/architecture you *request*, per second with a **1-minute minimum** (5 minutes for Windows). The clock starts when the image pull starts. Each task gets **20 GiB** of ephemeral storage free, expandable to **200 GiB** for a fee.

**Storage beyond the 20 GiB.** A Fargate task can also have an **EBS volume** attached, configured when the service or task is deployed. But for a task managed by a **service**, that volume is **not preserved**: it is always deleted when the task terminates, and only a standalone task can keep its volume. State that must survive task replacement belongs on a shared file system such as [[aws-060-efs|EFS]], which Fargate also supports.

**Isolation.** Each Fargate task has its own isolation boundary and does not share its kernel, CPU, memory or ENI with another task. It always uses the `awsvpc` network mode.

**What Fargate cannot do:** privileged containers, GPUs, placement strategies and constraints, DAEMON services, SSH to a host, or a custom AMI.

### Fargate Spot

Fargate Spot runs interruption-tolerant tasks on spare capacity at **up to 70%** off the Fargate price. When AWS needs the capacity back:

```mermaid
sequenceDiagram
    participant AWS as Fargate capacity
    participant T as Spot task
    participant EB as EventBridge
    AWS->>T: SIGTERM, two-minute warning
    AWS->>EB: Task state change, stopCode SpotInterruption
    Note over T: App drains and saves work within stopTimeout
    AWS->>T: SIGKILL if still running
```

- Set the container's `stopTimeout` to at most **120 seconds** (the default is **30**) so the app has time to finish.
- If Spot capacity is unavailable, **Fargate does not fall back to On-Demand.** The service keeps retrying. A `base` on `FARGATE` is what guarantees a minimum that survives.

## EC2 capacity: two layers of scaling

With EC2 you scale twice:

1. **Service Auto Scaling** changes the *number of tasks*.
2. **Cluster auto scaling** changes the *number of instances* so those tasks fit.

Cluster auto scaling is called **managed scaling** on an ASG capacity provider. ECS computes a metric and attaches a target tracking policy to the ASG for you:

```
CapacityProviderReservation = instances needed / instances running x 100
```

You set **`targetCapacity`**. At the default of 100%, instances run full, and new tasks wait in PENDING while instances launch. A lower value keeps spare headroom so tasks start faster, at extra cost. When ECS scales out from 0 instances, it launches **2**. Do not attach your own scaling policies to that ASG. **Managed termination protection** stops scale-in from terminating instances that still run tasks.

EC2 capacity is the way to get privileged containers, GPUs, custom AMIs and DAEMON services: Fargate supports none of them. Self-managed EC2 is the only option with a custom AMI. **Managed Instances** (below) also offers GPU instance types and optional privileged Linux capabilities. ECS itself costs nothing extra here: you pay for EC2, EBS and data transfer, and can apply Reserved Instances, Savings Plans and Spot ([[aws-034-ec2-purchase-options-part-1|purchase options]]).

## ECS Managed Instances (new since September 2025)

Managed Instances did not exist when the SAA-C03 question pool was written, so expect it rarely on the exam. As of 2026, it is the first capacity option the ECS docs list.

- AWS picks the most cost-optimised general-purpose instance types, or you specify attributes such as instance types, CPU manufacturer or accelerators (GPUs).
- By default it places **multiple tasks on one instance**, unlike Fargate's one task per isolated environment.
- AWS patches by **draining each instance after 14 days**, so tasks that run longer than 14 days are not a fit.
- It uses an AWS-owned AMI: **no custom AMIs and no SSH** (use ECS Exec).
- You pay for the **whole EC2 instance plus a management fee** per instance.

AWS's summary: Managed Instances *combine the simplicity of Fargate with the flexibility of EC2 compute*.

## ECS Anywhere

External instances run the SSM Agent and the ECS agent. The SSM Agent rotates their IAM credentials every 30 minutes. The limits are what get tested: **no service load balancing, no service discovery, no `awsvpc` mode, no capacity providers** (use the `EXTERNAL` launch type) and no EFS volumes. AWS says it suits apps that *generate outbound traffic or process data*, not inbound web traffic. It has a per-instance hourly fee.

## When to use which

| Need | Pick |
|---|---|
| Least operations, spiky or unpredictable load, strict task isolation | **Fargate** |
| Fault-tolerant tasks, cheaper | **Fargate Spot** with a FARGATE base |
| Steady high utilisation, cost at scale, GPUs, custom AMI, privileged, DAEMON | **EC2** |
| Fargate-like operations but specific instance types or dense packing | **Managed Instances** |
| On-premises hardware, outbound-only workloads | **ECS Anywhere** |

## Worked scenario: splitting a service between On-Demand and Spot

A queue worker service needs at least 2 tasks that never get interrupted, and should be cheap beyond that:

```json
"capacityProviderStrategy": [
  { "capacityProvider": "FARGATE",      "base": 2, "weight": 1 },
  { "capacityProvider": "FARGATE_SPOT", "base": 0, "weight": 3 }
]
```

At 10 tasks:

1. The base puts the first **2** on FARGATE.
2. The remaining 8 split 1:3, so **2 more on FARGATE** and **6 on FARGATE_SPOT**.
3. In total, 4 On-Demand and 6 Spot.

If Spot capacity disappears, the 6 Spot tasks get SIGTERM and two minutes. The 4 On-Demand tasks keep the queue moving, and the service retries Spot until capacity returns.

## Exam tips & traps

- **"Run containers without managing servers"** or **"least operational overhead"** → **Fargate**.
- **"Containers need GPUs, privileged mode, a custom AMI or a daemon on every host"** → **EC2** capacity (an ASG capacity provider). Fargate supports none of these. As of 2026, Managed Instances also covers GPUs and privileged capabilities, but not a custom AMI.
- **Classic wrong answer:** "Fargate is always cheaper". At steady high utilisation, well-packed EC2 with commitments usually wins. Fargate wins on spiky load and zero host operations.
- **"Cut cost for interruption-tolerant tasks"** → **Fargate Spot** (up to 70% off), plus a **FARGATE base** for the part that must stay up. Spot never falls back to On-Demand by itself.
- **"Spot task must finish its work"** → handle **SIGTERM**, set `stopTimeout` up to **120 s**. The warning is **2 minutes**.
- **"ECS on EC2: tasks stuck in PENDING when the service scales out"** → **cluster auto scaling** (ASG capacity provider with managed scaling).
- **"ECS tasks on on-premises servers behind a load balancer"** → not ECS Anywhere, which has no ELB support.
- **"Fargate tasks in a service need data that survives replacement"** → **EFS**. An EBS volume attached to a service's task is deleted when the task terminates.
- Numbers: Fargate ephemeral storage **20 GiB default, 200 GiB max**. Billing **per second, 1-minute minimum**.
