---
id: aws-090-fsx
domain: aws
title: "Amazon FSx"
order: 90
section: "Hybrid Environments & Migration"
sources:
  - https://docs.aws.amazon.com/fsx/latest/WindowsGuide/what-is.html
  - https://docs.aws.amazon.com/fsx/latest/WindowsGuide/high-availability-multiAZ.html
  - https://docs.aws.amazon.com/fsx/latest/WindowsGuide/aws-ad-integration-fsxW.html
  - https://docs.aws.amazon.com/fsx/latest/WindowsGuide/shadow-copies-fsxW.html
  - https://docs.aws.amazon.com/fsx/latest/WindowsGuide/limits.html
  - https://docs.aws.amazon.com/fsx/latest/WindowsGuide/using-dfs-namespaces.html
  - https://docs.aws.amazon.com/fsx/latest/WindowsGuide/managing-data-dedup.html
  - https://docs.aws.amazon.com/fsx/latest/LustreGuide/what-is.html
  - https://docs.aws.amazon.com/fsx/latest/LustreGuide/using-fsx-lustre.html
  - https://docs.aws.amazon.com/fsx/latest/LustreGuide/overview-dra-data-repo.html
  - https://docs.aws.amazon.com/fsx/latest/LustreGuide/preload-file-contents-hsm-dra.html
  - https://docs.aws.amazon.com/fsx/latest/ONTAPGuide/what-is-fsx-ontap.html
  - https://docs.aws.amazon.com/fsx/latest/OpenZFSGuide/what-is-fsx.html
preQuestions:
  - "You link a new FSx for Lustre file system to an S3 bucket holding 50 TB of training data. Does FSx copy all 50 TB onto the file system before your job can open the first file?"
  - "A 6-hour HPC job runs on an FSx for Lustre scratch file system, and one of its storage servers dies halfway through. Does AWS replace the server and rebuild the data, or what does the job see?"
---
# Amazon FSx

## The problem: "a file server, but the one we already use"

[[aws-060-efs|Amazon EFS]] is AWS's own shared file system, and it speaks NFS to Linux clients. Many real workloads need something else:

- **Windows applications** expect an SMB share, logins from Microsoft Active Directory, and NTFS permissions on every folder.
- **HPC and machine-learning jobs** have thousands of cores reading the same dataset at once. They need a **parallel file system** whose throughput grows with its size.
- **Storage teams** already run NetApp ONTAP or ZFS. They want the same snapshots, clones and protocols after migration, without retraining.

**Amazon FSx** is a family of four managed file systems built on these third-party engines. You get each engine's native protocol and features. AWS runs the servers, patches the software, replaces failed hardware and takes the backups.

| FSx flavour | Engine and protocol | Typical clients |
|---|---|---|
| **FSx for Windows File Server** | Windows Server, **SMB 2.0–3.1.1**, Active Directory | Windows (and Linux over SMB) |
| **FSx for Lustre** | Lustre parallel file system, **POSIX** | **Linux** HPC/ML fleets |
| **FSx for NetApp ONTAP** | ONTAP, **NFS, SMB, iSCSI and NVMe** | Linux, Windows, macOS |
| **FSx for OpenZFS** | OpenZFS, **NFS v3 to v4.2** | Linux, Windows, macOS |

## FSx for Windows File Server: the mechanism

A file system is made up of one or more **Windows file servers** plus storage volumes. You choose three dials independently: storage capacity (GiB), SSD IOPS and throughput capacity (MBps). Each dial can be changed later.

**Identity comes from Active Directory, not IAM.** You join the file system to a domain when you create it. The domain can be **AWS Managed Microsoft AD** or your **self-managed Microsoft AD**, on-premises or on EC2. **AD Connector and Simple AD are not supported.** Users sign in with their existing domain accounts, and NTFS ACLs decide what each user can open. Some AD settings are frozen after creation: the domain name, the organizational unit and the administrators group. To change them, you restore a backup into a new file system with the new settings. IAM controls only the FSx **API**, and security groups control the network path.

**Encryption is always on.** Data at rest is encrypted with a KMS key, and data in transit is encrypted with SMB Kerberos session keys.

