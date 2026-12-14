---
id: aws-030-ebs-snapshots-encryption
domain: aws
title: "EBS Snapshots, Fast Snapshot Restore & Encryption"
order: 30
section: "Elastic Compute Cloud (EC2)"
sources:
  - https://docs.aws.amazon.com/ebs/latest/userguide/ebs-snapshots.html
  - https://docs.aws.amazon.com/ebs/latest/userguide/ebs-copy-snapshot.html
  - https://docs.aws.amazon.com/ebs/latest/userguide/initalize-volume.html
  - https://docs.aws.amazon.com/ebs/latest/userguide/ebs-fast-snapshot-restore.html
  - https://docs.aws.amazon.com/ebs/latest/userguide/ebs-encryption.html
  - https://docs.aws.amazon.com/ebs/latest/userguide/how-ebs-encryption-works.html
  - https://docs.aws.amazon.com/ebs/latest/userguide/encryption-by-default.html
  - https://docs.aws.amazon.com/ebs/latest/userguide/ebs-modifying-snapshot-permissions.html
  - https://docs.aws.amazon.com/ebs/latest/userguide/associated-kms-keys.html
  - https://docs.aws.amazon.com/ebs/latest/userguide/snapshot-archive.html
  - https://docs.aws.amazon.com/ebs/latest/userguide/snapshot-archive-considerations.html
  - https://docs.aws.amazon.com/ebs/latest/userguide/ebs-snapshot-lock.html
  - https://docs.aws.amazon.com/ebs/latest/userguide/snapshot-lock-concepts.html
  - https://docs.aws.amazon.com/ebs/latest/userguide/ebs-creating-snapshot.html
  - https://docs.aws.amazon.com/ebs/latest/userguide/ebs-create-snapshots.html
  - https://docs.aws.amazon.com/ebs/latest/userguide/block-public-access-snapshots.html
  - https://docs.aws.amazon.com/aws-backup/latest/devguide/multi-volume-crash-consistent.html
  - https://aws.amazon.com/about-aws/whats-new/2025/05/ebs-provisioned-rate-volume-initialization/
preQuestions:
  - "You snapshot a 500 GiB volume every night. Only about 2 GiB of blocks change per day. Roughly how much snapshot storage does a week of nightly snapshots bill you for: 3.5 TiB, or something much smaller?"
  - "You restore a 1 TiB database volume from a snapshot and attach it straight away. The volume is usable immediately. Are its first queries as fast as on the original volume?"
---
# EBS Snapshots, Fast Snapshot Restore & Encryption

## The problem

An EBS volume lives in **one Availability Zone (AZ)**, which creates three problems:

- **Backups are your job.** AWS replicates the volume inside its AZ, but it does **not** back it up for you. If someone runs `rm -rf` on the data, or the AZ has a bad day, nothing brings it back unless you took a copy.
- **A volume can't move.** You cannot attach a volume in `us-east-1a` to an instance in `us-east-1b`, and you can't attach it in another Region.
- **Regulators want encryption at rest.** They also want proof that nobody can quietly turn it off.

The **EBS snapshot** answers the first two problems. **EBS encryption**, built on AWS KMS, answers the third.

## Snapshots: the mechanism

A **snapshot** is a point-in-time copy of a volume's blocks, with an ID like `snap-0abc…`.

- **Incremental.** The first snapshot of a volume stores every block that has been written. Each later snapshot stores only the blocks that **changed since the previous snapshot**. Unchanged blocks are referenced, not copied.
- **Stored in S3 you cannot see.** AWS keeps snapshots in S3 buckets that you can't open with the S3 console or API. You manage them through EC2 or EBS.
- **Regional, not zonal.** Snapshot data is replicated across **all AZs in the Region**, so you can create a volume from it in **any AZ of that Region**. To reach another Region, you **copy** the snapshot.

```mermaid
flowchart LR
    V["vol-A in AZ a"] -->|"Mon, first"| S1["snap 1: all written blocks"]
    V -->|"Tue"| S2["snap 2: Tue changes only"]
    V -->|"Wed"| S3["snap 3: Wed changes only"]
    S3 -->|"create volume"| NB["new volume in AZ b"]
    S3 -->|"copy-snapshot"| DR["copy in another Region"]
```

**Billing follows the data.** You pay for the blocks stored, not the volume's provisioned size. When you delete a snapshot, EBS removes only the blocks that **no other snapshot references**. Deleting an old snapshot never breaks a newer one, but it may also free very little.

**Consistency.** A snapshot of an attached, busy volume is **crash-consistent**: it matches what a power cut would leave on disk. For a clean database copy, flush and freeze writes or stop the instance first.

