---
id: aws-033-amis
domain: aws
title: "AMIs: Amazon Machine Images"
order: 33
section: "Elastic Compute Cloud (EC2)"
sources:
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/AMIs.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ComponentsAMIs.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/creating-an-ami-ebs.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/how-ami-copy-works.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/sharingamis-explicit.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/sharingamis-intro.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ami-lifecycle.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ami-deprecate.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/disable-an-ami.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/deregister-ami.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ami-deregistration-protection.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ec2-allowed-amis.html
  - https://aws.amazon.com/about-aws/whats-new/2025/06/amazon-ec2-delete-underlying-ebs-snapshots-deregistering-amis/
preQuestions:
  - "You build a perfect AMI in ap-northeast-1 and want to launch the same server in us-east-1 for disaster recovery. Can you launch it there with the same AMI ID?"
  - "You deregister an old AMI to save money. Do the running instances launched from it stop, and does your storage bill go down?"
---
# AMIs: Amazon Machine Images

## The problem

Building a server by hand takes hours: install the OS, patch it, add the runtime, the agents and the application. Repeat that for 50 servers and you get 50 slightly different machines. An Auto Scaling group can't wait hours for a new instance.

You need a **template** that every instance starts from, so that a new instance is identical and ready in minutes. On EC2 that template is the **Amazon Machine Image (AMI)**.

## The mechanism: what an AMI really is

An AMI is mostly **metadata that points at storage**. For the normal kind, an **EBS-backed AMI**, it holds three things:

1. **One or more EBS snapshots.** There is one per volume: the root volume with the OS and application, plus any data volumes. These are ordinary EBS snapshots (see [[aws-030-ebs-snapshots-encryption|EBS snapshots]]).
2. **A block device mapping.** This says which volumes to create at launch: for example `/dev/xvda` from `snap-root` and `/dev/sdf` from `snap-data`. It also lists any instance store volumes.
3. **Launch permissions.** These say who may launch it:
   - the **owner**, implicitly;
   - **explicit** AWS accounts, organizations or OUs;
   - **everyone**, for a **public** AMI.

```mermaid
flowchart LR
    I["Configured instance"] -->|"create-image"| SN["EBS snapshots<br/>root and data"]
    SN --> AMI["AMI in one Region<br/>mapping + permissions"]
    AMI -->|"launch x N"| L["New instances<br/>new volumes from snapshots"]
    AMI -->|"copy-image"| C["New AMI, new ID<br/>in another Region"]
```

Each AMI has an ID like `ami-0abc…`. It is tied to:

- **one Region**;
- an OS;
- a **CPU architecture**: an `arm64` image can't boot an x86 instance;
- a root device type;
- a virtualisation type. Current instance types all use **HVM**.

### Creating one from an instance

When you run **create image**, EC2 does the following:

1. By default it **reboots the instance**, so that the volumes are snapshotted at rest and the file system is consistent. You can choose **no-reboot**, but then AWS can't guarantee file-system integrity.
2. It **snapshots every attached EBS volume** and records the snapshots in the block device mapping.
3. It **registers** the AMI.

What is not captured:

- **Instance store volumes** in the mapping come up **new and empty**.
- The instance's **user data** isn't included either (see [[aws-031-connecting-to-ec2-imds|user data]]).

You pay for the **snapshots** while they exist. Large volumes can make AMI creation slow, so taking snapshots first helps, because the AMI's own snapshots are then incremental.

### EBS-backed vs instance store-backed

A legacy kind of AMI keeps its root template in S3 and boots onto **instance store** (see [[aws-029-instance-store-vs-ebs|instance store vs EBS]]). The docs contrast them:

| | EBS-backed | Instance store-backed |
|---|---|---|
| Boot time | usually **under 1 minute** | usually **under 5 minutes** |
| Can be **stopped** | yes | **no**: running or terminated only |
| Root data after terminate | deleted by default, but configurable | lost |

On the exam, the answer is almost always EBS-backed.

## Copying: how AMIs cross Regions

Because an AMI is Regional, you reach another Region by **copying** it.

- A copy is an **identical but distinct AMI with its own AMI ID**. Changing or deregistering the source doesn't affect it, and the reverse is also true.
- Each backing snapshot is copied. The first copy to a **new Region** (or a copy that encrypts or changes the KMS key) makes **full copies** of the snapshots; later copies of the AMI are **incremental**, which keeps repeated DR copies cheap.
- You can **encrypt during copy**, or switch to a different KMS key. Unencrypted → encrypted is how you encrypt an existing AMI.
- **Encrypted → unencrypted is never allowed.**
- To copy an AMI someone **shared** with you, the owner must also give you **read access to its backing snapshots** (and the KMS key, if it is encrypted). After the copy, you own the new AMI and pay for its storage.
- Tags aren't copied across accounts.
- A destination Region handles up to **300 concurrent AMI copy operations**.

