---
id: aws-028-ebs-volume-types
domain: aws
title: "EBS Fundamentals & Volume Types"
order: 28
section: "Elastic Compute Cloud (EC2)"
sources:
  - https://docs.aws.amazon.com/ebs/latest/userguide/ebs-volumes.html
  - https://docs.aws.amazon.com/ebs/latest/userguide/EBSFeatures.html
  - https://docs.aws.amazon.com/ebs/latest/userguide/ebs-volume-types.html
  - https://docs.aws.amazon.com/ebs/latest/userguide/general-purpose.html
  - https://docs.aws.amazon.com/ebs/latest/userguide/provisioned-iops.html
  - https://docs.aws.amazon.com/ebs/latest/userguide/hdd-vols.html
  - https://docs.aws.amazon.com/ebs/latest/userguide/ebs-io-characteristics.html
  - https://docs.aws.amazon.com/ebs/latest/userguide/ebs-volumes-multi.html
  - https://docs.aws.amazon.com/ebs/latest/userguide/raid-config.html
  - https://docs.aws.amazon.com/ebs/latest/userguide/ebs-modify-volume.html
  - https://docs.aws.amazon.com/ebs/latest/userguide/ebs-multi-az-volumes.html
  - https://aws.amazon.com/about-aws/whats-new/2025/09/amazon-ebs-size-provisioned-performance-gp3-volumes/
  - https://aws.amazon.com/about-aws/whats-new/2026/01/amazon-ebs-up-to-four-volume-modifications/
  - https://aws.amazon.com/about-aws/whats-new/2026/11/ebs-multi-az-volumes/
  - https://aws.amazon.com/about-aws/whats-new/2026/11/ebs-adaptive-volumes/
  - https://aws.amazon.com/ebs/pricing/
preQuestions:
  - "A 100 GiB gp2 volume and a 100 GiB gp3 volume both run a busy database for a whole day. Which one can still deliver 3,000 IOPS at the end of the day?"
  - "To save money, you try to make an EC2 instance's root volume an st1 HDD volume. Does AWS let you?"
---
# EBS Fundamentals & Volume Types

## The problem: a disk that outlives the server

An instance needs a disk it can **boot from**, put a file system on, and keep when the instance stops. **Amazon EBS** (Elastic Block Store) provides **block storage**: a raw device of numbered blocks that the OS formats as ext4, XFS or NTFS. Compare the alternatives:

- **file storage** (EFS, FSx): a shared file system mounted by many machines;
- **object storage** (S3): whole objects fetched by key over HTTP;
- **instance store**: local disks on the host that disappear when the instance leaves it, covered in [[aws-029-instance-store-vs-ebs]].

## The mechanism: a network disk in one AZ

An EBS volume is **not** inside your server. It lives on separate storage servers, and the instance reaches it over the network. On Nitro instances, a dedicated Nitro card handles EBS I/O. Consequences:

- **Persistence.** The volume exists independently of any instance. Detach it, stop or terminate the instance, and the data stays, unless `DeleteOnTermination` is true, which is the default for root volumes only. You pay for the volume as long as it exists.
- **AZ scope.** A new volume is **replicated within its Availability Zone** to survive the failure of a single component. You can attach it **only to instances in the same AZ**.
- **Moving data.** To get a volume to another AZ or Region, take a **snapshot** and create a new volume from it ([[aws-030-ebs-snapshots-encryption]]).
- **Attachment.** One instance can attach many volumes. A volume attaches to **one instance at a time**, except with Multi-Attach.

```mermaid
flowchart LR
  subgraph A["AZ-A"]
    I1["Instance"] -->|"network, Nitro card"| V["EBS volume, replicated inside AZ-A"]
    V -.->|"detach, reattach"| I2["Other instance, AZ-A"]
  end
  V -->|"snapshot"| S["Snapshot, Regional"]
  S -->|"create volume"| V2["New volume in AZ-B"]
```

### Two performance dimensions

- **IOPS**: operations per second. This matters for small random I/O, such as database pages.
- **Throughput**: MiB per second. This matters for large sequential I/O, such as log scans and data warehouses.

They are linked: **throughput ≈ IOPS × I/O size**. EBS counts SSD I/O in chunks of up to **256 KiB** and HDD I/O in chunks of up to **1,024 KiB**. Small I/Os exhaust IOPS first, and big ones exhaust throughput first.

## The volume types

