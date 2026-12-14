---
id: aws-065-launch-templates-asg
domain: aws
title: "Launch Templates & Auto Scaling Groups"
order: 65
section: "HA & Scaling"
sources:
  - https://docs.aws.amazon.com/autoscaling/ec2/userguide/launch-templates.html
  - https://docs.aws.amazon.com/autoscaling/ec2/userguide/launch-configurations.html
  - https://docs.aws.amazon.com/autoscaling/ec2/userguide/asg-capacity-limits.html
  - https://docs.aws.amazon.com/autoscaling/ec2/userguide/auto-scaling-benefits.html
  - https://docs.aws.amazon.com/autoscaling/ec2/userguide/ec2-auto-scaling-termination-policies.html
  - https://docs.aws.amazon.com/autoscaling/ec2/userguide/autoscaling-load-balancer.html
  - https://docs.aws.amazon.com/autoscaling/ec2/userguide/mixed-instances-groups-set-up-overview.html
  - https://docs.aws.amazon.com/autoscaling/ec2/userguide/understand-instance-refresh-default-values.html
  - https://docs.aws.amazon.com/autoscaling/ec2/userguide/ec2-auto-scaling-warm-pools.html
  - https://docs.aws.amazon.com/autoscaling/ec2/userguide/ec2-auto-scaling-quotas.html
  - https://aws.amazon.com/ec2/autoscaling/pricing/
preQuestions:
  - "An Auto Scaling group has min 4, desired 4 and max 4, spread over two AZs. One AZ goes down for an hour and then recovers. While the group evens itself out again, can it briefly run 5 instances, even though max is 4?"
  - "You want one Auto Scaling group that keeps a base of On-Demand instances and fills the rest with Spot across several instance types. Your team still launches everything from a launch configuration. Will that work?"
---
# Launch Templates & Auto Scaling Groups

## The problem: a single server is a pet

One EC2 instance lives in **one Availability Zone** (AZ, an isolated data centre group inside a Region). If the host dies or the AZ goes dark, the instance is gone until someone launches a new one by hand. To launch it, that person must remember the exact AMI, instance type, security groups, subnet, IAM role and bootstrap script.

Two things solve this together:

- a **launch template (LT)**, which writes down *how* to build an instance, so a machine can do it;
- an **Auto Scaling group (ASG)**, which decides *how many* instances should exist and *where*, and keeps that true without a human.

## Launch templates: a versioned recipe

A **launch template** stores launch parameters: AMI ID, instance type, key pair, security groups, network settings, storage, **user data** (the bootstrap script run at first boot) and the IAM instance profile. Every parameter is optional.

What makes it useful is **versioning**:

- each change creates a new **numbered version** (1, 2, 3…);
- one version is marked **Default**, and `$Latest` always means the newest;
- an ASG can pin a specific version, or follow `Default` or `$Latest`.

The predecessor, the **launch configuration (LC)**, is **immutable and unversioned**. To change anything you create a whole new LC and point the ASG at it. LCs also lack newer EC2 features, such as an SSM parameter in place of a hard-coded AMI ID, io2 volumes, Capacity Reservations and Dedicated Hosts.

**On the exam**, LCs still appear as a valid but older choice. **As of 2026**, AWS has been retiring them:

- since **1 Jan 2023**, new instance types aren't supported in LCs;
- accounts created on or after **1 Jun 2023** can't create LCs in the console;
- accounts created on or after **1 Oct 2024** can't create them by **any** method.

Two template gotchas: if the LT has **no AMI**, you can't add one when you create the ASG. If it has an AMI but **no instance type**, the ASG can supply instance types.

## Auto Scaling groups: the control loop

An ASG holds three numbers, always with `min ≤ desired ≤ max`:

- **desired capacity**: how many instances the group tries to run right now;
- **minimum** and **maximum**: hard bounds. Scaling policies, scheduled actions and manual changes can't push desired outside them.

