---
id: aws-087-storage-gateway
domain: aws
title: "AWS Storage Gateway"
order: 87
section: "Hybrid Environments & Migration"
sources:
  - https://docs.aws.amazon.com/filegateway/latest/files3/what-is-file-s3.html
  - https://docs.aws.amazon.com/filegateway/latest/files3/file-gateway-concepts.html
  - https://docs.aws.amazon.com/filegateway/latest/files3/refresh-cache.html
  - https://docs.aws.amazon.com/filegateway/latest/files3/decide-local-disks-and-sizes.html
  - https://docs.aws.amazon.com/storagegateway/latest/vgw/WhatIsStorageGateway.html
  - https://docs.aws.amazon.com/storagegateway/latest/vgw/StorageGatewayConcepts.html
  - https://docs.aws.amazon.com/storagegateway/latest/vgw/resource-gateway-limits.html
  - https://docs.aws.amazon.com/storagegateway/latest/tgw/WhatIsStorageGateway.html
  - https://docs.aws.amazon.com/storagegateway/latest/tgw/StorageGatewayConcepts.html
  - https://docs.aws.amazon.com/storagegateway/latest/tgw/resource-gateway-limits.html
  - https://docs.aws.amazon.com/filegateway/latest/filefsxw/what-is-file-fsxw.html
preQuestions:
  - "A Linux server saves `report.csv` to an NFS share served by S3 File Gateway. Can an Amazon Athena query on the bucket read that file as an ordinary S3 object?"
  - "Your backup software ejects a virtual tape from a Tape Gateway, and the tape moves to the archive. Can you restore a file from that tape five minutes later?"
---
# AWS Storage Gateway

## The problem

An on-premises data centre has three storage headaches:

- the file server is full;
- a SAN (storage area network) volume holding application data needs an off-site copy;
- a tape library for backups costs money in robots, cartridges and courier trips.

The applications speak **NFS or SMB** (file protocols), **iSCSI** (block storage over the network: the server sees a local disk) and **tape**. None of them speaks the S3 API, and rewriting them is off the table.

**AWS Storage Gateway** solves this with a translator. It is an appliance that runs in your data centre and speaks the old protocol on the local side. On the AWS side, it stores the data durably in S3, in Glacier storage classes or as EBS snapshots.

## The mechanism

### The appliance

You deploy the gateway as a **VM** (VMware ESXi, Microsoft Hyper-V, KVM or Nutanix AHV), as a **hardware appliance**, or as an **EC2 instance** in AWS. You activate it against one Region and give it local disks:

- **Cache storage** holds recently used data for low-latency reads, plus writes that haven't been uploaded yet.
- An **upload buffer** (Volume and Tape Gateway) stages data before it goes to AWS over an encrypted SSL connection.

Applications write to local disk speed, and the gateway uploads asynchronously.

```mermaid
flowchart LR
    subgraph onprem["Data centre"]
      fs["NFS or SMB clients"]
      app["App server, iSCSI disk"]
      bk["Backup software"]
      gw["Storage Gateway VM<br/>cache + upload buffer"]
      fs --> gw
      app --> gw
      bk --> gw
    end
    gw -->|"S3 File Gateway: one file = one object"| s3["S3 bucket, native objects"]
    gw -->|"Volume Gateway"| vol["Volume data in S3<br/>+ EBS snapshots"]
    gw -->|"Tape Gateway: active tapes"| vtl["Virtual tape library in S3"]
    vtl -->|"eject"| arc["Archive: Glacier Flexible Retrieval<br/>or Deep Archive"]
```

### S3 File Gateway: files become objects

You create a **file share** linked to an S3 bucket, or to a prefix in one. Clients mount it over **NFS v3/4.1** or **SMB 2/3**. Each file becomes **exactly one S3 object**, and its path becomes the key. Because these are native objects, everything else in AWS can use them directly: Athena, Lambda triggers, lifecycle rules, replication, versioning ([[aws-017-s3-lifecycle-replication|S3 lifecycle and replication]]).