**Who can mount it.** Clients use **SMB** over the file system's DNS name or a DNS alias. They can be EC2 instances (Windows, or Linux over SMB), **WorkSpaces**, **AppStream 2.0** (now called WorkSpaces Applications) and **VMware Cloud on AWS**. On-premises machines connect over **Direct Connect** or **Site-to-Site VPN**, and other VPCs, accounts or Regions connect over **VPC peering** or a **transit gateway** ([[aws-089-datasync-transfer-family|DataSync]] can copy the data in first).

**Storage type and native features.** Pick **SSD** for the most latency-sensitive work such as SQL Server, media processing and analytics, and **HDD** for home directories, departmental shares and content management. Because this is a real Windows file system, Windows features work: **data deduplication** can be turned on per share, and **DFS Namespaces** can put the shares of several file systems under one folder path. That also scales a namespace beyond the **64 TiB** limit of one file system, up to hundreds of petabytes.

![DFS Namespaces: one common namespace path spanning shares on several FSx for Windows file systems](https://docs.aws.amazon.com/images/fsx/latest/WindowsGuide/images/FSx-common-namespace.png)
*Figure: a single namespace over multiple file systems. Source: [FSx for Windows guide: Using DFS Namespaces](https://docs.aws.amazon.com/fsx/latest/WindowsGuide/using-dfs-namespaces.html)*

**Two deployment types:**

- **Single-AZ**: the file servers and storage sit in one AZ. FSx detects and fixes component failures inside that AZ, with about 30 minutes of downtime during recovery. It suits dev/test, and applications that already replicate their own data.
- **Multi-AZ**: a **preferred** file server in one AZ and a **standby** in a second AZ, built on Windows Server Failover Clustering. Data is replicated **synchronously** within each AZ and between the two. AWS recommends Multi-AZ for most production workloads.

```mermaid
flowchart LR
  win["Windows clients"] -->|"SMB, same DNS name"| pref["Preferred file server, AZ a"]
  pref <-->|"synchronous replication"| stby["Standby file server, AZ b"]
  win -.->|"after failover"| stby
  pref -.->|"domain join"| ad["Microsoft AD"]
```

FSx fails over when the preferred server becomes unavailable or goes into planned maintenance. Failover **typically completes in under 30 seconds**. When the preferred subnet is healthy again, FSx fails back on its own. Clients reach the file system by DNS name, and the name does not change. Windows clients therefore carry on without manual steps. **Linux clients do not support DNS-based failover.** They stall until FSx fails back to the preferred server.

**Backups and shadow copies are different things.** Automatic **daily backups are on by default**. They are incremental and file-system-consistent, using the Windows Volume Shadow Copy Service, and you can keep them for up to **90 days**. **Shadow copies** are point-in-time snapshots that users restore themselves through Windows "Previous Versions". They are **not enabled by default**: you turn them on and set a schedule.

Limits per file system: from **32 GiB (SSD)** or **2,000 GiB (HDD)** up to **64 TiB** of storage, **8 to 12,288 MBps** of throughput, and up to **400,000 SSD IOPS**.

## FSx for Lustre: the mechanism

Lustre was built for supercomputers. A file is **striped across many storage servers**, so a big file system has many servers serving the same data in parallel. FSx for Lustre offers sub-millisecond latency, up to multiple TBps of throughput and millions of IOPS. It is POSIX-compliant. Linux clients mount it with the open-source Lustre client, which ships with Amazon Linux 2 and 2023.

### Linking to S3

A **data repository association** links a directory in the file system to an S3 bucket or prefix:

1. **Metadata first.** FSx imports the *listing* of the objects, so every object appears as a file straight away.
2. **Content on first access.** When a client first reads a file, FSx copies its bytes from S3. That first read is slower. You can **preload** files with `lfs hsm_restore` if the job is sensitive to this.
3. **Results back to S3.** Automatic export, or an export task, writes new and changed files back to the bucket.

```mermaid
flowchart LR
  s3["S3 bucket"] -->|"listing at link time"| fs["FSx for Lustre"]
  s3 -->|"file bytes on first read"| fs
  fs -->|"automatic export"| s3
  fs <-->|"Lustre client, POSIX"| hpc["Linux HPC or GPU fleet"]
```

This answers the first pre-question. **No**: FSx imports only the listing, and the job can start almost at once. Each file's bytes arrive when the job first touches it.

### Scratch vs persistent

| | **Scratch** | **Persistent** |
|---|---|---|
| Replication | **None** | SSD/HDD: **within one AZ**. Intelligent-Tiering: across AZs |
| Failed file server | **Not replaced.** Reads of its data get an **immediate I/O error** | **Replaced automatically within minutes**. Clients retry transparently |
| Performance | Baseline **200 MBps per TiB**, bursts **up to 6×** | Throughput level per TiB that you choose |
| Fits | Short jobs whose data is safe elsewhere (S3) | Long-running work that must not be disrupted |

That answers the second pre-question. On scratch, nothing replaces the dead server. Files on other servers stay readable, but any read of data on the failed server returns an I/O error at once. Rerun the job, or use persistent.

**On the exam**, Lustre comes with SSD or HDD storage. **As of 2026** there is also an **Intelligent-Tiering** storage class, available on Persistent 2, which AWS recommends for most workloads. It is the only Lustre option that replicates data across AZs.

## ONTAP and OpenZFS in one breath

- **FSx for NetApp ONTAP**: one file system serves **NFS, SMB, iSCSI and NVMe** at once, to Linux, Windows and macOS. It adds snapshots, clones, replication for cross-Region DR, and **automatic tiering** of cold data to cheaper storage. Choose it to move on-premises NetApp workloads without changing code or tooling.
- **FSx for OpenZFS**: **NFS only** (v3 to v4.2), with near-instant snapshots, clones and compression, and up to 2 million IOPS. Choose it to move ZFS or Linux NFS file servers. It offers Multi-AZ (HA), Single-AZ (HA) and Single-AZ (non-HA) deployments.

## Choosing a file service

| Need | Pick |
|---|---|
| Elastic NFS for Linux, Lambda, containers | EFS |
| SMB, AD, NTFS ACLs, Windows apps | FSx for Windows File Server |
| HPC/ML speed over an S3 dataset | FSx for Lustre |
| One store for NFS + SMB + iSCSI, or NetApp lift-and-shift | FSx for NetApp ONTAP |
| ZFS lift-and-shift, fast clones for dev/test | FSx for OpenZFS |
| On-premises servers need local cached access to S3 | [[aws-087-storage-gateway|S3 File Gateway]] |
| Copy an existing file server into FSx | [[aws-089-datasync-transfer-family|DataSync]] |

FSx file systems can also be protected centrally with [[aws-061-aws-backup|AWS Backup]].

## Worked scenario: a rendering burst

A studio keeps 24 TiB of scene files in S3 and needs to render overnight.

1. Create a **Scratch 2** file system of 24 TiB, linked to the bucket. Its baseline is 24 × 200 = **4,800 MBps**, with bursts up to six times that.
2. Before the render nodes start, warm the files the first frames need:

```bash
sudo lfs hsm_restore /fsx/scenes/shot-042/*
sudo lfs hsm_action /fsx/scenes/shot-042/frame-0001.exr
# Illustrative output: NOOP   (the file's contents are fully loaded)
```

3. The nodes write frames to `/fsx/output`. Automatic export copies them to S3.
4. In the morning, delete the file system. The source data and the results both live in S3, so losing scratch data would only cost a rerun.

Persistent would add replication that this job does not need. EFS has no S3 link and is not built for parallel reads at this scale.

## Exam tips & traps

- **Stem keywords**: "SMB", "Active Directory", "NTFS permissions", "Windows file share" point to **FSx for Windows File Server**. "HPC", "ML training", "parallel", "sub-millisecond", "process S3 data" point to **FSx for Lustre**. "NetApp", "iSCSI plus NFS plus SMB" point to **ONTAP**. "ZFS" points to **OpenZFS**.
- **"On-premises Windows users"** of an FSx share connect over **Direct Connect or VPN**. FSx for Windows needs no gateway for that. **"Home directories, shared folders"** suit HDD, while **"SQL Server, latency-sensitive"** suits SSD.
- **"Survive an AZ failure"** with Windows shares needs **Multi-AZ**. Single-AZ repairs components only inside one AZ.
- **Classic wrong answer**: Lustre scratch for data that must survive a server failure. Scratch has no replication and does not replace failed servers.
- **Trap**: Simple AD and AD Connector cannot be used with FSx for Windows. You need AWS Managed Microsoft AD or self-managed AD.
- **Trap**: users want to restore their own earlier file versions. Shadow copies do that, but you must enable them. Only daily backups are on by default.
- **Numbers**: Multi-AZ failover typically **< 30 s**. Lustre scratch **200 MBps/TiB** baseline, bursting **6×**. FSx for Windows storage **up to 64 TiB**.
