---
id: aws-061-aws-backup
domain: aws
title: "AWS Backup"
order: 61
section: "Network Storage & Data Lifecycle"
sources:
  - https://docs.aws.amazon.com/aws-backup/latest/devguide/whatisbackup.html
  - https://docs.aws.amazon.com/aws-backup/latest/devguide/creating-a-backup-plan.html
  - https://docs.aws.amazon.com/aws-backup/latest/devguide/point-in-time-recovery.html
  - https://docs.aws.amazon.com/aws-backup/latest/devguide/vault-lock.html
  - https://docs.aws.amazon.com/aws-backup/latest/devguide/API_Lifecycle.html
  - https://docs.aws.amazon.com/aws-backup/latest/devguide/recov-point-create-a-copy.html
  - https://docs.aws.amazon.com/aws-backup/latest/devguide/manage-cross-account.html
  - https://docs.aws.amazon.com/aws-backup/latest/devguide/logicallyairgappedvault.html
  - https://docs.aws.amazon.com/aws-backup/latest/devguide/backup-feature-availability.html
preQuestions:
  - "An attacker gets the root user of your production account and tries to delete every backup. Which AWS Backup setting could make that delete fail, even for root?"
  - "You set an AWS Backup rule to keep continuous backups (point-in-time recovery) for 35 days and move them to cold storage after 7 days to save money. What happens?"
---
# AWS Backup

## The problem

A typical AWS account backs up five services in five different ways: EBS snapshots from a Lambda script, RDS automated backups, DynamoDB on-demand backups, EFS backups and S3 versioning. Each has its own schedule, retention setting, console page and IAM permissions. An auditor then asks three questions: "Is **every** production resource backed up? Are copies kept in another Region? Can an admin with stolen credentials delete them?" With per-service scripts there is no single place to answer any of them.

**AWS Backup** is a managed, policy-based service that runs backups for many AWS services from one place, stores them in protected containers, and reports on compliance. It covers EC2/EBS, S3, RDS, Aurora, DynamoDB, EFS, all four FSx types, DocumentDB, Neptune, Redshift, Storage Gateway volumes and more, and through an on-premises appliance it covers VMware VMs and other self-managed workloads.

## The mechanism

AWS Backup has four building blocks.

1. **Backup plan.** A named policy made of one or more **backup rules**. Each rule sets:
   - **Schedule:** hourly, daily, weekly, monthly or a cron expression.
   - **Backup window:** in the console it starts at 00:30 local time, must **start within 8 hours** and **complete within 7 days** by default.
   - **Lifecycle:** when to move to **cold storage** and when to **delete**.
   - **Target vault**, plus optional **copy** actions to another Region or account.
   - Optionally, **continuous backup** for point-in-time recovery.
2. **Resource assignment.** Which resources the plan protects: by **tag** (for example `backup=daily`), by resource ID or by resource type. Tag-based assignment is the important one. A new database that gets the right tag is protected the next time the plan runs, with no extra step.
3. **Backup vault.** The container that holds backups. Each vault is encrypted with a **KMS key** and has a resource-based **access policy** (for example, deny `backup:DeleteRecoveryPoint` to everyone except a break-glass role).
4. **Recovery point.** One backup of one resource at one time. Restoring creates a **new** resource from it.

```mermaid
flowchart LR
    org["Organizations<br/>backup policy"] -.->|"creates plan in each account"| plan["Backup plan<br/>rules: schedule, window, lifecycle, copy"]
    plan -->|"assign by tag backup=daily"| res["EBS, RDS, DynamoDB,<br/>EFS, FSx, S3"]
    res -->|"backup job"| vault["Backup vault<br/>KMS key, access policy, Vault Lock"]
    vault -->|"copy action"| dr["Vault in another<br/>Region or account"]
    vault -->|"restore job"| newres["New restored resource"]
```

**Incremental storage.** For supported types, the first backup is a full copy and later ones store only changes.

**Full AWS Backup management.** For eligible resource types, AWS Backup encrypts the backup with the **vault's KMS key**, independent of the source resource's key. It also gives backups backup-specific ARNs for access policies and bills them under Backup.

**Scope.** AWS Backup only governs backups that **it** creates. A snapshot someone takes by hand in the EC2 console is not covered by its plans, vault policies or Vault Lock.

### Snapshot vs continuous backups

- **Snapshot (periodic) backups** can run as often as **every hour** and be kept for up to **100 years**.
- **Continuous backups** (for RDS, Aurora, S3 and SAP HANA on EC2) take a full backup and then stream transaction logs. You can restore to **any second** within a window of up to **35 days**. Each resource can have only **one** continuous backup.

### Cold storage and its 90-day rule

Supported resource types can move to cold storage, which is cheaper per GB for long retention. A recovery point must then stay in cold storage for at least **90 days**, so the delete-after setting must be at least 90 days later than the move-to-cold setting. This is why **continuous backups cannot go to cold storage**: their 35-day maximum can never satisfy a 90-day minimum. Backups already in cold storage also **cannot be copied**.

### Cross-Region and cross-account

