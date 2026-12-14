---
id: aws-029-instance-store-vs-ebs
domain: aws
title: "Instance Store vs EBS"
order: 29
section: "Elastic Compute Cloud (EC2)"
sources:
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/InstanceStorage.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/instance-store-lifetime.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/add-instance-store-volumes.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ssd-instance-store.html
  - https://docs.aws.amazon.com/ec2/latest/instancetypes/so.html
  - https://docs.aws.amazon.com/ebs/latest/userguide/EBSFeatures.html
  - https://docs.aws.amazon.com/ebs/latest/userguide/ebs-volume-types.html
  - https://docs.aws.amazon.com/ebs/latest/userguide/ebs-multi-az-volumes.html
  - https://aws.amazon.com/about-aws/whats-new/2026/11/ebs-multi-az-volumes/
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/RootDeviceStorage.html
  - https://docs.aws.amazon.com/ebs/latest/userguide/snapshot-lifecycle.html
preQuestions:
  - "An EBS-backed instance writes files to /mnt/scratch, which is an instance store volume. You stop and start the instance for maintenance. Are the files still there? What if you had only rebooted?"
  - "A distributed database needs several million random-read IOPS per node, and it keeps three copies of every record on different nodes. EBS or instance store?"
---
# Instance Store vs EBS

## The problem: the fastest disk is the one you can lose

EC2 gives you two kinds of block storage, and they make opposite trade-offs:

- **EBS volumes** sit on separate storage servers in the AZ and reach the instance over the network. They outlive the instance. See [[aws-028-ebs-volume-types]].
- **Instance store** volumes are disks **physically attached to the host** your instance runs on. They have no network hop and no extra price, and they are tied to that host.

Choosing between them means asking one question: **what happens to my data when the instance leaves this host?**

## The mechanism: storage that belongs to the host

The instance store comes with the instance type:

- **It is included in the instance price.** There is no per-GB charge.
- **Its size and count are fixed by the instance type and size.** Many types have none. Types with the **`d`** option (`m7gd`, `c6id`) and the storage-optimized **I** and **D** families have it.
- **You get it at launch or never.** NVMe instance store volumes are attached automatically at launch. You **can't add** instance store volumes to a running instance, and you **can't detach** one and attach it elsewhere.
- **You must format and mount** the volumes before use. They arrive raw.
- **NVMe instance store is always encrypted** with XTS-AES-256 in hardware, with a key unique to each device. **You can't disable it or bring your own key.**
- **It can be a root volume only in a legacy case**: an instance-store root works only for **Linux**, only on old types (C1, C3, D2, I2, M1, M2, M3, R3, X1) launched from S3-backed AMIs, and such an instance **can't be stopped**. **Windows roots must be EBS**. In practice, use EBS for the root volume and instance store for data.

```mermaid
flowchart LR
  subgraph H1["Host 1"]
    I["Instance"] --> IS["Instance store, local NVMe"]
  end
  I -->|"network"| E["EBS volume, storage servers in the AZ"]
  I -.->|"stop then start"| H2["Host 2, empty instance store"]
  E -.->|"reattached, data intact"| H2
```

When the instance moves to a different host, it gets that host's disks, which are empty. When it stops, hibernates or terminates, AWS **cryptographically erases every block** of the old instance store.

