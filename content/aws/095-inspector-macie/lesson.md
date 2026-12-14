---
id: aws-095-inspector-macie
domain: aws
title: "Amazon Inspector & Amazon Macie"
order: 95
section: "Security, Deployment & Operations"
sources:
  - https://docs.aws.amazon.com/inspector/latest/user/what-is-inspector.html
  - https://docs.aws.amazon.com/inspector/latest/user/scanning-ec2.html
  - https://docs.aws.amazon.com/inspector/latest/user/scanning-lambda.html
  - https://docs.aws.amazon.com/inspector/latest/user/scanning-ecr.html
  - https://docs.aws.amazon.com/inspector/latest/user/findings-types.html
  - https://docs.aws.amazon.com/inspector/latest/user/findings-managing-automating-responses.html
  - https://aws.amazon.com/inspector/faqs/
  - https://docs.aws.amazon.com/macie/latest/user/what-is-macie.html
  - https://docs.aws.amazon.com/macie/latest/user/findings-types.html
  - https://docs.aws.amazon.com/macie/latest/user/discovery-asdd.html
  - https://docs.aws.amazon.com/macie/latest/user/discovery-jobs.html
  - https://docs.aws.amazon.com/macie/latest/user/custom-data-identifiers.html
  - https://docs.aws.amazon.com/macie/latest/user/allow-lists.html
  - https://docs.aws.amazon.com/macie/latest/user/discovery-supported-encryption-types.html
  - https://docs.aws.amazon.com/macie/latest/user/discovery-supported-storage.html
  - https://docs.aws.amazon.com/macie/latest/user/findings-monitor-events-eventbridge.html
preQuestions:
  - "An EC2 instance has no SSM Agent and you are not allowed to install one. Can Amazon Inspector still report a vulnerable OpenSSL package on it? If yes, how does it read the disk?"
  - "A bucket's objects are encrypted with SSE-KMS using a customer managed key. You run a Macie discovery job on the bucket. Does Macie find the credit card numbers inside those objects?"
---

# Amazon Inspector & Amazon Macie

## The problem: two different "what is wrong here?" questions

1. **"Is my software vulnerable?"** Somewhere in your fleet an EC2 instance runs an old OpenSSL, a container image bundles a library with a published **CVE** (Common Vulnerabilities and Exposures, a public ID for a known flaw), or a Lambda function depends on a bad npm package. You need continuous comparison of installed software against vulnerability databases.
2. **"Where is my sensitive data, and is it exposed?"** Somewhere in hundreds of S3 buckets sit CSV exports with passport numbers, or a backup with private keys.

**Amazon Inspector** answers the first question. **Amazon Macie** answers the second, for S3 only. Neither one detects an *active attack*: that is [[aws-096-guardduty|GuardDuty]]. Neither one *fixes* anything: both emit findings that you route to automation.

## Inspector: how the scanning works

Inspector is a **vulnerability management** service. Once you activate it, it discovers eligible resources by itself and keeps rescanning them. You do not schedule scans. It covers three main resource types.

**EC2 instances, package vulnerabilities.** Inspector needs the instance's software inventory, and it has two ways to get it:

- **Agent-based**: the instance must be an **SSM managed instance**, which means the SSM Agent is running and an instance profile such as `AmazonSSMManagedInstanceCore` lets Systems Manager manage it. Inspector creates SSM associations that collect the package inventory. Scanning is continuous: installing a package, patching, or a newly published CVE triggers a rescan.
- **Agentless**: Inspector **snapshots every EBS volume** of the instance, tags each snapshot `InspectorScan`, reads the data through the EBS direct APIs, and then deletes the snapshots. No agent is needed, but the instance must be EBS-backed with a supported file system (ext3, ext4, xfs or ntfs), have fewer than 8 volumes and at most 1,200 GB in total.
- **Hybrid** scan mode combines them: agent-based where SSM manages the instance, agentless for the rest. In hybrid mode, agentless scans run every **24 hours**, and newly eligible instances are picked up every hour.

