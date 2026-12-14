---
id: aws-096-guardduty
domain: aws
title: "Amazon GuardDuty"
order: 96
section: "Security, Deployment & Operations"
sources:
  - https://docs.aws.amazon.com/guardduty/latest/ug/what-is-guardduty.html
  - https://docs.aws.amazon.com/guardduty/latest/ug/guardduty_data-sources.html
  - https://docs.aws.amazon.com/guardduty/latest/ug/guardduty_findings_eventbridge.html
  - https://docs.aws.amazon.com/guardduty/latest/ug/guardduty_findings-severity.html
  - https://docs.aws.amazon.com/guardduty/latest/ug/findings_suppression-rule.html
  - https://docs.aws.amazon.com/guardduty/latest/ug/guardduty_upload-lists.html
  - https://docs.aws.amazon.com/guardduty/latest/ug/guardduty_settingup.html
  - https://docs.aws.amazon.com/guardduty/latest/ug/guardduty_organizations.html
  - https://docs.aws.amazon.com/guardduty/latest/ug/guardduty-extended-threat-detection.html
  - https://docs.aws.amazon.com/guardduty/latest/ug/gdu-malware-protection-s3.html
  - https://docs.aws.amazon.com/guardduty/latest/ug/guardduty_finding-types-active.html
  - https://docs.aws.amazon.com/guardduty/latest/ug/guardduty-pricing.html
  - https://docs.aws.amazon.com/guardduty/latest/APIReference/API_CreateDetector.html
  - https://docs.aws.amazon.com/detective/latest/userguide/what-is-detective.html
  - https://docs.aws.amazon.com/securityhub/latest/userguide/what-are-securityhub-services.html
  - https://aws.amazon.com/about-aws/whats-new/2025/12/security-hub-near-real-time-risk-analytics/
  - https://docs.aws.amazon.com/securityhub/latest/userguide/what-is-securityhub-v2.html
  - https://docs.aws.amazon.com/securityhub/latest/userguide/what-is-securityhub.html
  - https://docs.aws.amazon.com/securityhub/latest/userguide/security-hub-region-aggregation.html
preQuestions:
  - "An account has no CloudTrail trail and no VPC Flow Logs configured. You enable GuardDuty. Can it detect an EC2 instance calling a known crypto-mining domain, and what would stop it from seeing that?"
  - "GuardDuty reports that an instance is communicating with a command-and-control server. Is that traffic blocked?"
---

# Amazon GuardDuty

## The problem: noticing an attack while it happens

