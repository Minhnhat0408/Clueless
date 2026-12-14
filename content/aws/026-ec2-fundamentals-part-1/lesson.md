---
id: aws-026-ec2-fundamentals-part-1
domain: aws
title: "EC2 Fundamentals — Part 1: Virtualization, Architecture & Instance Types"
order: 26
section: "Elastic Compute Cloud (EC2)"
sources:
  - https://docs.aws.amazon.com/ec2/latest/instancetypes/ec2-nitro-instances.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/instance-types.html
  - https://docs.aws.amazon.com/ec2/latest/instancetypes/instance-types.html
  - https://docs.aws.amazon.com/ec2/latest/instancetypes/instance-type-names.html
  - https://docs.aws.amazon.com/ec2/latest/instancetypes/gp.html
  - https://docs.aws.amazon.com/ec2/latest/instancetypes/co.html
  - https://docs.aws.amazon.com/ec2/latest/instancetypes/mo.html
  - https://docs.aws.amazon.com/ec2/latest/instancetypes/so.html
  - https://aws.amazon.com/ec2/instance-types/
  - https://aws.amazon.com/ec2/instance-types/i4i/
  - https://aws.amazon.com/ec2/instance-types/d3/
  - https://docs.aws.amazon.com/ec2/latest/instancetypes/ac.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ec2-instance-lifecycle.html
  - https://docs.aws.amazon.com/ebs/latest/userguide/ebs-volumes.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/burstable-performance-instances.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/burstable-credits-baseline-concepts.html
preQuestions:
  - "Your only EC2 instance runs in AZ-A, and AZ-A has a power failure. Does AWS move the instance to AZ-B for you?"
  - "A self-managed in-memory cache needs lots of RAM plus fast local scratch disk. Which fits better, c7g.2xlarge or r7gd.2xlarge, and which letters in the names tell you?"
---
# EC2 Fundamentals — Part 1: Virtualization, Architecture & Instance Types

## The problem: many customers, one physical server

**EC2** (Elastic Compute Cloud) rents you **instances**: virtual machines that run on AWS's physical servers, called **hosts**. One host can run instances for many customers at once. That raises three questions:

- How does one machine run many operating systems safely?
- Where does your instance physically live, and what happens when that place fails?
- How do you pick the right shape of machine from hundreds of instance types?

This part answers all three. [[aws-027-ec2-fundamentals-part-2|Part 2]] covers what happens to an instance over its life: stop, reboot, terminate and status checks.

## Mechanism 1: virtualization, from slow to Nitro

A normal operating system (OS) expects to own the hardware. Its kernel runs in a privileged CPU mode and talks to the disk and network card directly. To run several OSes on one machine, something must sit between them and the hardware and keep them apart. That is the **hypervisor**.

How hypervisors got faster, in broad strokes:

1. **Emulation.** The hypervisor traps each privileged instruction a guest issues and fakes the result in software. It works with unmodified OSes, but it is slow.
2. **Paravirtualization.** The guest OS is modified to call the hypervisor directly instead of touching hardware. It is faster, but needs a modified OS.
3. **Hardware-assisted virtualization.** The CPU gains virtualization instructions, so unmodified OSes run fast. Disk and network I/O still pass through the hypervisor, which becomes the bottleneck.
4. **Device-level virtualization (SR-IOV).** A network or storage card presents itself as many virtual cards, and each guest talks to its own one directly.
5. **AWS Nitro.** AWS moves networking, EBS storage access, local NVMe storage, monitoring and security onto dedicated **Nitro cards**. A **Nitro security chip** sits on the motherboard. What is left is a **lightweight Nitro hypervisor** that only allocates CPU and memory. AWS says it delivers performance "indistinguishable from bare metal for most workloads".

EC2 supports two hypervisors: the older **Xen** and **Nitro**. Almost every current-generation instance type is Nitro-based. Nitro matters on the exam because many features need it:

- the highest EBS performance: **io2 volumes reach 256,000 IOPS only on Nitro**, other instances top out at 32,000 (and only on an instance type whose own EBS IOPS limit is high enough);
- **EBS Multi-Attach**;
- the attached-EBS status check.

**Bare metal** sizes (`.metal`) give you the whole host with no hypervisor. Use them when software needs low-level hardware features, or when a licence requires a non-virtualized environment.

## Mechanism 2: an instance is AZ-resilient, nothing more

An instance runs on **one host in one Availability Zone (AZ)**. Everything it touches is pinned to that AZ:

- its **subnet** lives in exactly one AZ;
- its network interface lives in that subnet;
- its **EBS volumes** must be in the **same AZ** to attach.

```mermaid
flowchart TB
  subgraph R["Region"]
    subgraph A["AZ-A"]
      H["Host"] --> I["Instance"]
      I --> N["Network interface in subnet A"]
      I --> V["EBS volume in AZ-A"]
    end
    subgraph B["AZ-B"]
      X["Nothing of this instance"]
    end
  end
```

The host resources split two ways:

- **Dedicated to your instance:** CPU, memory and any instance store.
- **Shared with other instances on the host:** the network and the disk subsystem. An instance can use more of a shared resource when it is idle, but under contention each instance gets an equal share. Larger types get a bigger guaranteed share.

What happens when things fail:

- **Reboot**: the instance **stays on the same host**.
- **Stop, then start**: the instance usually lands on a **new host**, but always **in the same AZ**. This is why stop/start fixes host hardware problems (Part 2).
- **AZ failure**: the instance is down. **EC2 does not move it to another AZ.** That answers the first pre-question.

So a single instance is never "highly available". For HA you run **several instances across AZs** behind a load balancer, with an Auto Scaling group replacing failures. On the exam, "use one larger instance" is always wrong for an HA requirement.

## Mechanism 3: reading an instance type name

