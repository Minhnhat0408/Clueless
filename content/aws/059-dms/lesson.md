---
id: aws-059-dms
domain: aws
title: "Database Migration Service (DMS)"
order: 59
section: "Relational Database Service (RDS)"
sources:
  - https://docs.aws.amazon.com/dms/latest/userguide/Welcome.html
  - https://docs.aws.amazon.com/dms/latest/userguide/CHAP_Introduction.Components.html
  - https://docs.aws.amazon.com/dms/latest/userguide/CHAP_ReplicationInstance.html
  - https://docs.aws.amazon.com/dms/latest/userguide/CHAP_Serverless.html
  - https://docs.aws.amazon.com/dms/latest/userguide/CHAP_BestPractices.html
  - https://docs.aws.amazon.com/dms/latest/userguide/CHAP_Source.Oracle.html
  - https://docs.aws.amazon.com/SchemaConversionTool/latest/userguide/agents.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/AuroraMySQL.Migrating.RDSMySQL.Replica.html
  - https://docs.aws.amazon.com/snowball/latest/developer-guide/snowball-edge-availability-change.html
  - https://docs.aws.amazon.com/dms/latest/userguide/dms_fleet.advisor-end-of-support.html
preQuestions:
  - "You must move a 2 TB on-premises Oracle database that takes orders 24/7 to Aurora PostgreSQL, with only a few minutes of downtime. Can DMS alone do it? What runs first, and how does the database keep taking orders during the copy?"
  - "A DMS task finishes its full load. Will the target already have the source's secondary indexes, triggers and stored procedures?"
---
# Database Migration Service (DMS)

## The problem: moving a database that never stops

A database migration has two hard parts:

1. **The data is moving while you copy it.** A 2 TB dump takes hours to export, transfer and load. Unless you stop the application for all that time, the copy is out of date before it finishes.
2. **The engines may not match.** Oracle PL/SQL, SQL Server T-SQL and PostgreSQL disagree on data types, procedural code and syntax. A table definition can't just be replayed on a different engine.

**AWS Database Migration Service (DMS)** solves the first problem. It copies the data and then keeps the target in sync with the live source. A separate tool, **DMS Schema Conversion** or the **AWS Schema Conversion Tool (SCT)**, solves the second. Mixing up the two is one of the most common exam traps.

## The mechanism: instance, endpoints, task

DMS has three building blocks:

- **Replication instance:** a managed EC2 instance that runs the replication software. It comes with **50 or 100 GB** of storage, depending on the instance class, for logs and cached changes. It can be **Multi-AZ**: DMS keeps a **synchronous standby in another AZ**, which takes over if the primary fails. With **DMS Serverless**, you skip choosing an instance. You create a *replication configuration*, and DMS provisions and scales capacity automatically, with built-in high availability and pay-for-use billing.
- **Endpoints:** connection details for the **source** and the **target**, such as engine, host, port, credentials and SSL mode. Test both connections from the replication instance before running a task.
- **Replication task:** the job that ties them together. It sets the migration type, table mappings (which schemas and tables, plus renames) and settings such as LOB handling and data validation.

```mermaid
flowchart LR
  APP["Apps keep writing"] --> SRC["Source: on-prem Oracle"]
  SCT["Schema Conversion or SCT"] -.->|"1 convert and apply schema and code"| TGT
  SRC -->|"2 full load, then 3 CDC from transaction logs"| RI["Replication instance or DMS Serverless"]
  RI --> TGT["Target: Aurora PostgreSQL"]
```