A rule's **copy action** sends each recovery point to a vault in another Region (regional disaster recovery) and/or another account (protection against a compromised account). Cross-account management needs the accounts to be in the **same AWS Organization**. At scale, **Organizations backup policies** push plans into every account in an OU ([[aws-008-organizations-scps-rcps|Organizations]]). A common pattern is "fan-in": every workload account copies into a central, locked-down backup account.

### Vault Lock: write once, read many

**Vault Lock** makes a vault **WORM** (write once, read many). Nobody can delete a recovery point early or shorten its retention.

| | Governance mode | Compliance mode |
|---|---|---|
| Who can remove the lock | users with enough IAM permissions | **nobody** after the grace time: not admins, not root, not AWS |
| Grace time | none | you choose, **at least 72 hours** (3 days), at most 36,500 days |
| Purpose | limit changes to designated admins | regulatory retention (assessed for SEC 17a-4, CFTC, FINRA) |

During the grace time you can still change or remove a Compliance lock. That is your chance to fix a mistake. Optional **minimum and maximum retention** values (in days) make new backup or copy jobs that do not conform **fail**. Recovery points already in the vault keep their old lifecycle. Vault Lock itself is free, but locked backups cannot be deleted early, so a "keep forever" rule under Compliance mode means storage costs that never stop.

Do not confuse it with S3 Object Lock ([[aws-018-s3-versioning-object-lock|S3 Object Lock]]), which protects S3 objects, not backup vaults.

Newer than most of the exam question pool, AWS also offers a **logically air-gapped vault**. It is a special vault type that is always locked in Compliance mode, and it can be shared with other accounts (even outside your organization) for faster recovery after an account compromise. Exam questions written earlier use "Vault Lock in Compliance mode + cross-account copy" for the same goal.

### Audit and testing

- **Backup Audit Manager** checks resources against controls (for example "resources are in a plan", "vault is locked") and produces daily compliance reports.
- **Restore testing** runs scheduled test restores, so you know the backups actually work.

## Consequences and trade-offs

- **One policy, many services.** You give up some service-specific knobs in exchange for one place to set and prove retention.
- **AWS Backup vs native backups.** RDS automated backups still exist and still cap at 35 days ([[aws-053-rds-backups-restore|RDS backups]]). AWS Backup adds long retention, central policy, copies and locking on top. It does not replace the need to understand each service's restore behaviour.
- **Cost.** You pay for warm and cold backup storage, restores, restore tests, cross-Region transfer and Audit Manager. Compliance-mode mistakes cannot be undone after the grace time.

## When to use it, and when not

Use AWS Backup when you have several services to protect, have compliance or ransomware requirements, run many accounts, or need provable retention. A single dev database with default automated backups may not need it. It is also not a replication or high-availability tool: restores create new resources and take time. For RPOs in seconds use Multi-AZ, Aurora Global Database or EFS replication instead.

## Worked scenario: seven-year immutable retention

A fintech must keep monthly backups of RDS, DynamoDB and EFS for 7 years. They must be undeletable, even by an account admin, and a copy must exist in a second Region.

```json
{
  "BackupPlanName": "fin-7y",
  "Rules": [{
    "RuleName": "monthly",
    "TargetBackupVaultName": "fin-locked",
    "ScheduleExpression": "cron(0 3 1 * ? *)",
    "Lifecycle": { "MoveToColdStorageAfterDays": 30, "DeleteAfterDays": 2557 },
    "CopyActions": [{
      "DestinationBackupVaultArn": "arn:aws:backup:eu-west-1:111122223333:backup-vault:fin-dr",
      "Lifecycle": { "MoveToColdStorageAfterDays": 30, "DeleteAfterDays": 2557 }
    }]
  }]
}
```

Illustrative. Then:

1. Assign the plan to resources tagged `compliance=fin`.
2. Lock both vaults in **Compliance mode** with a 3-day grace time and a minimum retention of 2,557 days.
3. Check the plan in Audit Manager.

Cold storage after 30 days is valid because 2,557 − 30 is well over 90, but it only applies to resource types that support it. EFS and DynamoDB (with advanced features) move to cold; **RDS recovery points ignore the setting** and stay warm. After the grace time ends, no IAM policy and no root user can shorten those 7 years.

## Exam tips & traps

- **Stem keywords:** "centralize and automate backups across EBS, RDS, DynamoDB, EFS, FSx", "one policy", "tag-based" → **AWS Backup** plan + tag assignment. "All accounts in the organization" → **Organizations backup policies**.
- **"Nobody, not even root, can delete backups before N years"** → **Vault Lock, Compliance mode**. "Only designated admins can change retention" → **Governance mode** or a vault access policy.
- **Classic wrong answer:** Governance mode for "immutable". Users with IAM permissions can lift it.
- **Restore to any second** → continuous backups, at most **35 days**. Long retention needs snapshot backups (up to **100 years**).
- **Cold storage:** minimum **90 days** in cold. Continuous backups can't use it, and cold backups can't be copied.
- **DR copy:** a rule **copy action** to another Region/account. Cross-account requires the **same AWS Organization**.
- **Numbers:** Compliance grace time **≥ 72 h**; snapshot frequency up to **hourly**; window defaults **8 h start / 7 days complete**.
- **Trap:** "AWS Backup protects the snapshots I take manually". It only governs backups it creates.