| | **gp3** | gp2 | **io2** | io1 | **st1** | **sc1** |
|---|---|---|---|---|---|---|
| Media | SSD | SSD | SSD | SSD | HDD | HDD |
| Size | 1 GiB–64 TiB | 1 GiB–16 TiB | 4 GiB–64 TiB | 4 GiB–16 TiB | 125 GiB–16 TiB | 125 GiB–16 TiB |
| Max IOPS | 80,000 | 16,000 | 256,000 | 64,000 | 500 | 250 |
| Max throughput | 2,000 MiB/s | 250 MiB/s | 4,000 MiB/s | 1,000 MiB/s | 500 MiB/s | 250 MiB/s |
| Durability | 99.8–99.9% | 99.8–99.9% | **99.999%** | 99.8–99.9% | 99.8–99.9% | 99.8–99.9% |
| Boot volume | Yes | Yes | Yes | Yes | **No** | **No** |
| Multi-Attach | No | No | **Yes** | **Yes** | No | No |

### gp3: performance you set, not size you buy

Every gp3 volume includes **3,000 IOPS and 125 MiB/s at any size**. You can buy more, independently of capacity:

- up to **80,000 IOPS**, at most **500 IOPS per GiB**, so the full amount needs at least 160 GiB;
- up to **2,000 MiB/s**, at most 0.25 MiB/s per provisioned IOPS.

