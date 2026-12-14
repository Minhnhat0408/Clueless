---
id: aws-088-snow-family
domain: aws
title: "AWS Snow Family"
order: 88
section: "Hybrid Environments & Migration"
sources:
  - https://docs.aws.amazon.com/snowball/latest/developer-guide/whatisedge.html
  - https://docs.aws.amazon.com/snowball/latest/developer-guide/how-it-works.html
  - https://docs.aws.amazon.com/snowball/latest/developer-guide/device-differences.html
  - https://docs.aws.amazon.com/snowball/latest/developer-guide/snowball-edge-availability-change.html
  - https://docs.aws.amazon.com/snowball/latest/developer-guide/doc-history.html
  - https://aws.amazon.com/snowball/
  - https://aws.amazon.com/blogs/storage/aws-snow-device-updates/
preQuestions:
  - "You must move 200 TB into S3 over a 100 Mbps internet link that the office also uses for daily work. Roughly how long would the network transfer take: days, weeks or months?"
  - "In 2026, a brand-new AWS account tries to order a Snowball Edge device for a data centre migration. What happens?"
---
# AWS Snow Family

## The problem

A hospital wants 200 TB of imaging archives in Amazon S3. Its internet link is 100 Mbps, and clinicians use it all day. Do the arithmetic before you pick a tool:

- 200 TB = 200 × 10¹² bytes × 8 = **1.6 × 10¹⁵ bits**
- 1.6 × 10¹⁵ ÷ 10⁸ bits per second = **1.6 × 10⁷ seconds ≈ 185 days**, at 100% utilisation, 24/7

At a realistic 50% share of the link, that is about a year. A faster link takes time and money to provision. The classic answer is to **ship the disks instead of the bits**. The **AWS Snow Family** is a set of rugged, AWS-owned devices that AWS mails to you. You load them locally and send them back, and AWS imports the data.

## The mechanism

### Job types

You order a device by creating a **job** in the console or the job management API. There are three job types:

- **Import into S3**: you fill the device, and AWS loads the data into your S3 buckets.
- **Export from S3**: AWS fills the device from your buckets and ships it to you.
- **Local compute and storage**: you keep the device at the edge to run EC2-compatible instances and S3-compatible storage. Up to 16 devices can be clustered for this, with 3 as the minimum.

### An import job, step by step

```mermaid
flowchart LR
    a["Create import job<br/>pick target S3 bucket"] --> b["AWS ships device"]
    b --> c["Unlock with manifest<br/>and 29-character code"]
    c --> d["Copy data in<br/>through the S3 adapter"]
    d --> e["Ship device back to AWS"]
    e --> f["AWS imports into S3"]
    f --> g["Device erased<br/>NIST 800-88"]
```

1. **Unlocking.** You download an encrypted **manifest** and a **29-character unlock code**. The Snowball Edge client uses the code to decrypt the manifest and authenticate to the device. AWS recommends storing the code **separately** from the manifest, so a stolen laptop doesn't hold both halves.
2. **Loading.** You copy data through the device's **S3-compatible interface** with the AWS CLI or SDKs. Encryption is enforced on the device, so the data is protected at rest and in transit on the truck.
3. **Import.** AWS loads the data into the **S3 bucket** named in the job. Snow imports into S3 buckets. It does not write into Glacier vaults. To end up in Glacier Deep Archive, add a **lifecycle rule** on the bucket ([[aws-017-s3-lifecycle-replication|S3 lifecycle]]). The import fails if the bucket's policy blocks writes or if S3 Object Lock default retention is on.
4. **Erasure.** AWS wipes the device to the **NIST 800-88** media-sanitisation standard.

**Export** has one catch: objects in a Glacier storage class **can't be exported** until you restore them.

### The devices: exam era

| Device | Exam-era role | Key specs (current generation) |
|---|---|---|
| **Snowball Edge Storage Optimized** | bulk migration, tens to hundreds of TB | **210 TB** usable NVMe |
| **Snowball Edge Compute Optimized** | edge compute at disconnected sites (ships, mines, field) | up to **104 vCPUs, 416 GB** memory, **28 TB** NVMe |
| **Snowcone** | tiny, portable edge device | small and rugged |
| **Snowmobile** | a shipping-container truck for whole data-centre moves | the exam's "exabyte-scale" answer |

