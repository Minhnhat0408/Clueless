---
id: aws-089-datasync-transfer-family
domain: aws
title: "AWS DataSync & AWS Transfer Family"
order: 89
section: "Hybrid Environments & Migration"
sources:
  - https://docs.aws.amazon.com/datasync/latest/userguide/what-is-datasync.html
  - https://docs.aws.amazon.com/datasync/latest/userguide/how-datasync-transfer-works.html
  - https://docs.aws.amazon.com/datasync/latest/userguide/do-i-need-datasync-agent.html
  - https://docs.aws.amazon.com/datasync/latest/userguide/choosing-task-mode.html
  - https://docs.aws.amazon.com/datasync/latest/userguide/choose-service-endpoint.html
  - https://docs.aws.amazon.com/datasync/latest/userguide/task-scheduling.html
  - https://docs.aws.amazon.com/datasync/latest/userguide/configure-bandwidth.html
  - https://docs.aws.amazon.com/datasync/latest/userguide/datasync-limits.html
  - https://docs.aws.amazon.com/transfer/latest/userguide/what-is-aws-transfer-family.html
  - https://docs.aws.amazon.com/transfer/latest/userguide/create-server-sftp.html
  - https://docs.aws.amazon.com/transfer/latest/userguide/create-server-ftps.html
  - https://docs.aws.amazon.com/transfer/latest/userguide/create-server-ftp.html
  - https://docs.aws.amazon.com/transfer/latest/userguide/create-server-in-vpc.html
  - https://docs.aws.amazon.com/transfer/latest/userguide/transfer-workflows.html
  - https://docs.aws.amazon.com/datasync/latest/userguide/working-with-locations.html
  - https://docs.aws.amazon.com/datasync/latest/userguide/do-i-need-datasync-agent.html
  - https://docs.aws.amazon.com/datasync/latest/userguide/transferring-other-cloud-storage.html
  - https://docs.aws.amazon.com/transfer/latest/userguide/creating-connectors.html
  - https://docs.aws.amazon.com/transfer/latest/userguide/configure-as2-connector.html
  - https://aws.amazon.com/aws-transfer-family/pricing/
preQuestions:
  - "A nightly DataSync task copies a 50 TB NFS share to S3. On night two only 200 GB of files have changed. Roughly how much data crosses the network on night two?"
  - "Your trading partners upload files by SFTP and must allow-list a fixed IP address for your server. Which Transfer Family endpoint type lets you give them one?"
---
# AWS DataSync & AWS Transfer Family

## The problem

Two very different "get files into AWS" problems keep appearing in exam questions:

1. **You move your own data.** A 300 TB NAS (network-attached storage) must go to S3, EFS or FSx. The job has to be scheduled, verified and throttled so it doesn't flood the office link.
2. **Other people push files to you.** Partners and legacy systems send files over **SFTP, FTPS, FTP or AS2**, and they won't change their software. You want those files in S3 without running an SFTP server on EC2.

**AWS DataSync** solves the first problem: it is a managed **mover**. **AWS Transfer Family** solves the second: it is a managed **protocol endpoint**.

## The mechanism: DataSync

### Locations, tasks, executions

- A **location** is an endpoint DataSync reads or writes. On the source side that can be NFS, SMB, HDFS, self-managed object storage, or another cloud's storage: **Azure Blob Storage**, **Azure Files**, **Google Cloud Storage**, and S3-compatible stores such as Wasabi, DigitalOcean Spaces, Oracle Cloud Infrastructure Object Storage, Cloudflare R2 and Backblaze B2. On the AWS side it is **S3, EFS or any FSx file system**.
- A **task** pairs a source location with a destination location, plus options: filters, metadata handling, deletion behaviour, schedule and bandwidth limit.
- A **task execution** is one run of the task, in three phases:
  - **prepare**: scan both sides and compare contents and metadata to find the differences;
  - **transfer**: copy only what is new or changed;
  - **verify**: check data integrity.

Because the prepare phase compares both sides, **each run after the first is incremental**. Data is encrypted with **TLS** in transit and integrity-checked, and file metadata such as permissions and timestamps is carried over where the destination supports it.

### The agent

To read storage that you or another cloud manage, DataSync needs an **agent**: a VM appliance deployed next to the storage (or on EC2). The agent speaks NFS/SMB/HDFS locally and sends data to the DataSync service. The rules:

| Transfer | Agent? |
|---|---|
| On premises ↔ AWS storage | **yes** |
| EFS or FSx ↔ another cloud | yes |
| AWS ↔ AWS, same account (same or different Region) | **no**, it stays on the AWS network |
| S3 ↔ another AWS storage service across accounts | no |
| S3 ↔ another cloud's object storage | **no in Enhanced mode**, yes in Basic mode |

The agent reaches DataSync through a **service endpoint**: **public**, **FIPS**, or a **VPC endpoint** (PrivateLink, [[aws-082-vpc-endpoints|VPC endpoints]]). With a VPC endpoint plus Direct Connect or VPN, the data **never crosses the public internet** ([[aws-086-direct-connect|Direct Connect]]).

![DataSync agent beside on-premises storage sends data over TLS to the service and AWS storage](https://docs.aws.amazon.com/images/datasync/latest/userguide/images/DataSync-chart-on-prem.png)
*Figure: an on-premises transfer with an agent. Source: [DataSync guide: How DataSync transfers work](https://docs.aws.amazon.com/datasync/latest/userguide/how-datasync-transfer-works.html)*

```mermaid
flowchart LR
    subgraph dc["Data centre"]
      nas["NAS<br/>NFS or SMB"]
      ag["DataSync agent VM"]
      nas --> ag
    end
    ag -->|"TLS over DX or VPN<br/>to a VPC service endpoint"| ds["DataSync service"]
    ds --> s3["Amazon S3"]
    ds --> efs["Amazon EFS"]
    ds --> fsx["Amazon FSx"]
    p["Partner SFTP client"] -->|"SFTP port 22"| tf["Transfer Family server"]
    tf -->|"IAM role, home directory"| s3
```

### Limits that shape designs

- **Schedules** use cron or rate expressions, with a **minimum interval of 1 hour**.
- **Bandwidth limits** can be set per task or per execution.
- **Throughput per task:** up to **10 Gbps** with an agent and **5 Gbps** without. Neither is adjustable. Run several tasks to go faster.
- **Task modes:**
  - **Basic** mode prepares, transfers and verifies **one after another**. It is capped at **50 million** files, objects and directories per execution for on-premises or other-cloud ↔ AWS, and **25 million** for AWS ↔ AWS.
  - **Enhanced** mode runs the phases **in parallel** and handles **virtually unlimited** object counts. On the exam, assume the Basic-mode quotas. As of 2026, Enhanced mode is available for every transfer except those using S3 on Outposts, and it needs an Enhanced-mode agent where an agent is involved.
- Execution history is kept for **30 days**.

## The mechanism: Transfer Family

A Transfer Family **server** is a managed endpoint that speaks **SFTP** (version 3), **FTPS**, **FTP** and **AS2**, a signed and encrypted B2B messaging protocol used for EDI. It also offers browser-based **web apps**. Every file lands directly in **Amazon S3** or **Amazon EFS**, so lifecycle rules, events and analytics work as usual.

**Endpoint types:**

| Endpoint | Reachable from | Protocols | Notes |
|---|---|---|---|
| **Public** | the internet | SFTP | no security groups, so no source-IP filtering at the endpoint |
| **VPC, internal** | the VPC, plus on premises over DX/VPN | SFTP, FTPS, **FTP** | FTP is cleartext, so AWS allows it **only** on an internal VPC endpoint |
| **VPC, internet-facing** | the internet, through **Elastic IPs** | SFTP, FTPS | static IPs partners can allow-list, **security groups**, subnets in up to **3 AZs** |

FTPS has no public endpoint option, so it needs a VPC endpoint. SFTP listens on port 22, and in a VPC also on 2222 or 22000. FTP and FTPS use port 21 for control and **8192–8200** for data.

**Identity:**

- **Service-managed** users, with SSH keys stored in Transfer Family;
- **AWS Directory Service for Microsoft AD**;
- a **custom identity provider** through a **Lambda** function or **API Gateway**.

Each user maps to an **IAM role** and a **home directory**, and **logical directories** can lock users inside their own folder.

**Connectors** work in the other direction. An **SFTP connector** lets AWS act as the client: it sends files from S3 to a partner-owned SFTP server, retrieves files from it, and can list, move, rename or delete remote files. An **AS2 connector** sends AS2 messages from your Transfer Family server to a partner, using local and partner profiles and certificates. "Push files from S3 to a partner's SFTP server" therefore points to an SFTP connector, not to a Transfer Family server, which only receives. **Managed workflows** run after each upload. Steps can copy, tag or delete the file, decrypt it (PGP), or call your own **Lambda** function.

**Cost:** you pay **per hour for each protocol enabled** on a server, even when it is idle, plus per GB uploaded and downloaded.

## Consequences and trade-offs: choosing the mover

| Requirement | Service |
|---|---|
| Migrate or regularly sync your NAS/HDFS data to S3/EFS/FSx, verified | **DataSync** |
| On-premises apps keep using a local share or volume backed by AWS | **Storage Gateway** ([[aws-087-storage-gateway|Storage Gateway]]) |
| External parties send files over SFTP/FTPS/FTP/AS2 | **Transfer Family** |
| Continuous S3-to-S3 copying of new objects | **S3 Replication** |
| Link too slow for the volume | offline transfer ([[aws-088-snow-family|Snow Family]]) |

DataSync doesn't give applications a mount point, and it isn't an endpoint for third parties. Transfer Family doesn't migrate your NAS. Transfer Family also bills per protocol-hour whether anyone connects or not, so an idle FTPS endpoint left enabled still costs money.

## When to use each, and when not

Use **DataSync** for one-off migrations and for scheduled syncs (hourly at the most often), including the catch-up run after an offline bulk load. It also copies between AWS storage services, such as EFS to FSx or S3 in one account to another, with no agent. Don't use it for databases (that is DMS), or when changes must propagate in seconds.

Use **Transfer Family** whenever a protocol must be preserved for people or systems you don't control. Don't run SFTP on EC2 when the question asks for the least operational overhead.

## Worked scenario: one migration, one partner feed

**Part 1, migration.** A 120 TB NFS export moves to S3 over Direct Connect, and it must stay off the internet.

```bash
# Agent activated against a VPC interface endpoint for DataSync (illustrative IDs)
aws datasync create-location-nfs --server-hostname 10.1.2.50 \
  --subdirectory /exports/projects \
  --on-prem-config AgentArns=arn:aws:datasync:eu-west-1:111122223333:agent/agent-0abc
aws datasync create-task --name projects-to-s3 \
  --source-location-arn <nfs-location-arn> --destination-location-arn <s3-location-arn> \
  --schedule ScheduleExpression="rate(1 hour)" \
  --options BytesPerSecond=500000000,VerifyMode=ONLY_FILES_TRANSFERRED
```

The first run copies everything, at a cap of about 4 Gbps (500 MB/s). Each hourly run after that copies only the changes, and at cut-over the last run is small.

**Part 2, partner feed.** Forty suppliers upload invoices by SFTP. Their firewalls only allow outbound traffic to fixed IPs. Create a Transfer Family **SFTP server** with a **VPC internet-facing endpoint** in two AZs, with an **Elastic IP** in each and a security group that allows only the suppliers' ranges. Use service-managed users with SSH keys, each with a home directory `/invoices/<supplier>`. A **managed workflow** PGP-decrypts each upload and tags it, then a Lambda step starts processing.

## Exam tips & traps

- **Stem keywords:** "migrate NFS/SMB/HDFS to S3/EFS/FSx", "scheduled", "verify integrity", "preserve permissions", "throttle bandwidth" → **DataSync**. "Partners", "SFTP/FTPS/FTP/AS2", "no servers to manage" → **Transfer Family**.
- **Classic wrong answer:** Storage Gateway for a one-time migration. It serves data locally, while DataSync moves it. The reverse trap: DataSync when on-premises apps need a mount.
- **Agent?** Needed for on-premises storage. **Not** needed for AWS-to-AWS transfers in one account. On the exam, moving data from another cloud always used an agent. **As of 2026**, an Enhanced mode task between S3 and another cloud's object storage (Azure Blob, Google Cloud Storage and others) needs none, but Basic mode does ([where can I transfer my data](https://docs.aws.amazon.com/datasync/latest/userguide/working-with-locations.html)).
- **Private path:** a DataSync **VPC endpoint** plus DX or VPN.
- **Fixed IPs or source-IP filtering for SFTP:** a **VPC internet-facing endpoint with Elastic IPs** and security groups. The public endpoint can't use security groups.
- **Outbound to a partner** (S3 to the partner's SFTP server, or AS2 sending) → a Transfer Family **connector**. A server endpoint is for inbound clients.
- **FTP** works only on an **internal VPC endpoint**. **FTPS** has no public endpoint.
- **Numbers:** schedule ≥ 1 hour · 10 Gbps per task with an agent, 5 Gbps without · Basic mode 50M / 25M items per execution · Transfer Family internet-facing endpoint in up to 3 AZs · FTP data ports 8192–8200.