The ASG runs a reconciliation loop, much like a Kubernetes controller: compare *actual* with *desired*, then launch or terminate to close the gap.

```mermaid
flowchart TB
  LT["Launch template v4"] --> ASG["ASG: min 2, desired 4, max 8"]
  POL["Scaling policies or manual change"] -->|"set desired"| ASG
  ASG -->|"launch in AZ with fewest"| A["AZ-a: 2 instances"]
  ASG --> B["AZ-b: 2 instances"]
  ASG -->|"register and deregister"| TG["ALB target group"]
  TG -.->|"health result, if enabled"| ASG
```

### Where new instances go

You give the ASG a VPC and a list of subnets, and each subnet lives in one AZ. When it launches:

1. it picks the **AZ with the fewest instances**;
2. inside that AZ, it picks the subnet with the **most free IP addresses**;
3. if the launch fails (for example, no capacity for that type), it **tries another AZ**.

### Self-healing

If an instance is terminated, fails a health check or is reclaimed as Spot, actual drops below desired and the loop **launches a replacement** from the current template version. This is why an ASG with **min = max = desired = 1** across subnets in two AZs is a cheap way to make a single server recover on its own, even into the other AZ. Health checks themselves are the subject of [[aws-066-asg-policies-hooks-health|the next lesson]].

### Rebalancing: launch first, then terminate

AZs can become uneven: an AZ recovers after an outage, you change the subnet list, or you terminate, detach or put instances in standby by hand. The ASG then **rebalances**. It **launches new instances before terminating old ones**, so capacity never dips.

That creates a conflict at max capacity: launching first would exceed max. AWS allows the group to go over max **by 10 percent or one instance, whichever is greater**, only while it rebalances, typically for a few minutes. That answers the first pre-question: with max 4, the group can briefly run 5. An **instance maintenance policy** (minimum and maximum healthy percentages) lets you control this range instead.

### Load balancer integration

Attach an ALB, NLB or GWLB **target group** (or a Classic Load Balancer) to the ASG, and every instance it launches is **registered automatically**, and every instance it terminates is **deregistered**. Clients see one stable endpoint while the fleet churns underneath ([[aws-062-elb-architecture|ELB architecture]]).