**EC2 instances, network reachability.** Separately, every **12 hours**, Inspector analyses the network configuration (security groups, NACLs, internet gateways, load balancers, ENIs) to find TCP and UDP ports reachable from the **VPC edges**: an internet gateway (including through an ALB or CLB), a VPC peering connection, or a VPN. It analyses configuration rather than sending packets, and covers EC2 only.

**ECR container images.** Turning on Inspector for ECR makes it the registry's **enhanced scanning** provider. The details, including how it differs from ECR basic scanning, are in [[aws-043-ecr|the ECR lesson]].

**Lambda functions and layers.** *Standard scanning* checks dependencies for CVEs. *Code scanning* also looks at your own code for issues such as injection flaws or hard-coded credentials, and requires standard scanning to be on. A function is eligible only if it was **invoked or updated in the last 90 days**, it is `$LATEST`, and it is **not encrypted with a customer managed KMS key**.

Each package finding carries an **Inspector score**. It starts from the NVD's CVSS base score and is adjusted for your environment. For example, a network-exploitable CVE scores lower on an instance with no open network path from the internet. When you fix the issue, Inspector notices and closes the finding by itself.

**On the exam vs 2026.** Older material describes **Inspector Classic**, where you built **assessment templates** and ran assessments on a schedule. Classic also needed the **Amazon Inspector agent** on each instance, so "install the Inspector agent" means Classic. Today Inspector uses the SSM Agent or agentless snapshots. Current Inspector scans continuously and adds ECR, Lambda, code repositories and CIS benchmark checks. If a question says "continuous" or "automatically rescans when a new CVE is published", the answer is the current Inspector.

## Macie: how sensitive data discovery works

Macie is a **data security service for Amazon S3 general purpose buckets**. Enabling it starts two separate activities.

**Bucket inventory and monitoring → policy findings.** Macie builds an inventory of your buckets and watches their security settings. A change *after* you enable Macie produces a **policy finding**, for example `Policy:IAMUser/S3BucketPublic`, `S3BlockPublicAccessDisabled`, `S3BucketSharedExternally` or `S3BucketReplicatedExternally`. Macie does not raise policy findings for settings that were already in place before you enabled it.

**Object analysis → sensitive data findings.** Macie opens objects and looks for sensitive data in two ways:

- **Automated sensitive data discovery** samples representative objects across the whole estate, every day, to estimate where sensitive data lives. It is broad and shallow.
- **Sensitive data discovery jobs** analyse the buckets you choose, at the sampling depth and object criteria you choose, **once or on a schedule**. They are narrow and deep.

Three kinds of criteria drive detection:

- **Managed data identifiers**: built-in machine learning and pattern matching for PII, financial data and credentials across many countries.
- **Custom data identifiers**: your **regex**, plus optional keywords that must appear near the match and a proximity rule. Use them for formats like an internal employee ID.
- **Allow lists**: text Macie must ignore, such as your public support phone number.

Results are findings such as `SensitiveData:S3Object/Personal`, `/Financial`, `/Credentials`, `/CustomIdentifier` or `/Multiple`.

**What Macie cannot read.** Macie uses its service-linked role to fetch and decrypt objects:

- **SSE-S3**, and SSE-KMS with the AWS managed key, decrypt automatically.
- **SSE-KMS or DSSE-KMS with a customer managed key** decrypts only if the **key policy allows Macie's role** to use the key.
- **SSE-C and client-side encryption** cannot be decrypted at all. Macie reports only metadata such as size and tags.
- Objects in unsupported storage classes, such as **Glacier Deep Archive** or **S3 Express One Zone**, are skipped as *unclassifiable*. Glacier Instant Retrieval is supported.

```mermaid
flowchart LR
    q{"What must you find?"} -->|"CVEs or open ports on compute"| insp["Amazon Inspector"]
    q -->|"PII or keys inside S3 objects"| mac["Amazon Macie"]
    q -->|"Active attack in progress"| gd["Amazon GuardDuty"]
    insp --> ec2["EC2: SSM agent or EBS snapshots"]
    insp --> img["ECR images and Lambda"]
    mac --> pol["Policy findings on buckets"]
    mac --> sd["Sensitive data findings on objects"]
    ec2 --> eb["EventBridge"]
    img --> eb
    pol --> eb
    sd --> eb
    eb --> act["Lambda, SNS, SSM Automation"]
```