![S3 File Gateway: an on-premises server reaches S3 buckets over SMB or NFS](https://docs.aws.amazon.com/images/filegateway/latest/files3/images/file-gateway-concepts-diagram.png)
*Figure: S3 File Gateway between an application server and S3 (storage class names are older). Source: [S3 File Gateway guide: Concepts](https://docs.aws.amazon.com/filegateway/latest/files3/file-gateway-concepts.html)*

Two consequences of mapping files onto immutable objects:

- **Some file operations rewrite objects.** Renaming a file or folder, changing permissions or ownership, and appending to a file each **delete the S3 object and create a new one**. Renaming a top-level folder rewrites every object below it. In S3 Standard-IA or Glacier classes this can trigger **early-deletion and retrieval fees**. With versioning enabled, it also leaves old versions behind, so add a lifecycle rule that expires noncurrent versions.
- **The gateway caches the bucket listing.** If another process writes objects straight into the bucket, NFS/SMB clients don't see them until the gateway **refreshes its object cache**. You can refresh with the `RefreshCache` API, a scheduled Lambda, or an automatic TTL-based refresh.

### Volume Gateway: block disks over iSCSI

Servers mount **iSCSI volumes**, and the gateway backs them with S3. There are two modes:

| | **Cached volumes** | **Stored volumes** |
|---|---|---|
| Primary copy | **in S3** | **on premises** |
| Local disks hold | hot data only (cache) | the **entire** dataset |
| Volume size | 1 GiB – **32 TiB** | 1 GiB – **16 TiB** |
| Per gateway | 32 volumes, **1,024 TiB** | 32 volumes, **512 TiB** |
| Use it to | stop buying local capacity | keep full local speed and get off-site backup |

In both modes you take **incremental point-in-time snapshots**, which are stored as **EBS snapshots**. A snapshot of up to 16 TiB can become a **new EBS volume** attached to an EC2 instance. This is a ready-made disaster recovery and migration path into AWS ([[aws-030-ebs-snapshots-encryption|EBS snapshots]]).

![Cached volume gateway: iSCSI target with cache and upload buffer, volumes and snapshots in S3](https://docs.aws.amazon.com/images/storagegateway/latest/vgw/images/aws-storage-gateway-cached-diagram.png)
*Figure: cached volumes mode of Volume Gateway. Source: [Volume Gateway guide: Concepts](https://docs.aws.amazon.com/storagegateway/latest/vgw/StorageGatewayConcepts.html)*

Cached-volume data is stored in S3 with server-side encryption, but **you can't read it through the S3 API or console**. It is block data that only the gateway understands. That is the opposite of S3 File Gateway.

### Tape Gateway: a virtual tape library

Each Tape Gateway presents **one virtual tape library (VTL)**: **10 tape drives and 1 media changer**, exposed as iSCSI devices. Backup software such as Veeam or NetBackup sees an ordinary tape library and needs no new workflow.

- **Virtual tapes** hold **100 GiB to 15 TiB** each. A gateway holds up to **1,500 tapes and 1 PiB** in total, and the archive has no limit.
- **Active tapes** live in the VTL, backed by S3.
- When the backup software **ejects** a tape, the gateway moves it to the **archive** (the virtual tape shelf), backed by **S3 Glacier Flexible Retrieval** or **S3 Glacier Deep Archive** ([[aws-016-s3-storage-classes-part-2|Glacier storage classes]]).
- An archived tape **can't be read directly**. You must **retrieve** it back to the gateway first. That typically takes **3–5 hours** from Flexible Retrieval and about **12 hours** from Deep Archive.

### FSx File Gateway

On the exam, FSx File Gateway is a fourth type: local SMB caching in front of FSx for Windows File Server. **As of 2026, it is no longer available to new customers.** AWS points new users to accessing FSx for Windows File Server directly ([[aws-090-fsx|Amazon FSx]]).

## Consequences and trade-offs

- **It is hybrid, not a migration tool.** The gateway exists so local applications can keep using AWS-backed storage day after day. To copy a NAS into AWS once, or on a schedule, use DataSync ([[aws-089-datasync-transfer-family|DataSync]]).
- **The cache decides the user experience.** A cache miss means a download from AWS over your WAN link. For an **S3 File Gateway**, AWS suggests starting around **150 GiB**, sizing to the **working set** and watching CloudWatch metrics, because cache can be added later but never shrunk. For **Volume Gateway cached volumes**, the guideline is cache of **at least 20% of the existing file store** and larger than the upload buffer.
- **Choose the type by protocol and by data format in AWS.** If you need native S3 objects, use File Gateway. If you need a block disk, use Volume Gateway, accepting that the data is opaque in AWS. If your backups already go to tape, use Tape Gateway.

## When to use it, and when not

Use it for local NFS/SMB shares backed by S3, for extending or backing up iSCSI volumes, and for replacing physical tapes. Don't use it as a one-off migration tool, for Windows shares that should live fully in AWS (use FSx), or for applications already running in AWS (use EFS, FSx or S3 directly).

## Worked scenario: sizing a file share and retiring tapes

A design studio has a 40 TB file server. Only about 6 TB is touched in any month, and new renders must also feed an analytics job in AWS.

- **S3 File Gateway** with an SMB share on bucket `studio-files`. The analytics job reads the objects directly.
- **Cache:** size to the roughly 6 TB working set plus headroom, for example 8 TB, and monitor the cache metrics in CloudWatch. It can be grown later but never shrunk, and the 20% rule belongs to Volume Gateway cached volumes, not to this gateway.
- **Lifecycle:** move objects to Standard-IA after 60 days. Warn the team that renaming the top-level `/projects` folder rewrites every object under it, including the IA ones, and incurs early-deletion fees.

Weekly backups currently go to LTO tapes. Point the backup server at a **Tape Gateway**, write 2 TiB virtual tapes, and let the software eject the weekly tapes into **Deep Archive**. A restore request now means about 12 hours to retrieve the tape, and no truck.

## Exam tips & traps

- **Keyword → type:** "NFS/SMB" + "S3" → **S3 File Gateway**. "iSCSI" → **Volume Gateway**. "Tape", "VTL", "keep existing backup software" → **Tape Gateway**.
- **Cached vs stored:** "reduce on-premises storage, keep hot data local" → **cached**. "Low-latency access to the *entire* dataset, with backups in AWS" → **stored**.
- **Classic wrong answer:** Volume Gateway for "use the data with Athena/S3". Volume data isn't readable as objects. That job needs **File Gateway**.
- **Archived tapes** must be **retrieved** first: 3–5 hours (Flexible Retrieval) or about 12 hours (Deep Archive).
- **DR into AWS:** Volume Gateway snapshots → **EBS volumes** on EC2.
- **One-time bulk move** → DataSync, not Storage Gateway.
- **Numbers:** cached 32 TiB / stored 16 TiB per volume · 32 volumes per gateway · tapes 100 GiB–15 TiB · 10 drives + 1 media changer · cached volumes: cache ≥ 20% of the file store · S3 File Gateway cache: size to the working set.
