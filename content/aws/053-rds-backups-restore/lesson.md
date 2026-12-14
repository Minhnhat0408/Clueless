---
id: aws-053-rds-backups-restore
domain: aws
title: "RDS Backups, Snapshots & Restore"
order: 53
section: "Relational Database Service (RDS)"
sources:
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_WorkingWithAutomatedBackups.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_WorkingWithAutomatedBackups.BackupRetention.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/APIReference/API_CreateDBInstance.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_CreateSnapshot.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_PIT.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_RestoreFromSnapshot.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_DeleteInstance.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_ShareSnapshot.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/share-encrypted-snapshot.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_ReplicateBackups.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/CHAP_Limits.html
  - https://docs.aws.amazon.com/aws-backup/latest/devguide/API_Lifecycle.html
  - https://docs.aws.amazon.com/aws-backup/latest/devguide/backup-feature-availability.html
preQuestions:
  - "You restore yesterday's RDS snapshot to recover a dropped table. When the restore finishes, is your existing production instance now rolled back, or does something else appear?"
  - "An auditor wants RDS backups kept for 7 years. You set the automated backup retention period to 2,555 days. What happens?"
---
# RDS Backups, Snapshots & Restore

## The problem

[[aws-052-rds-multi-az|Multi-AZ]] keeps a database running when hardware or an AZ fails. But it copies **every** change to the standby, including the `DROP TABLE` someone ran by mistake ([[aws-002-ha-ft-dr|HA is not DR]]). To undo mistakes, survive corruption, keep data for auditors or rebuild elsewhere, you need **backups**: copies of the data at earlier points in time.

RDS gives you two backup mechanisms that work very differently, and a restore model that surprises people.

## The mechanism

Both mechanisms produce the same kind of object: a **storage volume snapshot of the whole DB instance**, covering all of its databases, not just one. Both are stored in **Amazon S3 that AWS manages** (you never see the bucket). The first snapshot is a full copy, and later ones are **incremental**: they store only the data changed since the previous snapshot.

```mermaid
flowchart LR
    db["DB instance"] -->|"daily, in backup window"| snap["Automated snapshot"]
    db -->|"every 5 minutes"| logs["Transaction logs"]
    db -->|"whenever you ask"| man["Manual snapshot"]
    snap --> s3["AWS-managed S3"]
    logs --> s3
    man --> s3
    s3 -->|"restore"| new["NEW DB instance<br/>new endpoint"]
```

### Automated backups

- **When:** RDS takes a daily snapshot during the **backup window**. You can set the window yourself (UTC, at least 30 minutes, not overlapping the maintenance window). By default it is a random 30-minute window from an 8-hour block per Region.
- **Logs:** RDS also uploads the **transaction logs** to S3 **every 5 minutes**. Snapshot plus logs is what allows **point-in-time restore (PITR)**: RDS restores the latest snapshot before your chosen moment, then replays logs up to that second. The newest restorable moment is `LatestRestorableTime`, usually within the last 5 minutes.
- **Retention:** **0 to 35 days**. Setting **0 disables** automated backups, and with them PITR.
  - Default: **7 days** if you create the instance in the console, **1 day** if you create it with the API or CLI without setting it.
  - Changing retention from 0 to non-zero, or from non-zero to 0, causes an **outage**.
  - You **can't set it to 0** while the instance has read replicas.
  - A Multi-AZ DB cluster allows 1–35 days, so its automated backups can't be disabled.
- **Conditions:** backups run only while the instance is `available`. A `storage_full` instance doesn't get backed up. While an instance is **stopped**, no backups are taken and the stopped time doesn't count toward retention.
- **Deletion:** when you delete the instance, automated backups are **deleted with it**, unless you tick **Retain automated backups**. In that case they are kept for the retention period.

### Manual snapshots

- **When:** you take them whenever you like, with the console, `create-db-snapshot` or the API.
- **Retention:** they are **not subject to the retention period** and **never expire**. They survive deletion of the instance.
- **Final snapshot:** when you delete an instance, you can take a **final snapshot**. It is a manual snapshot.
- **Quota:** **100 manual DB instance snapshots per Region** by default, adjustable. AWS Backup recovery points don't count toward it.
- **Long-term archive:** for very long-term archives of MariaDB, MySQL and PostgreSQL data, AWS recommends **exporting snapshot data to S3**. A snapshot of an engine major version that RDS no longer supports can't be restored to that version.

**I/O impact.** On a **Single-AZ** instance, a snapshot causes a brief **I/O suspension**, from a few seconds to a few minutes. On a **Multi-AZ DB instance** running MariaDB, MySQL, Oracle or PostgreSQL, the snapshot is taken from the standby, so the primary doesn't pause.

### Restore always creates a new instance