## Consequences and trade-offs

- **Both are detectors, not fixers.** Inspector does not patch: you route its findings through **EventBridge** to Systems Manager (Patch Manager or an Automation runbook). Macie does not encrypt, move or delete objects: an EventBridge rule triggers a Lambda function that tags, quarantines or notifies.
- **Coverage depends on access.** Inspector's agent-based mode only covers SSM managed instances, which is why the agentless fallback exists. Macie only covers what its role can decrypt and what sits in a supported storage class.
- **Both are Regional and organisation-aware.** Each supports a **delegated administrator** in AWS Organizations that can enable the service for member accounts and see all findings.
- **Neighbours with overlapping words.** [[aws-013-s3-security|IAM Access Analyzer]] also reports buckets shared outside the account, and [[aws-094-aws-config|AWS Config]] rules can flag a public bucket. Only Macie looks *inside* objects.

## When to use which

| Question in the stem | Service |
|---|---|
| Continuously find CVEs on EC2, in ECR images, in Lambda dependencies | Inspector |
| Which EC2 ports are reachable from the internet, without sending traffic | Inspector network reachability |
| Discover PII, financial data or secret keys stored in S3 | Macie |
| Detect a custom identifier format in S3 objects | Macie custom data identifier |
| Detect crypto-mining or stolen credentials in use | GuardDuty, not these two |

Macie does not scan RDS, DynamoDB or EBS. Inspector does not find malware or attackers.

## Worked scenario: alert and patch automatically

A company wants critical and high Inspector findings to page the on-call team and trigger patching, and wants any S3 object containing credentials quarantined. Both services publish to the default EventBridge bus.

Inspector rule pattern (this is the pattern AWS's own tutorial uses):

```json
{
  "source": ["aws.inspector2"],
  "detail-type": ["Inspector2 Finding"],
  "detail": {
    "severity": ["HIGH", "CRITICAL"],
    "status": ["ACTIVE"]
  }
}
```

Targets: an SNS topic for the on-call team, and an SSM Automation runbook that runs Patch Manager on the affected instance. When the patch lands, the SSM inventory changes, Inspector rescans, and the finding closes itself.

Macie rule pattern (illustrative):

```json
{
  "source": ["aws.macie"],
  "detail-type": ["Macie Finding"],
  "detail": { "type": ["SensitiveData:S3Object/Credentials"] }
}
```

Target: a Lambda function that copies the object to a locked quarantine bucket, deletes the original and notifies the data owner. Inspector and Macie only *reported*: EventBridge and your code did the work. To see these findings next to GuardDuty's, across accounts and Regions, send them to **AWS Security Hub**, which is covered with [[aws-096-guardduty|GuardDuty]].

## Exam tips & traps

- **Stem keywords → Inspector:** "vulnerabilities", "CVE", "unpatched software", "continuously scan EC2, ECR images or Lambda", "network reachability". **→ Macie:** "PII", "sensitive data", "credit card numbers in S3", "custom data identifier".
- **Classic wrong answer:** GuardDuty for "find vulnerable packages" or "find PII". GuardDuty detects threats. It does not inventory software or classify data.
- **Trap:** "Inspector patches the instance" or "Macie encrypts the object". Both only report. The fix is EventBridge → SSM or Lambda.
- **Trap:** "Agent-based Inspector scanning works on any instance". It needs an **SSM managed instance**. Without SSM, the answer is **agentless scanning via EBS snapshots**.
- **Trap:** Macie on client-side or SSE-C encrypted objects finds nothing inside them. For a customer managed KMS key, **allow Macie's role in the key policy**.
- **Which service next:** "single place to see Inspector, Macie and GuardDuty findings across accounts" → **Security Hub**.
- **Exam era:** "create an assessment template and schedule a run" describes Inspector Classic. Current Inspector needs no scheduling.
- Numbers: network reachability every **12 h**. Agentless (hybrid) every **24 h**. Lambda eligible if invoked or updated in the last **90 days**. Macie free trial **30 days**.