**Several volumes, one instance.** A database often has a data volume, a log volume and a root volume, and snapshotting them one by one captures them at slightly different moments. A **multi-volume snapshot** (`aws ec2 create-snapshots --instance-specification InstanceId=...`) snapshots **all, or a chosen subset, of an instance's attached volumes with one call**. AWS Backup describes the result as **crash-consistent across every volume**: all the snapshots are taken at the same moment, so you don't stop the instance or coordinate the volumes yourself. Each snapshot in the set is an ordinary snapshot afterwards. If **any one** fails, the others in the set enter the `error` state. The limit is **128 volumes** per instance (root plus 127 data volumes), and you can exclude the root volume or specific data volumes.

## Restoring: lazy loading and how to avoid it

A new volume created from a snapshot is usable immediately, but its blocks still sit in S3. EBS pulls each block down the first time something reads it. The docs call this **volume initialization**. Until it finishes, the volume has **higher I/O latency and lower performance**. An empty new volume has no such penalty.

There are three ways around lazy loading:

| Option | How it works | Cost model |
|---|---|---|
| **Manual initialization** | Read every block once, e.g. `dd` or `fio` over the device | Free, but time is unpredictable |
| **Fast Snapshot Restore (FSR)** | Enable it on a **specific snapshot in specific AZs**. Volumes created there are **fully initialized at creation** | Billed per snapshot, per AZ, for every minute it is enabled (minimum 1 hour) |
| **Provisioned Rate for Volume Initialization** | Set a rate of **100–300 MiB/s** when you create the volume. EBS downloads the blocks at that rate, so completion time is predictable | Per GiB of snapshot data |

FSR facts to know:

- At most **5 snapshots per Region** can have FSR enabled.
- The snapshot must be **16 TiB or smaller**.
- FSR is **not inherited**. A copy of an FSR snapshot, or a new snapshot of an FSR-restored volume, starts without it.
- AWS's own example price is **$0.75 per snapshot-AZ-hour**, so one snapshot in one AZ for 30 days costs $540. Prices vary by Region.

**On the exam**, "restored volumes must deliver full performance immediately" means **FSR**. **As of 2026**, there is also the provisioned initialization rate (announced **May 2025**). If you set both, EBS uses the rate instead of FSR.

## Encryption: the mechanism

EBS encryption uses **AES-256** with a key hierarchy managed by **AWS KMS**. This is the same envelope pattern used by S3 SSE-KMS (see [[aws-014-s3-encryption-kms|S3 Encryption & KMS]]).

```mermaid
sequenceDiagram
    participant EC2 as EC2 host
    participant KMS as AWS KMS
    participant EBS as EBS metadata
    EC2->>KMS: GenerateDataKeyWithoutPlaintext under the KMS key
    KMS-->>EBS: encrypted data key stored with the volume
    Note over EC2,EBS: later, the volume is attached
    EC2->>KMS: CreateGrant, then Decrypt the data key
    KMS-->>EC2: plaintext data key
    Note over EC2: Nitro hardware encrypts all disk I/O
```

1. Each volume has a **data key**. EBS stores it only in **encrypted** form, wrapped by a KMS key. That KMS key is either the AWS managed `aws/ebs` key or your **customer managed key**.
2. On attach, EC2 asks KMS to decrypt the data key. The plaintext key lives in the **Nitro hardware's memory** for as long as the volume is attached.
3. The host encrypts and decrypts every block. An encrypted volume therefore protects:
   - the data at rest;
   - the data moving between the volume and the instance;
   - every snapshot taken from it;
   - every volume created from those snapshots.

Two consequences follow:

- **Disabling the KMS key does not stop a running instance's I/O**, because the host already holds the plaintext data key. The next **attach** fails, though, until the key is usable again.
- **Encryption is one-way.** You can't remove encryption from a volume or snapshot. You can't encrypt an existing unencrypted volume in place, and you can't change a volume's KMS key. The way out is always through a copy:

```bash
# Encrypt an unencrypted volume (outputs illustrative)
aws ec2 create-snapshot --volume-id vol-0plain --description "pre-encrypt"
# -> snap-0plain
aws ec2 copy-snapshot --source-region us-east-1 --source-snapshot-id snap-0plain \
  --encrypted --kms-key-id alias/app-cmk
# -> snap-0enc (a full, non-incremental copy, because the key changed)
aws ec2 create-volume --snapshot-id snap-0enc --availability-zone us-east-1a --volume-type gp3
# then stop the instance, detach the old volume, attach the new one
```

**Encryption by default** is a **per-Region account setting**. Once it is on, every new volume and snapshot copy in that Region is encrypted, and you can't opt individual volumes out. It has **no effect on existing** unencrypted volumes or snapshots.