A Region-specific setting baked inside the image travels with the copy. An endpoint URL or an S3 bucket name, for example, will still point back to the old Region.

![An AMI copied from one Region to two others, each copy launching its own EC2 instance](https://docs.aws.amazon.com/images/AWSEC2/latest/UserGuide/images/ami_copy.png)
*Figure: Copying an AMI between Regions creates a new AMI in each. Source: [EC2 User Guide: How AMI copy works](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/how-ami-copy-works.html)*

## Sharing

- **Only the owner** can share an AMI. Recipients can **launch** it, but they can't modify, share or delete it. They can, however, build their own AMI from an instance they launched.
- To **launch** from a shared AMI, recipients **don't** need the snapshots shared with them. To **copy** it, they do.
- **Billing**: you aren't billed when other accounts launch your AMI. They pay for their instances, and you keep paying for the snapshots.
- **Encrypted AMIs** can be shared only if their snapshots use a **customer managed KMS key**, and you must also let the other accounts use that key. You **can't share** an AMI whose snapshots are encrypted with the **default AWS managed key**. In that case, copy it and re-encrypt it with a customer managed key first.
- An AMI with **encrypted volumes** or **product codes** can't be made **public**. A public AMI gets an automatic **deprecation date 2 years** after creation.

## The lifecycle and the guard rails

| Action | Effect |
|---|---|
| **Deprecate** | The AMI is hidden from listings, but anyone with the ID can still launch it |
| **Disable** | Nobody can launch it until it is re-enabled |
| **Deregister** | The AMI is deleted. **Instances already running are untouched** |
| **Recycle Bin** | A matching retention rule lets you restore a deregistered AMI before the rule's period ends |

**On the exam vs 2026:**

- **On the exam**, deregistering leaves the **snapshots behind**. They keep costing money until you delete them yourself.
- **Since June 2025**, deregistration can **optionally delete the associated snapshots** in the same call. A snapshot still used by another AMI is kept. The default still keeps the snapshots.

**As of 2026**, there are also newer governance controls, which recent exam questions may mention:

- **Deregistration protection**: no user can deregister the AMI, whatever their IAM permissions. You can add an optional **24-hour cooldown** after turning protection off.
- **Block public access for AMIs**: a per-Region setting that stops new public sharing. It doesn't un-share AMIs that are already public.
- **Allowed AMIs**: a per-Region account setting that limits which AMIs are **visible and launchable**, for example only those from `amazon`, chosen accounts or images under a maximum age. It has an **audit mode**, and an AWS Organizations **declarative policy** can apply it across accounts.

**EC2 Image Builder** automates building, testing and distributing golden AMIs. **Amazon Data Lifecycle Manager** can create, copy, deprecate and deregister them on a schedule.

## Worked scenario: golden AMI for a DR Region

```bash
# 1. Bake: create an AMI from a configured instance (reboot for consistency)
aws ec2 create-image --instance-id i-0web --name web-2026-12-14
# -> ami-0tokyo (ap-northeast-1)

# 2. Copy to the DR Region, re-encrypting with a customer managed key there
aws ec2 copy-image --source-region ap-northeast-1 --source-image-id ami-0tokyo \
  --region us-east-1 --name web-2026-12-14 --encrypted --kms-key-id alias/dr-cmk
# -> ami-0virginia (a NEW ID; launch templates in us-east-1 must use it)

# 3. Later: retire the old image and its snapshots together
aws ec2 deregister-image --image-id ami-0old --delete-associated-snapshots
```

Outputs are illustrative. The launch template in each Region references that Region's own AMI ID (see [[aws-065-launch-templates-asg|launch templates]]).

## Exam tips & traps

- **Stem keywords:**
  - "launch the same server in another Region" → **copy the AMI** (it gets a new ID);
  - "instances take too long to boot because of installs" → a **golden AMI**;
  - "automate building and testing hardened images" → **EC2 Image Builder**.
- **Classic wrong answer:** "AMIs are global" or "the copy keeps the same ID". AMIs are Regional, and every copy gets a new ID.
- **Classic wrong answer:** "share the AMI encrypted with the default AWS managed key". Copy it with a **customer managed key**, share it, and grant the key.
- **Encryption** can be added during copy and never removed. **Encrypted AMIs can't be public.**
- **Deregistering:**
  - running instances are unaffected;
  - snapshots remain unless you ask for them to be deleted, which is newer behaviour;
  - **deprecated** AMIs are hidden but still launchable by ID, while **disabled** AMIs can't be launched.
- **Numbers to memorise:**
  - EBS-backed boot under **1 min** vs instance store-backed under **5 min**;
  - public AMIs deprecate after **2 years**;
  - **24-hour** deregistration-protection cooldown;
  - **300** concurrent copies per destination Region.