![Load balancers in front of web and app tier Auto Scaling groups across three AZs](https://docs.aws.amazon.com/images/autoscaling/ec2/userguide/images/sample-3-tier-architecture-with-azs-diagram.png)
*Figure: Typical three-tier layout: a load balancer in front of an Auto Scaling group in each tier, spread across AZs. Source: [Amazon EC2 Auto Scaling User Guide: Benefits of Auto Scaling](https://docs.aws.amazon.com/autoscaling/ec2/userguide/auto-scaling-benefits.html)*

### Which instance dies on scale-in

The **default termination policy**:

1. picks the AZ with the **most instances** (that has an unprotected instance), which keeps AZs balanced;
2. inside it (in a mixed instances group, after first terminating whatever improves alignment with the allocation strategy), prefers instances on an **outdated configuration**: launched from an LC first, then from a different LT, then from the **oldest version** of the current LT;
3. then prefers the instance closest to its next billing hour, and finally picks at random.

So normal scale-in quietly phases out old configurations.

![Default termination policy flowchart: most-instances AZ, outdated launch template, billing hour, random](https://docs.aws.amazon.com/images/autoscaling/ec2/userguide/images/termination-policy-default-flowchart-diagram.png)
*Figure: Default termination policy decision flow for a simple, non-mixed group. Source: [Amazon EC2 Auto Scaling User Guide: Control which Auto Scaling instances terminate during scale in](https://docs.aws.amazon.com/autoscaling/ec2/userguide/ec2-auto-scaling-termination-policies.html)*

## Fleet features that need a template

- **Mixed instances groups** combine **On-Demand and Spot** and **several instance types** in one ASG, for example a fixed On-Demand base with a percentage of Spot above it. Setting one up starts from a **launch template**, so a team on LCs must migrate first. That answers the second pre-question. Spot pool selection (`price-capacity-optimized`, Capacity Rebalancing) is covered in [[aws-035-ec2-purchase-options-part-2|EC2 purchase options]].
- **Instance refresh** is a rolling replacement after you change the AMI, user data or LT version. With no instance maintenance policy, the **minimum healthy percentage defaults to 90%**. Optional checkpoints and **auto rollback** (which can watch CloudWatch alarms) are **off by default**. **Skip matching**, which leaves instances that already match alone, is off in the CLI and SDK but on in the console.
- **Warm pools** keep pre-initialised instances beside the group for apps with very long boot times. Pool instances can be **Stopped** (you pay only for EBS volumes and Elastic IPs), **Hibernated** (RAM saved to the EBS root volume) or **Running**, which AWS strongly discourages because you pay for compute you don't use. The default pool size is **max − desired**.

## Consequences and trade-offs

- **Disposable means stateless.** The ASG terminates instances freely. Anything stored only on the instance, such as uploaded files, sessions or a local database, disappears. Move state to RDS, EFS or a cache first.
- **Boot time is your scaling latency.** Long user-data scripts slow every scale-out and every replacement. Bake software into an AMI ([[aws-033-amis|AMIs]]), or keep a warm pool for apps that must still initialise slowly.
- **The ASG itself is free.** You pay only for the EC2 instances, volumes and CloudWatch usage it creates.
- **Quotas:** 500 ASGs and 200 LCs per Region by default. Per group you get 50 scaling policies, 125 scheduled actions and 50 lifecycle hooks, which can't be changed.

## When to use it, and when not

Use an ASG for any stateless EC2 tier that must survive an AZ failure, scale with load, or simply restart itself. Skip it for a stateful server you can't make disposable, or when ECS on Fargate, Lambda or a managed service can run the workload with no instances to manage at all.

## Worked scenario: rolling out a patched AMI

A web tier runs from `web-lt` version 3 in an ASG with desired 6 behind an ALB. Security ships a patched AMI.

```bash
# 1. New template version based on v3, changing only the AMI
aws ec2 create-launch-template-version \
  --launch-template-name web-lt --source-version 3 \
  --launch-template-data '{"ImageId":"ami-0patched1234567890"}'

# 2. Roll the group onto it, keeping at least 90% healthy
aws autoscaling start-instance-refresh \
  --auto-scaling-group-name web-asg \
  --desired-configuration '{"LaunchTemplate":{"LaunchTemplateName":"web-lt","Version":"$Latest"}}' \
  --preferences '{"MinHealthyPercentage":90,"InstanceWarmup":120}'
```

Illustrative flow: 90% of 6 is 5.4, so the ASG replaces one instance at a time. Each new instance registers with the target group, and the ASG waits for the warmup before replacing the next. If the new AMI is broken, `cancel-instance-refresh` stops the rollout, and the old version 3 is still there to roll back to.

## Exam tips & traps

- **"Keep N instances running across AZs and replace failures automatically"** → an ASG with subnets in **several AZs**. **"A single instance must recover, even in another AZ"** → min = max = desired = **1**.
- **"On-Demand base plus Spot, several instance types, one group"** → **mixed instances policy**, which needs a **launch template**.
- **"Roll out a new AMI gradually"** → new **LT version** + **instance refresh**. The classic wrong answer is "edit the launch configuration": LCs are **immutable**.
- **"Instances must be added to and removed from the load balancer automatically"** → attach the **target group** to the ASG.
- Trap: an ASG lives in **one Region**. It spans AZs, never Regions.
- Trap: an ASG doesn't make a stateful app highly available. **Externalise state first.**
- Trap: a warm pool in the **Running** state isn't the cheap option. **Stopped** is.
- Numbers: rebalancing can exceed max by **10% or 1 instance**. Instance refresh minimum healthy defaults to **90%**. Warm pool default size is **max − desired**.
