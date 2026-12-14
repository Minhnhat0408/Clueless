---
id: aws-060-efs
domain: aws
title: "Amazon EFS: Elastic File System"
order: 60
section: "Network Storage & Data Lifecycle"
sources:
  - https://docs.aws.amazon.com/efs/latest/ug/how-it-works.html
  - https://docs.aws.amazon.com/efs/latest/ug/automatic-backups.html
  - https://docs.aws.amazon.com/efs/latest/ug/features.html
  - https://docs.aws.amazon.com/efs/latest/ug/lifecycle-management-efs.html
  - https://docs.aws.amazon.com/efs/latest/ug/performance.html
  - https://docs.aws.amazon.com/efs/latest/ug/encryption-at-rest.html
  - https://docs.aws.amazon.com/efs/latest/ug/efs-access-points.html
  - https://docs.aws.amazon.com/efs/latest/ug/efs-replication.html
  - https://docs.aws.amazon.com/efs/latest/ug/limits.html
  - https://aws.amazon.com/efs/faq/
preQuestions:
  - "Three EC2 instances in three different AZs mount the same EFS file system by its DNS name. Does every instance talk to one shared endpoint, or does each one reach something different?"
  - "A file on EFS has sat untouched for 60 days and lifecycle management moved it to Infrequent Access. Your app reads it today. With default settings, where does the file live tomorrow?"
---
# Amazon EFS: Elastic File System

## The problem

An EBS volume is a block device attached to **one** instance in **one** AZ ([[aws-028-ebs-volume-types|EBS volume types]]). Scale a web app to six instances across three AZs and each one has its own disk. A user uploads a photo to instance A, the next request lands on instance B, and the photo is not there.

You want a **shared file system**: a directory tree that many machines mount at the same time, with normal POSIX semantics (paths, permissions, locks), that survives an AZ failure and that you never have to resize. On Linux the standard protocol for this is **NFS** (Network File System). **Amazon EFS** is AWS's managed NFS service.

## The mechanism

### Mount targets: how a client reaches the file system

An EFS file system is a Regional resource with no IP address of its own. To use it from a VPC you create **mount targets**:

- A mount target is a network endpoint (an ENI with a private IP) in **one subnet of one AZ**. You can create **one mount target per AZ**. If an AZ has several subnets, you pick one, and every instance in that AZ shares it.
- Mount targets are protected by **security groups**. The client must reach them on **TCP 2049**, the NFS port.
- All of a file system's mount targets live in **one VPC at a time**.

Clients mount by the file system's **DNS name**. That name resolves to the IP of the mount target **in the client's own AZ**. So three instances in three AZs hit three different mount targets, which all front the same data. AWS recommends same-AZ access for both latency and cost.

```mermaid
flowchart TB
    subgraph vpc["VPC"]
      subgraph a["AZ-a"]
        e1["EC2 Linux"] --> m1["Mount target<br/>SG allows TCP 2049"]
      end
      subgraph b["AZ-b"]
        e2["ECS task or Lambda"] --> m2["Mount target"]
      end
      subgraph c["AZ-c"]
        e3["EC2 Linux"] --> m3["Mount target"]
      end
    end
    m1 --> fs["EFS Regional file system<br/>data stored in 3 or more AZs"]
    m2 --> fs
    m3 --> fs
    onp["On-prem Linux"] -.->|"Direct Connect or VPN, mount by IP"| m1
```

Who can mount: Linux EC2 instances, ECS and EKS (including Fargate), Lambda functions, and on-premises **Linux** servers over Direct Connect or Site-to-Site VPN. EFS supports **NFSv4.0 and 4.1**. **Windows is not supported**. Windows/SMB workloads use [[aws-090-fsx|Amazon FSx]].