You can **never restore into an existing instance**. Every restore, from a snapshot or to a point in time, creates a **new DB instance with a new identifier and endpoint**. The original stays untouched.

What you get:

- **Groups.** The new instance gets the **default parameter group and option group**, unless you specify custom ones in the CLI or API call, or change them after a console restore.
- **Storage size.** You can't make storage **smaller** than the source. An increase must be at least 10%.
- **Performance after restore.** The instance is usable as soon as it is `available`, but its volumes are still loading from S3. As of the 2026 docs, AWS describes two behaviours:
  - **Snapshot restore** uses **lazy loading**. A block is fetched from S3 the first time it is read, so first touches are slow. Running a full-table scan warms the tables you need.
  - **PITR** (and creating read replicas, and Multi-AZ conversion) **initialises the volumes in the background**, at up to 4 TiB per hour for gp3 and io2 Block Express. Performance is reduced until that finishes.

Either way, the **RTO** is the restore time **plus** the time to repoint the application.

### Copying and sharing

- **Copy:** you can copy automated or manual snapshots, within a Region or to another Region. A copy is a **manual** snapshot, so it no longer expires.
- **Share:** only **manual** snapshots can be shared, with up to **20 AWS accounts** or publicly (public only if unencrypted). To share an automated snapshot, copy it first.
- **Encrypted snapshots:**
  - They can't be made public.
  - A snapshot encrypted with the **default AWS managed key** (`aws/rds`) can't be shared. Copy it with a **customer managed key**, and grant the other account use of that key.
  - The recipient must **copy** the shared encrypted snapshot before restoring from it.
- **Cross-Region automated backup replication** copies snapshots **and** transaction logs to another Region, so you can do PITR there. It isn't supported for Multi-AZ DB clusters. For central policy across services, see [[aws-061-aws-backup|AWS Backup]].

## Consequences and trade-offs

- **Automated backups are for recent mistakes.** They give second-level PITR, but only within 35 days.
- **Manual snapshots are for milestones and long retention.** They are point-in-time only at the moment you took them, and you manage their lifecycle and cost.
- **Backup storage costs.** You get free backup storage equal to **100%** of your provisioned database storage per Region. Beyond that, and for snapshots kept after deleting an instance, you pay per GB-month.
- **A restore is a migration.** Because you get a new endpoint, applications need a config change, or a DNS name such as a Route 53 record that you repoint.

## When to use which

| Need | Use |
|---|---|
| Undo a bad change from earlier today | PITR from automated backups |
| Keep backups beyond 35 days or for years | Manual snapshots, AWS Backup, or export to S3 |
| Backups must outlive the instance | Final snapshot, or Retain automated backups |
| Give another account a copy | Share a manual snapshot (customer managed key if encrypted) |
| PITR in a DR Region | Cross-Region automated backup replication |

## Worked scenario: undoing a bad migration

At 14:07 UTC a migration drops a column in `shop-db`. Retention is 7 days, and `LatestRestorableTime` is 14:31.

```bash
aws rds restore-db-instance-to-point-in-time \
  --source-db-instance-identifier shop-db \
  --target-db-instance-identifier shop-db-1406 \
  --restore-time 2026-12-14T14:06:00Z \
  --db-parameter-group-name shop-mysql8 \
  --db-subnet-group-name shop-db \
  --vpc-security-group-ids sg-db
```

1. RDS picks the last automated snapshot before 14:06 and replays the logs up to 14:06:00.
2. A new instance, `shop-db-1406`, appears with its own endpoint. The custom parameter group is passed explicitly, so it doesn't fall back to the default.
3. The team either copies the lost column's data back into `shop-db`, or points the app at `shop-db-1406` and accepts losing the writes made after 14:06.
4. Before the next migration they take a manual snapshot: `aws rds create-db-snapshot --db-instance-identifier shop-db --db-snapshot-identifier pre-migration-0215`.

## Exam tips & traps

- **"Restore to 10:42:17 yesterday"** → **PITR**. It creates a **new** instance, so repoint the app.
- **"Keep backups for 7 years"** → automated backups max out at **35 days**. Use manual snapshots, AWS Backup or export to S3.
- **"Share a database copy with another account"** → share a **manual** snapshot. If it's encrypted with `aws/rds`, re-encrypt with a customer managed key first.
- **"Backups must survive deleting the database"** → final snapshot or Retain automated backups. Automated backups are deleted with the instance by default.
- **Trap: "Restore overwrites the existing instance."** It never does.
- **Trap: "The restored instance keeps my custom parameter group."** It gets the defaults unless you specify them.
- **Numbers:** retention **0–35** days (console default **7**, API default **1**) · logs every **5 min** · **100** manual snapshots per Region · share with **20** accounts.