A leaked access key is used from an IP address in another country. An instance starts mining cryptocurrency. A role's temporary credentials are suddenly used from outside AWS. None of these are *vulnerabilities* ([[aws-095-inspector-macie|Inspector]]'s job) or *misconfigurations* ([[aws-094-aws-config|Config]]'s job). They are **active threats**, and the evidence sits in logs: API calls, network flows, DNS lookups. Reading those logs yourself, around the clock, in every Region, against an up-to-date list of malicious IPs, is a full-time job.

**Amazon GuardDuty** is a managed **threat detection** service that does this reading for you. You turn it on, and it produces **findings**.

## The mechanism: what GuardDuty reads and how it decides

### Foundational data sources

When you enable GuardDuty in a Region, it immediately starts analysing three **foundational data sources**:

1. **CloudTrail management events**: control-plane API calls such as `RunInstances`, `CreateUser` and `PutBucketPolicy`.
2. **VPC Flow Logs** from EC2 instances: who talked to whom, on which port.
3. **Route 53 Resolver DNS query logs**: which domain names your instances looked up.

The key mechanism: GuardDuty consumes each of these as an **independent, duplicated stream**. You do **not** need a CloudTrail trail or Flow Logs configured, and GuardDuty never changes or exposes your own. If you want to keep flow logs yourself, you still configure [[aws-081-vpc-flow-logs|VPC Flow Logs]] separately.

One caveat matters for exam questions. GuardDuty sees DNS logs only when instances use the **AWS-provided DNS resolver**, which is the default. If instances send DNS to a third-party resolver (Google DNS, OpenDNS) or your own, that data source is gone, and domain-based detections such as crypto-mining lookups go blind.

### How findings are decided

GuardDuty combines:

- **Threat intelligence**: lists of known malicious IPs, domains and file hashes from AWS and partners;
- **Machine learning and anomaly detection**: a baseline of normal behaviour per account, so API calls from an unusual location or at unusual volume stand out.

A finding type reads like a sentence, in the format `ThreatPurpose:ResourceTypeAffected/ThreatFamilyName.DetectionMechanism!Artifact`:

- `CryptoCurrency:EC2/BitcoinTool.B!DNS`: an instance looked up a crypto-mining domain;
- `UnauthorizedAccess:IAMUser/InstanceCredentialExfiltration.OutsideAWS`: an instance role's credentials were used from outside AWS;
- `UnauthorizedAccess:EC2/SSHBruteForce` and `Recon:EC2/PortProbeUnprotectedPort`: attacks against exposed instances.

**Extended Threat Detection** goes one step further. It correlates individually weak signals across sources, resources and time into an **attack sequence** finding, such as `AttackSequence:IAM/CompromisedCredentials`. It is on automatically, at no extra cost.

### Protection plans

Optional plans extend GuardDuty beyond the foundational sources:

| Plan | What it watches |
|---|---|
| S3 Protection | CloudTrail **S3 data events**: exfiltration or destruction attempts |
| EKS Protection | Kubernetes **audit logs** |
| Runtime Monitoring | **OS-level events** on EC2, EKS and ECS including **Fargate**, via a security agent |
| Malware Protection for EC2 | Scans the **EBS volumes** of a suspicious instance |
| Malware Protection for S3 | Scans **newly uploaded objects**. It can be used without enabling GuardDuty itself |
| Malware Protection for AWS Backup | Scans **backup recovery points**, such as EBS and EC2 backups |
| RDS Protection | **Login activity** on Aurora and RDS |
| Lambda Protection | **Network activity** of Lambda functions |

When an account enables GuardDuty for the first time, it turns on S3, EKS, RDS and Lambda Protection and GuardDuty-initiated Malware Protection for EC2. Runtime Monitoring, on-demand malware scans, and Malware Protection for S3 and AWS Backup stay off until you enable them, and the **30-day free trial** applies per Region.

```mermaid
flowchart LR
    ct["CloudTrail management events"] --> gd["GuardDuty: threat intel plus ML"]
    fl["VPC Flow Logs"] --> gd
    dns["Route 53 Resolver DNS logs"] --> gd
    plans["Protection plans: S3, EKS, Runtime, Malware, RDS, Lambda"] --> gd
    gd --> f["Findings, kept 90 days"]
    f --> eb["EventBridge"]
    eb --> sfn["Step Functions or Lambda: isolate, revoke"]
    eb --> sns["SNS: page the team"]
    f --> det["Detective: investigate"]
```

## Consequences and trade-offs

- **Detect, never block.** GuardDuty sits outside the traffic path, so it cannot drop a packet. Blocking is done by security groups, NACLs, AWS WAF or Network Firewall, usually changed by automation triggered from the finding.
- **Findings live 90 days.** To keep them longer, export them to S3 or send them through EventBridge to a SIEM.
- **EventBridge timing.** New findings are published in near real time. Repeat occurrences of an existing finding are batched: **6 hours** by default, configurable to **15 minutes** or **1 hour**.
- **Noise control without losing data.** A **suppression rule** auto-archives matching *new* findings. GuardDuty still generates them, and they stay viewable for 90 days. Broad suppression also hides those findings from Extended Threat Detection's correlation.
- **Your own lists.** A **trusted list** of IPs or domains stops findings for them. A **threat list** always raises findings. If an entry is on both, the **trusted list wins**. In an organisation, only the administrator account manages lists.
- **Regional.** Each Region needs its own detector. AWS recommends enabling every Region, even unused ones, because attackers like to launch resources where you are not looking.
- **Multi-account.** The Organizations management account designates a **delegated GuardDuty administrator**, which can auto-enable GuardDuty and its plans for new member accounts and see all findings. An SCP that denies disabling GuardDuty keeps members from turning it off ([[aws-008-organizations-scps-rcps|SCPs]]).

**On the exam vs 2026.** Exam questions mostly know the three foundational sources, S3 Protection, EKS Protection, and severities Low, Medium and High. As of 2026 the docs also list Runtime Monitoring, Malware Protection for S3 and AWS Backup, RDS and Lambda Protection, Extended Threat Detection, and a **Critical** severity (9.0–10.0) used for attack sequences. The core answer pattern has not changed: GuardDuty detects, EventBridge routes, your automation responds.

## Collecting findings in one place: AWS Security Hub

GuardDuty, Inspector, Macie and Config rules each report in their own console, per account and per Region. **AWS Security Hub** is the aggregation layer. A **delegated administrator** account sees every member account's findings, and **cross-Region aggregation** collects findings from linked Regions into one **home Region**. Because Security Hub receives findings from GuardDuty, Inspector, Macie and IAM Access Analyzer, one dashboard and one EventBridge feed cover them all. It adds its own **posture checks** against standards such as AWS Foundational Security Best Practices, CIS and PCI DSS, and most of those checks need **AWS Config** recording enabled.

![Linked Regions send new and updated findings to the home Region, and updates flow back](https://docs.aws.amazon.com/images/securityhub/latest/userguide/images/security-hub-region-aggregation-diagram.png)
*Figure: Security Hub cross-Region aggregation. Source: [AWS Security Hub guide: Cross-Region aggregation](https://docs.aws.amazon.com/securityhub/latest/userguide/security-hub-region-aggregation.html)*

**On the exam**, "Security Hub" is that single pane of glass with compliance standards, and the stem says "centralize security findings across accounts". **As of 2026** (the new Security Hub became generally available in December 2025) the docs describe two services. **Security Hub CSPM** keeps the standards-based checks and the older single-pane role. The newer **Security Hub** correlates signals from CSPM, GuardDuty, Inspector and Macie into **exposure findings** in the OCSF format, with an attack path graph. AWS recommends enabling both ([what are Security Hub and Security Hub CSPM](https://docs.aws.amazon.com/securityhub/latest/userguide/what-are-securityhub-services.html)). Security Hub collects and prioritises findings. The detecting stays with GuardDuty, [[aws-095-inspector-macie|Inspector and Macie]].

## When to use it and when not

Use GuardDuty when the stem says *compromised*, *malicious IP*, *crypto-mining*, *unusual API calls*, *credential exfiltration*, or "detect threats with the least operational effort and no agents". Do not use it for software CVEs (Inspector), PII in S3 (Macie), configuration compliance (Config), or root-cause investigation, which is **Amazon Detective**: it builds a behaviour graph from up to a year of event data and links it to GuardDuty findings.

## Worked scenario: quarantine a mining instance

GuardDuty is enabled in all Regions of a production account. The team wants any high-or-worse EC2 finding to isolate the instance and preserve evidence within minutes.

1. Set repeat-finding updates to 15 minutes (illustrative CLI):

```bash
aws guardduty update-detector \
  --detector-id 12abc34d567e8fa901bc2d34eexample \
  --finding-publishing-frequency FIFTEEN_MINUTES
```

2. Create an EventBridge rule on the default bus. GuardDuty severity is numeric, so the pattern uses a numeric filter (illustrative):

```json
{
  "source": ["aws.guardduty"],
  "detail-type": ["GuardDuty Finding"],
  "detail": {
    "severity": [{ "numeric": [">=", 7] }],
    "resource": { "resourceType": ["Instance"] }
  }
}
```

3. The target is a Step Functions workflow that:
   - swaps the instance's security groups for a **quarantine group with no rules**;
   - snapshots its EBS volumes for forensics;
   - detaches the instance from its Auto Scaling group;
   - posts to an SNS topic ([[aws-069-eventbridge-step-functions|EventBridge and Step Functions]]).

A finding such as `CryptoCurrency:EC2/BitcoinTool.B!DNS` arrives, and the workflow isolates the instance in about a minute. GuardDuty itself changed nothing.

## Exam tips & traps

- **Stem keywords → GuardDuty:** "threat detection", "malicious IP", "compromised instance", "crypto-mining", "unusual API activity", "credentials used from outside AWS", "no agents, least operational overhead".
- **Classic wrong answer:** "enable VPC Flow Logs and CloudTrail first, then GuardDuty". GuardDuty reads **independent duplicate streams** and needs neither.
- **Trap:** "GuardDuty blocks the attacker". It only detects. Response is **EventBridge → Lambda / Step Functions / SNS**, changing SGs, NACLs or WAF.
- **Trap:** suppression rules stop findings from being generated. They only **auto-archive** them.
- **Trap:** DNS-based findings with a third-party resolver. GuardDuty only sees DNS through the **AWS resolver**.
- **Which service next:** "one dashboard for findings from GuardDuty, Inspector and Macie across accounts and Regions" → **Security Hub**. "investigate the root cause of a GuardDuty finding" → **Detective**. "Malware in uploaded S3 objects" → **GuardDuty Malware Protection for S3**.
- Numbers: findings kept **90 days**. Repeat-finding updates **6 h** default, or **15 min** or **1 h**. **30-day** free trial per Region. Trusted list beats threat list.