![Two EC2 hosts, each with its own instance store volumes assigned to the instances running on that host](https://docs.aws.amazon.com/images/AWSEC2/latest/UserGuide/images/instance_storage.png)
*Figure: Instance store volumes belong to the physical host. Source: [EC2 User Guide: Amazon EC2 instance store](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/InstanceStorage.html)*

### When instance store data survives

| Event | Instance store data |
|---|---|
| Reboot, from the console or the OS | **Persists** |
| AWS scheduled instance reboot or system reboot | Persists |
| Power failure | Persists on reboot |
| **Stop** or **hibernate** | **Lost** |
| **Terminate** | **Lost** |
| Shutdown started inside the OS | **Lost** |
| **Instance type change** | **Lost**: the new type gets fresh volumes, if it has any |
| Instance retirement, scheduled stop | Lost |
| **Automatic recovery**, either kind | **Lost** |
| The underlying disk fails | Lost on that disk |
| Creating an EBS-backed AMI | **Not included** in the AMI |

That answers the first pre-question: after a stop/start, the files in `/mnt/scratch` are **gone**, even though the **EBS root volume** survived. After a reboot, they would still be there.

## The trade-off: performance versus durability

Why would anyone accept a disk that a stop erases? **Speed.** The disks sit on the host's own bus:

- A single **i4i.32xlarge** lists about **3.2 million random-read IOPS** across its 8 local NVMe drives, measured with 4 KiB blocks at full queue depth.
- The most an **io2** EBS volume offers is **256,000 IOPS**.

That gap is the main reason storage-optimized instances exist.

| | Instance store | EBS |
|---|---|---|
| Where | Disks on the host | Network storage in the AZ |
| Survives stop or terminate | **No** | **Yes**, unless `DeleteOnTermination` is true |
| Performance | Highest IOPS and lowest latency | Up to 256,000 IOPS per io2 volume |
| Price | Included with the instance | Per GB-month, plus provisioned performance |
| Size | Fixed by the instance type | You choose it and can grow it |
| Attach or detach | At launch only, can't move | Any time, within the AZ |
| Backups | No snapshots: copy the data out yourself | Snapshots ([[aws-030-ebs-snapshots-encryption]]) |
| Encryption | Always on, AWS hardware keys | KMS keys you choose |

AWS's recommended uses for instance store:

- **buffers, caches and scratch data**: anything you can regenerate;
- **data replicated across a fleet**, such as a load-balanced pool of web servers holding the same content.

The same logic covers distributed databases and streaming systems that **keep their own replicas on other nodes**. Losing one node's disks is a routine event the software already handles. So the second pre-question's database belongs on **instance store** on a storage-optimized type. Its three-way replication provides the durability, and the local NVMe provides the millions of IOPS that one EBS volume can't.

Use **EBS** when:

- the data must survive a stop, a host failure or termination;
- you need to resize the volume, move it, or snapshot it;
- the instance type has no instance store.

**Exam era vs 2026.** On the exam, an EBS volume lives in a single AZ, so it does not survive an AZ outage. As of November 2026, gp3 and io2 volumes can be created as opt-in **multi-AZ** volumes, which replicate synchronously to a standby AZ. That strengthens the EBS side of the trade-off. Instance store is still tied to one host.

## Worked scenario: designing a node for a search cluster

A team runs a search cluster with 6 nodes and 2 replicas of every shard on other nodes. Indexes are rebuilt from S3 if needed. They choose a storage-optimized I-family instance such as `i4i`:

- **Root volume: gp3 EBS.** The OS and config survive stop/start, and they can be snapshotted.
- **Index data: instance store NVMe, as RAID 0 across the local drives.** It gives very high IOPS at no storage charge. If a node is stopped, retired or recovered, its local data is gone, but the cluster re-replicates shards from the surviving copies.
- **Operational rule:** never stop more nodes at once than the replica count tolerates. Patch with a **reboot** where possible, because a reboot keeps the instance store.

Illustrative first-boot steps for the instance store, which arrives unformatted:

```bash
lsblk                                   # nvme1n1, nvme2n1 ... are instance store
sudo mkfs.xfs /dev/nvme1n1
sudo mount /dev/nvme1n1 /data
```

## Exam tips & traps

- Stem says the data is **regenerable or already copied elsewhere** (cache, scratch, a cluster with its own replicas) and wants **maximum local IOPS** → instance store on an I-family or `d` type. If it says the data must **outlive a stop or a termination**, instance store is wrong by definition.
- A story where **files vanish after maintenance** but the OS is fine is almost always a stop/start that wiped an instance store mount. The same story with a **reboot** would end with the files intact.
- Distractors to reject: an **EBS snapshot of an instance store volume** (snapshots are an EBS feature), **attaching instance store later** or **moving it** to another instance (it comes only with the instance type, at launch), and **hibernation as a way to keep local disks** (only RAM is saved, to EBS).
- Cost wording: instance store adds **nothing per GB**, but only if the type you need already includes it. Choosing a bigger type just for local disk can cost more than an EBS volume.
- Root volume facts: Windows boots **only from EBS**, and a Linux instance-store root is a legacy option on old instance types that can't be stopped.
- Scale to remember: one **io2** volume tops out at **256,000 IOPS**, while a large I-family instance store reaches **millions**.