### Sharing snapshots, and Block Public Access

An **unencrypted** snapshot has three possible audiences. Only you (the default), **specific accounts** you name (private sharing, through the snapshot's `createVolumePermission`), or **everyone**. A public snapshot lets any AWS account create a volume from it and read **all** the data on it. AWS says to share only with people you trust with the whole snapshot.

To stop an accidental public share, turn on **block public access for snapshots**. It is a **per-Region** setting for the whole account, and it applies to administrators too. It has two modes:

- **Block new sharing**: nobody can make a snapshot public from now on, but snapshots that are already public stay public.
- **Block all sharing**: new public sharing is refused, and snapshots that are already public are **treated as private**. Their attribute still says "public", so switching the mode back makes them reachable again.

Either mode leaves **private sharing with named accounts** working. It does **not** cover public **AMIs**, which have their own block public access setting (see [[aws-033-amis|AMIs]]).

### Sharing encrypted snapshots

- You can't make an encrypted snapshot **public**. You can share it with **specific accounts**.
- The other account also needs permission to use the **KMS key**.
- The `aws/ebs` key policy can't be edited to admit another account.

**On the exam**, a snapshot encrypted with `aws/ebs` can't be shared. The answer is to **copy it, re-encrypting with a customer managed key**, then share both the copy and that key.

**As of 2026**, the EBS docs add **associated KMS keys**. You attach an extra customer managed key to the snapshot and share that key, without re-encrypting the snapshot. The other account then **copies** the snapshot using the associated key; it works from its own copy, not the shared original. Choose the copy-and-re-encrypt answer if the question offers it.

## Keeping snapshots cheap and safe

- **Amazon Data Lifecycle Manager (DLM)** or **AWS Backup** schedule snapshot creation, retention and cross-Region copies (see [[aws-061-aws-backup|AWS Backup]]).
- **Snapshots Archive tier**: up to **75% lower** storage cost for snapshots you keep **90 days or longer** and rarely touch.
  - An archived snapshot is converted to a **full** snapshot.
  - The **minimum archive period is 90 days**. If you delete it earlier, you are billed for the remaining days.
  - Restoring it to the standard tier takes **up to 72 hours**.
  - An archived snapshot can't create a volume, be shared or be copied until you restore it.
  - Use it for monthly or yearly snapshots, never daily ones.
- **Recycle Bin**: retention rules keep deleted snapshots recoverable for a set period.
- **Snapshot lock** (WORM):
  - while a snapshot is locked, **no user can delete it**, regardless of IAM permissions;
  - in **governance** mode, users with the right permissions can unlock it;
  - in **compliance** mode, once the optional cooling-off period ends, nobody can unlock it or shorten the lock. Only closing the account deletes the snapshot early.

## When to use what

- **Move a volume to another AZ**: snapshot, then create a volume in the target AZ.
- **Move a volume to another Region**: copy the snapshot first.
- **Golden restore volumes for many instances that must be fast from the first second**: FSR on that one snapshot, in the AZs you launch in.
- **A one-off restore where you can wait**: initialize the volume manually.

## Exam tips & traps

- **Stem keywords:**
  - "move EBS to another AZ or Region" → **snapshot** (plus copy for another Region);
  - "full performance immediately after restore" → **Fast Snapshot Restore**;
  - "all new volumes must be encrypted" → **EBS encryption by default**, set per Region.
- **Classic wrong answer:** "enable encryption on the existing volume." It can't be done. Go snapshot → encrypted copy or encrypted volume → swap the volume.
- **Classic wrong answer:** "share the snapshot encrypted with `aws/ebs`." On the exam, re-encrypt a copy with a **customer managed key** and grant the other account in the key policy. Encrypted snapshots can **never** be public.
- **"Prevent anyone from making our EBS snapshots public"** → **block public access for snapshots**, enabled in each Region. The unencrypted snapshots can be public, the encrypted ones never can.
- **"App with several data volumes needs a consistent backup"** → a **multi-volume snapshot** (or AWS Backup's EBS backup), not separate calls per volume.
- **Snapshots are Regional.** They are stored across all AZs in a Region, but you need **copy-snapshot** to reach another Region.
- **Deleting an older snapshot** never breaks newer ones, because referenced blocks are kept.
- **Numbers to memorise:**
  - FSR: **5** snapshots per Region, snapshot ≤ **16 TiB**, billed per snapshot-AZ.
  - Archive: up to **75%** cheaper, **90-day** minimum, restore up to **72 h**.
  - Provisioned initialization rate: **100–300 MiB/s**.