![Source database to source endpoint, replication task inside a replication instance, target endpoint, target database](https://docs.aws.amazon.com/images/dms/latest/userguide/images/datarep-Welcome.png)
*Figure: DMS path: source endpoint, replication task on a replication instance, target endpoint. Source: [AWS DMS User Guide: What is AWS Database Migration Service?](https://docs.aws.amazon.com/dms/latest/userguide/Welcome.html)*

### The three migration types

| Type | What it does | Use when |
|---|---|---|
| **Full load** | Bulk-copies the existing data, creating tables if needed | You can afford an outage for the whole copy |
| **Full load + CDC** | Bulk copy while **capturing changes**, then applies them and keeps streaming | **Minimal downtime**: the usual answer |
| **CDC only** | Streams changes from a chosen start point | The bulk copy is done another way, such as native dump and restore on a same-engine migration |

**CDC (change data capture)** reads the source's **transaction logs through the engine's native API**, for example the binary log on MySQL or the redo and archive logs on Oracle. That is why the source needs logging configured for CDC, and why reading changes puts little load on its tables.

How **full load + CDC** behaves, step by step:

1. DMS records where it is in the source log, then bulk-copies the tables, several in parallel.
2. Meanwhile, writes keep arriving on the source, and DMS captures them.
3. When the full load ends, DMS applies the cached changes, then streams new ones as they happen. Eventually the target reaches a **steady state**, only seconds behind.
4. **Cut-over:** stop the application, let the last changes drain, check that the latency is near zero, and point the application at the target.

That answers the first pre-question: **DMS keeps the database taking orders during the copy**, and the downtime is only the cut-over.

While CDC runs, changes are held in memory buffers. If the target can't apply them fast enough, they **spill to the change cache on disk**, and the task's **target latency rises above its source latency**. That pattern tells you to tune the target side, not the source.

### What DMS does not do

DMS **creates tables and their primary keys** on the target if they don't exist. It does **not** migrate **secondary indexes, triggers, stored procedures, views** or other code. That answers the second pre-question: after a plain DMS full load, the target **lacks secondary indexes and code objects**. For a heterogeneous migration:

1. **Assess and convert** the schema and code with **DMS Schema Conversion**, which runs inside DMS, or **AWS SCT**, a desktop tool. Both report what they can't convert automatically.
2. **Apply** the converted schema to the target.
3. Run DMS to move the data.

For a **homogeneous** migration (MySQL to MySQL or Aurora MySQL, PostgreSQL to PostgreSQL), no conversion is needed. Native tools or DMS can create the schema.

### Security, sources and targets

- Data at rest on the replication instance is encrypted with **KMS**, and in-flight data can use **SSL**.
- **Sources:** most popular engines, running on premises, on EC2, on RDS or in other clouds.
- **Targets:** RDS, Aurora, **Redshift**, **DynamoDB**, **S3** and others. DMS supports fully heterogeneous migrations between the supported engines.
- **DMS Fleet Advisor** appears in older material as the tool that inventories on-premises database servers to plan a migration. As of 2026 it has reached **end of support** (20 May 2026, closed to new customers since 20 May 2025). AWS points to **Migration Evaluator** for inventory and assessment.

## Consequences and alternatives

- **DMS is a migration and replication tool, not a backup tool.** Backups are snapshots and AWS Backup.
- **For RDS for MySQL to Aurora MySQL**, AWS recommends a simpler route: create an **Aurora read replica** of the RDS instance, wait until the lag is 0, then promote it.
- **Very large databases over thin links:** in the exam-era design, SCT data-extraction agents write the data to an **AWS Snowball Edge** device, which is shipped to AWS and loaded into S3. Then DMS replicates the changes made since the extract. **As of 2026**, Snowball Edge is **no longer available to new customers**. AWS points them to DataSync for online transfer or Data Transfer Terminal for physical transfer ([[aws-088-snow-family|Snow family]]). On the exam, "tens of TB over a slow link" still expects the Snowball answer.

## Worked scenario: Oracle to Aurora PostgreSQL

An orders database runs on Oracle on premises, connected to the VPC over Direct Connect. The target is Aurora PostgreSQL ([[aws-056-aurora-architecture-serverless|Aurora]]).

1. **Schema:** run DMS Schema Conversion. Most tables and views convert. Three PL/SQL packages are flagged for manual rewriting. Apply the result to Aurora, but **defer** secondary indexes and foreign keys, and keep triggers off, so the bulk load runs faster.
2. **Source prep:** enable supplemental logging on Oracle, which CDC needs.
3. **Infrastructure:** a Multi-AZ replication instance in private subnets, plus a source endpoint (Oracle) and a target endpoint (Aurora). Test both connections.
4. **Task:** full load + CDC (data validation is enabled in the task settings, not shown):

```bash
aws dms create-replication-task --replication-task-identifier orders-mig \
  --migration-type full-load-and-cdc \
  --source-endpoint-arn arn:aws:dms:eu-west-1:111122223333:endpoint:SRC \
  --target-endpoint-arn arn:aws:dms:eu-west-1:111122223333:endpoint:TGT \
  --replication-instance-arn arn:aws:dms:eu-west-1:111122223333:rep:RI \
  --table-mappings file://mappings.json
```

5. When the full load finishes, **pause the task before CDC applies changes**, create the deferred secondary indexes and foreign keys, then resume. Leave triggers off until just before cut-over. Watch `CDCLatencySource` and `CDCLatencyTarget` until both stay low.
6. **Cut-over** in a short window: stop the app, wait for the latency to reach about 0, check the validation results, enable triggers, and switch the connection string.

The ARNs are illustrative.

## Exam tips & traps

- **"Migrate with minimal downtime, the source stays operational"** → DMS **full load + CDC**.
- **"Oracle or SQL Server to Aurora or PostgreSQL"** → **Schema Conversion or SCT first, then DMS**. Trap: "DMS converts the stored procedures". It doesn't.
- **"MySQL to Aurora MySQL"** → DMS without SCT, or an Aurora read replica for an RDS MySQL source. Trap: adding SCT to a homogeneous migration.
- **"Continuous replication from an on-premises database into S3 or Redshift"** → DMS with **CDC**.
- **"The migration must survive a replication server failure"** → a **Multi-AZ** replication instance, or DMS Serverless.
- **"Don't want to size replication instances"** → **DMS Serverless**.
- Trap: DMS creates only **tables and primary keys**. Secondary indexes, triggers and procedures come from conversion tools or your own scripts.
- Numbers: replication instance storage **50 or 100 GB**. CDC reads the **transaction logs**, so the source must keep them long enough.