![EFS with one mount target per AZ, each in a VPC subnet, serving EC2 instances](https://docs.aws.amazon.com/images/efs/latest/ug/images/efs-ec2-how-it-works-Regional_china-world.png)
*Figure: EFS mount targets: one per AZ, all in front of the same file system. Source: [Amazon EFS User Guide: How Amazon EFS works](https://docs.aws.amazon.com/efs/latest/ug/how-it-works.html)*

### Consistency and locking

EFS gives NFS **close-to-open** consistency. On a Regional file system, a write is durably stored across AZs when the application closes the file or does a synchronous write (`fsync`, `O_DIRECT`). File locking is NFSv4 **advisory** locking: reads and writes do not check for locks, so the application has to cooperate. Up to **25,000 connections** per file system are allowed, and a single file can be up to **47.9 TiB**.

### File system types

| | Regional | One Zone |
|---|---|---|
| Data stored in | 3 or more AZs | 1 AZ |
| Mount targets | one per AZ | exactly one |
| Survives AZ destruction | yes | **no**, data may be lost |
| Automatic AWS Backup | on by default in the console, off via CLI/API | same: on in the console, off via CLI/API |

Both are designed for 11 nines of durability against disk and rack failures. One Zone is cheaper and carries a lower availability SLA. Clients in other AZs can still mount a One Zone file system, but they pay cross-AZ data charges and depend on that one AZ.

### Storage classes and lifecycle management

- **Standard** (SSD): sub-millisecond first-byte latency.
- **Infrequent Access (IA)**: for data read a few times a quarter. Latency in tens of milliseconds, **128 KiB minimum billing per file**.
- **Archive**: for data read a few times a year. Same latency and 128 KiB minimum, plus a **90-day minimum storage duration**. Archive requires **Elastic throughput**.

IA and Archive cost less to store but charge **per GB read**. **Lifecycle management** moves files based on an internal last-access timer:

- into IA after **30 days** without access (default);
- into Archive after **90 days** (default);
- back to Standard: **never** by default. A file read from IA stays in IA. Set **On first access** for latency-sensitive workloads.

Metadata (names, directories, ownership) always stays in Standard, and listing a directory does not count as access. New writes always land in Standard first.

### Performance: two separate dials

**Performance mode** is fixed at creation. **General Purpose** is the default and AWS recommends it for everything. **Max I/O** is previous generation, has higher latency, and is not supported with One Zone or Elastic throughput.

**Throughput mode** can be changed later:

- **Elastic** (default, recommended): scales automatically, and you pay per GB read and written. Best for spiky workloads whose average is about 5% of peak or less.
- **Provisioned**: you buy a fixed throughput regardless of size. For steady, known needs.
- **Bursting**: throughput scales with the data stored in Standard. Baseline is **50 KiBps per GiB**, and burst credits let you go to at least **100 MiBps**. A 100 GiB file system gets a 5 MiBps baseline and can burst at 100 MiBps for about 72 minutes a day.

### Security and protection

- **Network:** mount-target security groups (TCP 2049).
- **Identity:** POSIX permissions, plus optional **IAM authorization** for NFS clients and a file system resource policy.
- **Access points:** an application-specific entry point that **forces a POSIX user/group** and **a root directory**. App A mounts through its access point and can only see `/app-a`, as UID 1001, whatever user it runs as.
- **In transit:** TLS through the EFS mount helper (`-o tls`).
- **At rest:** KMS, and the setting **cannot be changed after creation**. To encrypt an unencrypted file system, **replicate** it to a new encrypted one.
- **Replication:** continuous copy to another file system in the same or another Region. After the initial sync, AWS targets an RPO of **15 minutes** for most file systems.

**Exam era vs now.** On the exam, encryption at rest is "on by default in the console, but must be requested through the CLI/API". As of December 2026, AWS documents that EFS encrypts **all** new file systems, whichever tool creates them. Existing unencrypted file systems still need replication to fix.

## Consequences and trade-offs

- EFS is shared and elastic, but it is network storage. First-byte latency is as low as about 1 ms for reads and 2.7 ms for writes on Standard, far slower than local instance-store NVMe. Do not use it for database data files.
- Paying per GB stored (no provisioning) means no waste. But IA/Archive read charges can surprise a workload that scans old files.
- Small files below 128 KiB are billed as 128 KiB in IA/Archive. Millions of tiny files may cost more after tiering than before.

## When to use it, and when not

Use EFS for shared Linux content (web uploads, CMS media, home directories, CI caches, ML datasets) and for persistent storage for containers and Lambda. Choose S3 for object access over HTTP. Choose EBS for one-instance block storage or boot volumes. Choose FSx for Windows/SMB, Lustre HPC or NetApp features.

## Worked scenario: WordPress across three AZs

WordPress keeps uploads in `wp-content`. Move the database to RDS, then put `wp-content` on EFS:

```bash
# On each web instance (Amazon Linux, efs-utils installed)
sudo mount -t efs -o tls,iam,accesspoint=fsap-0abc123 fs-0def456:/ /var/www/html/wp-content
# /etc/fstab line so it survives reboot (illustrative)
fs-0def456:/ /var/www/html/wp-content efs _netdev,tls,iam,accesspoint=fsap-0abc123 0 0
```

The access point pins the web servers to one directory as one UID. The mount-target security group allows TCP 2049 only from the web tier's security group. The web instances are now stateless: an Auto Scaling group can add or replace them, and every one sees the same uploads. Old media tiers to IA after 30 days without anyone paying for it as SSD.

## Exam tips & traps

- **Stem keywords:** "shared file system", "many Linux instances across AZs", "POSIX", "NFS", "Fargate/Lambda needs persistent shared storage" → **EFS**.
- **Classic wrong answer:** EFS for **Windows** or SMB. EFS is NFS on Linux only, so pick **FSx for Windows File Server**.
- **Cannot mount:** check for a mount target in the client's AZ and a security group allowing **TCP 2049** from the client.
- **Cost reduction for rarely read files:** lifecycle management to **IA** (30 days) / **Archive** (90 days). Remember files stay in IA when read unless you choose "On first access".
- **Cheapest dev/test, AZ loss acceptable:** **One Zone** (+ IA). Never "One Zone survives AZ failure".
- **Unpredictable throughput:** **Elastic**. **Max I/O** is never the "best performance" answer today.
- **Encrypt an existing unencrypted EFS:** you cannot toggle it. **Replicate** to a new encrypted file system.
- **Per-app isolation with enforced UID and root directory:** **access points**.