### The devices: as of 2026

The product line has been wound down in stages:

- **Nov 12, 2024:** AWS **discontinued Snowcone** and three older Snowball Edge models (the 80 TB Storage Optimized, the 52-vCPU Compute Optimized and the GPU Compute Optimized). No one could order them after that date.
- **Mar 2024:** the device's NFS **file interface** and **Tape Gateway on Snowball Edge** were deprecated.
- **Nov 7, 2025:** **Snowball Edge closed to new customers.** AWS states that it no longer offers **any** Snow Family device for new customers to order.
- **Dec 31, 2026:** AWS **ends support for Snowball devices** in commercial Regions. After that date the Snow console and Snowball resources are no longer accessible. By a February 2027 exam date this will already have happened.

AWS now points customers to these alternatives:

| Need | Exam answer | AWS recommendation as of 2026 |
|---|---|---|
| Large migration where bandwidth is OK | DataSync | **DataSync**, optionally over Direct Connect |
| Physical bulk transfer | Snowball Edge, or Snowmobile | **AWS Data Transfer Terminal** (you bring your own drives to an AWS facility and upload), or AWS Partner offline services |
| Compute at a disconnected edge site | Snowball Edge Compute Optimized | **AWS Outposts** racks or servers |

**On the exam**, Snow Family is still listed among the SAA-C03 services, and the question bank predates the shutdown. "Tens or hundreds of TB, a slow or shared link, a deadline of weeks" still expects **Snowball Edge**. Learn the decision logic, and treat the product as historical.

## Consequences and trade-offs

- **Latency is measured in days.** Shipping, loading and importing take a fixed chunk of calendar time whatever the data size. For a few TB on a decent link, online transfer wins.
- **It is a one-off copy.** Data keeps changing at the source while the device is in transit. A real migration is **bulk load by device, then sync the changes online** with DataSync ([[aws-089-datasync-transfer-family|DataSync]]), or with DMS CDC for databases ([[aws-059-dms|DMS]]).
- **Physical security is built in:** tamper-resistant devices, enforced encryption, a split manifest and unlock code, and erasure after the job.

## When to use it, and when not

On the exam, use Snow when the computed network transfer time blows the deadline, when the link is metered or shared, or when compute must run where there is no network. Don't use it for continuous sync, for small datasets, or when Direct Connect already gives enough bandwidth. In real life in 2026, a new customer can't order Snow at all.

## Worked scenario: network or device?

A company has 80 TB to move, a 1 Gbps link it can use at 70%, and a 30-day deadline.

- Effective rate: 0.7 × 10⁹ bits per second.
- 80 TB = 6.4 × 10¹⁴ bits.
- 6.4 × 10¹⁴ ÷ 7 × 10⁸ ≈ 914,000 seconds ≈ **10.6 days**.

The network wins: use **DataSync** with a bandwidth limit. Change the link to 100 Mbps at 70%, and the same transfer takes about **106 days**. Now offline transfer is the exam answer: Snowball Edge Storage Optimized, one 210 TB device. Then a DataSync task catches up the changes made since the device was loaded.

## Exam tips & traps

- **Stem keywords:** "slow / limited / expensive bandwidth", "would take months over the network", "petabytes", "no connectivity at the site" → **Snow Family**.
- **Do the maths:** bytes × 8 ÷ (bits per second × utilisation). If the result beats the deadline comfortably, choose online transfer.
- **Classic wrong answer:** "Snowball imports straight into a Glacier vault". It imports into **S3**. Use a **lifecycle rule** to reach Glacier classes.
- **Another wrong answer:** Snowball for **ongoing** replication. It is one-off. Ongoing sync is DataSync or Storage Gateway.
- **Edge compute without network** → Snowball Edge **Compute Optimized** on the exam, **Outposts** as of 2026.
- **2026 reality:** no Snow device for new customers since Nov 7, 2025, and support ends Dec 31, 2026. The alternatives are DataSync, Data Transfer Terminal and Outposts.
- **Numbers:** 210 TB per Storage Optimized device · 104 vCPUs / 416 GB on Compute Optimized · 29-character unlock code · 100 TB over 100 Mbps ≈ 93 days.