gp3 **does not burst**. It sustains what you provision indefinitely. It is **cheaper per GiB than gp2** (about 20% in AWS's pricing examples, $0.08 vs $0.10 per GB-month; Region-dependent). It is the default choice for boot volumes and most workloads.

### gp2: performance tied to size, plus a credit bucket

gp2 gives **3 IOPS per GiB** of size, with a minimum of 100 and a maximum of 16,000 (reached at 5,334 GiB). Volumes **under 1 TiB** can **burst to 3,000 IOPS** by spending I/O credits:

- the bucket holds **5.4 million credits** and starts full;
- that is enough for at least **30 minutes** at 3,000 IOPS;
- you watch it with the CloudWatch **`BurstBalance`** metric.

A 100 GiB gp2 has a baseline of only **300 IOPS**. Under a full day of heavy load it empties its bucket and drops to 300. The 100 GiB gp3 still delivers its 3,000 baseline. That answers the first pre-question. You can change gp2 to gp3 in place with Elastic Volumes.

### io2 and io1: provisioned IOPS for critical databases

io2 offers up to **1,000 IOPS per GiB** and **256,000 IOPS**, with an average latency **under 500 microseconds** for 16 KiB I/O and **99.999% durability**. The full 256,000 IOPS needs a **Nitro** instance. Other instance types reach at most **32,000**. The instance type's own EBS IOPS limit also caps any volume. As of **30 April 2025**, every io2 volume runs on the Block Express architecture, so older material that separates "io2" from "io2 Block Express" describes the same thing today. io1 is the older type: it has less IOPS per GiB, smaller sizes and lower durability.

### st1 and sc1: cheap throughput, no random I/O, no booting

HDD volumes are built for **large sequential** I/O. They earn throughput credits, and each I/O counts as up to 1 MiB.

- **st1** (throughput optimized) suits **frequently read** big data, data warehouses and log processing.
- **sc1** (cold) is the **lowest-cost** EBS storage, for **rarely read** throughput-oriented data.

**Neither can be a boot volume**, and AWS steers small random I/O to SSD. That answers the second pre-question: a root volume cannot be st1 or sc1, even if you try to change it later.

## Multi-Attach and Elastic Volumes

**Multi-Attach** lets one **io1 or io2** volume attach to up to **16 Nitro instances in the same AZ**, each with full read and write access:

- XFS or ext4 will corrupt under concurrent writers. You need a **clustered file system** or an application that coordinates writes.
- A Multi-Attach volume can't be a boot volume.
- If you just need a shared file system for many instances, use **EFS**.

**Elastic Volumes** lets you change a live volume without detaching it:

- increase its **size**;
- change its **type**;
- change its **IOPS and throughput**.

You **cannot shrink** a volume. Instead, create a smaller one and copy the data. After growing a volume, extend the partition and file system inside the OS.

### Striping volumes: RAID 0

One volume has a hard IOPS and throughput ceiling. EBS lets you build **software RAID** inside the OS, and the exam-relevant mode is **RAID 0**: the OS splits I/O across several volumes, so their **IOPS and throughput add up** (two 500 GiB io1 volumes at 4,000 IOPS each give a 1,000 GiB array with 8,000 IOPS). The trade-offs are in the AWS docs: the stripe is limited by its **slowest volume**, and **losing one volume loses the whole array**, which RAID 0 doesn't protect against (EBS already replicates each volume inside its AZ). AWS does **not recommend RAID 5 or 6**, because parity writes eat 20-30% of the usable IOPS, **or RAID 1**, because it needs more bandwidth between the instance and EBS and brings no write speed-up. Today a single gp3 or io2 volume reaches very high numbers, so reach for RAID 0 only when one volume's limit isn't enough.

## Changed since the exam pool was written

- **gp3 limits (26 Sep 2025).** On the exam, gp3 tops out at **16,000 IOPS, 1,000 MiB/s and 16 TiB**, so "more than 16,000 IOPS" points to io1/io2. As of 2026, gp3 reaches **80,000 IOPS, 2,000 MiB/s and 64 TiB**.
- **Elastic Volumes (15 Jan 2026).** Older material imposes a wait between modifications. You can now make **up to four modifications per volume in a rolling 24 hours**, each starting once the previous one completes.
- **Multi-AZ volumes (30 Nov 2026).** On the exam, EBS is strictly AZ-scoped. As of 2026, you can create a gp3 or io2 volume as **multi-AZ**:
  - writes go synchronously to a standby AZ, so the recovery point objective is zero;
  - failover takes **under 10 seconds 99% of the time**;
  - writes are slower because each one waits for the cross-AZ round trip.
  It is opt-in at creation. Ordinary volumes are still single-AZ.

![EBS Multi-AZ volume with an active replica in one AZ synchronously copying every write to a standby replica](https://docs.aws.amazon.com/images/ebs/latest/userguide/images/maz-architecture.png)
*Figure: A Multi-AZ volume: one volume ID, two synchronised replicas. Source: [EBS User Guide: Amazon EBS Multi-AZ volumes](https://docs.aws.amazon.com/ebs/latest/userguide/ebs-multi-az-volumes.html)*

- **Adaptive volumes, gp3a and io2a (late 2026).** They bill for the data you store rather than the size you provision. Unlike gp3, gp3a has **no included baseline IOPS**. They are not on the exam.

## Worked scenario: picking types for one application

| Need | Choice | Why |
|---|---|---|
| Boot volumes for 50 web servers | gp3, 3,000 IOPS baseline | Cheapest SSD, can boot, no burst cliff |
| OLTP database, 12,000 IOPS, steady | gp3 provisioned to 12,000 IOPS | Under gp3's limit in both eras, and cheaper than io2 |
| Core ledger database, 200,000 IOPS, sub-ms latency | io2 on a Nitro instance | Only io2 reaches that IOPS, at 99.999% durability |
| Nightly 8 TB sequential log scans | st1 | Throughput per dollar, sequential reads |
| Archive of old logs read twice a year | sc1 | Lowest EBS cost |

Illustrative migration of a gp2 data volume:

```bash
aws ec2 modify-volume --volume-id vol-0abc --volume-type gp3 --iops 6000 --throughput 250
```

## Exam tips & traps

- **No special performance need, or a boot disk** → **gp3**. A gp2 volume that is fast at first and then degrades, with **BurstBalance** near zero, is an emptied credit bucket. The fix is a live change to gp3.
- **Database stems** that stress sub-millisecond latency, five-nines durability or very high IOPS → **io2**, and check the instance is **Nitro**, or the volume is capped at 32,000 IOPS.
- **Big sequential scans** read often → **st1**. Data read rarely, lowest price → **sc1**. Any answer that boots from st1 or sc1 is invalid.
- **Shared access**: one block device written by a few cluster nodes in one AZ → io1/io2 **Multi-Attach**, and the software must coordinate writes. Many servers sharing files → **EFS**, not Multi-Attach.
- **"One volume can't deliver the IOPS or throughput needed"** → **stripe several EBS volumes (RAID 0)**. It adds speed but no redundancy.
- **Cross-AZ moves** go through a **snapshot**. A volume can't be attached across AZs, and Elastic Volumes can grow a volume but never shrink it.
- Numbers: gp3 starts at **3,000 IOPS and 125 MiB/s**. gp2 gives **3 IOPS per GiB** and bursts to 3,000. io2 reaches **256,000 IOPS** at **99.999%**. One Multi-Attach volume serves up to **16** instances.