![Instance type name c7gn.2xlarge split into series, generation, options, family and size](https://docs.aws.amazon.com/images/ec2/latest/instancetypes/images/instance-type-naming-convention.png)
*Figure: Anatomy of an instance type name. Source: [EC2 instance types guide: Instance type names](https://docs.aws.amazon.com/ec2/latest/instancetypes/instance-type-names.html)*

AWS names each type as **series + generation + options + size**. Take `c7gn.xlarge`:

| Part | Value | Meaning |
|---|---|---|
| Series | `c` | Compute optimized |
| Generation | `7` | 7th generation, where higher is newer |
| Options | `gn` | `g` = Graviton (AWS Arm) processor, `n` = network and EBS optimized |
| Size | `xlarge` | larger sizes give more vCPU and memory, and `metal` is the whole host |

Option letters worth knowing:

- `g` Graviton, `a` AMD, `i` Intel;
- `d` **local instance store** volumes;
- `n` network and EBS optimized;
- `e` extra storage or memory, depending on the series;
- `z` high CPU frequency;
- `b` block storage optimization;
- `flex` Flex instances.

So `r7gd.2xlarge` is a **memory-optimized** (`r`), 7th-generation, **Graviton** (`g`) instance **with local NVMe instance store** (`d`), in size `2xlarge`. For an in-memory cache that also wants fast scratch disk, it beats `c7g.2xlarge`, which is compute optimized and has no local disk.

### Families by workload

| Category | Series | AWS's example workloads |
|---|---|---|
| **General purpose** | M, T, Mac | Balanced resources: web servers, code repositories |
| **Compute optimized** | C | Batch processing, media transcoding, high-performance web servers, HPC, gaming servers, ML inference |
| **Memory optimized** | R, X, U, z | Large data sets processed in memory: in-memory databases and caches |
| **Storage optimized** | I, D, H, Im, Is | High sequential and random I/O to large local data sets. AWS's product pages name **NoSQL databases** (I4i page), **data warehousing** (D3 page), **data streaming** and distributed file systems |
| **Accelerated computing** | P, G, Inf, Trn, F, VT, DL | GPU, FPGA or ML accelerators: training, inference, graphics |
| **HPC** | Hpc | Large simulations at scale |

### Burstable T instances and CPU credits

Most web servers and dev boxes sit at low CPU and spike now and then. **T instances** (T2, T3, T3a, T4g, T8i, T9g) charge for a **baseline** CPU level and let you **burst** above it with **CPU credits**. AWS says they can cost up to 15% less than comparable M instances.

![Credit bucket filling at a constant earn rate and draining as CPU credits are used](https://docs.aws.amazon.com/images/AWSEC2/latest/UserGuide/images/t2-t3-bucket.png)
*Figure: The CPU credit balance as a bucket. Source: [EC2 User Guide: Key concepts and definitions for burstable performance instances](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/burstable-credits-baseline-concepts.html)*

- **1 CPU credit = one vCPU at 100% for one minute.**
- The instance **earns** credits continuously while running, and spends them as it uses CPU. Below baseline, the surplus **accrues**. A `t3.nano` (2 vCPUs, 5% baseline) earns **6 credits per hour**.
- Unspent credits accrue up to about **24 hours' worth of earnings**: **144** for a `t3.nano`.
- **Standard mode**: when credits run out, CPU is pulled back down to the baseline.
- **Unlimited mode**: the instance keeps bursting on surplus credits. If its **24-hour average** CPU exceeds the baseline, you pay a flat extra charge per vCPU-hour.
- Defaults: **T3, T3a, T4g, T8i and T9g launch in unlimited mode**. **T2 launches in standard mode.** Accrued credits survive a stop for **7 days** on T3 and later, and are **lost at once** on T2.

## Worked scenario: the web server that slows down every afternoon

A small API runs on a `t2.micro` in standard mode. Every morning it is fast. By mid-afternoon, under steady traffic, response times triple, and CloudWatch shows the CPU flat at a low level.

What is happening:

- The instance spent its accrued credits during the morning bursts.
- In standard mode, CPU is now held at the baseline. The flat line on the graph is the baseline itself.

Options:

- **Switch to unlimited mode** if busy periods are short and the 24-hour average stays near the baseline. You pay only if the average goes above it.
- **Move to a fixed-performance type** (M or C) if load is high most of the day. Paying unlimited surcharges around the clock costs more than an instance sized for the load.

A quick way to check the arithmetic: one vCPU at 100% spends 60 credits an hour, and a `t3.nano` keeps earning 6, so the net drain is 54 an hour. A full 144-credit balance lasts about **2.7 hours** of single-vCPU flat-out work.

## Exam tips & traps

- **"Highly available EC2"** → multiple instances **in multiple AZs** with ELB and Auto Scaling. One instance, however large, is AZ-bound.
- **"Reboot to move to healthy hardware"** is wrong. A reboot keeps the same host. **Stop/start** usually moves it, within the **same AZ**.
- **EBS volume and instance must share an AZ.** To move data across AZs, snapshot the volume first ([[aws-030-ebs-snapshots-encryption]]).
- **"Performance degrades after a while on a T instance under sustained load"** → **CPU credits exhausted** in standard mode. Fix: **unlimited mode**, or move to **M/C** if load is constant.
- Keyword → family: **in-memory database or cache** → **R/X**. **Batch, transcoding, HPC, gaming** → **C**. **Very high local I/O** → **I**. **GPU training** → **P**. **Balanced web app** → **M/T**.
- **"Needs a non-virtualized environment for licensing"** → a **bare metal** (`.metal`) size.
- The **`d` suffix** means local instance store, covered in [[aws-029-instance-store-vs-ebs]].
- Numbers: **1 credit = 1 vCPU-minute at 100%**. `t3.nano` earns **6/hour** with a **144 cap**. Credits are kept **7 days** after a stop on T3 and later. **256,000 vs 32,000** io2 IOPS on Nitro vs non-Nitro.
