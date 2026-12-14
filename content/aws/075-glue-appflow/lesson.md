---
id: aws-075-glue-appflow
domain: aws
title: "AWS Glue & Amazon AppFlow"
order: 75
section: "Serverless & Application Services"
sources:
  - https://docs.aws.amazon.com/glue/latest/dg/what-is-glue.html
  - https://docs.aws.amazon.com/glue/latest/dg/components-key-concepts.html
  - https://docs.aws.amazon.com/glue/latest/dg/add-crawler.html
  - https://docs.aws.amazon.com/glue/latest/dg/about-triggers.html
  - https://docs.aws.amazon.com/glue/latest/dg/monitor-continuations.html
  - https://docs.aws.amazon.com/glue/latest/dg/add-job.html
  - https://docs.aws.amazon.com/glue/latest/dg/crawler-s3-event-notifications.html
  - https://docs.aws.amazon.com/glue/latest/dg/awsglue-ray-jobs-availability-change.html
  - https://aws.amazon.com/glue/pricing/
  - https://docs.aws.amazon.com/lake-formation/latest/dg/what-is-lake-formation.html
  - https://docs.aws.amazon.com/lake-formation/latest/dg/how-it-works.html
  - https://docs.aws.amazon.com/lake-formation/latest/dg/data-filtering.html
  - https://docs.aws.amazon.com/appflow/latest/userguide/what-is-appflow.html
  - https://docs.aws.amazon.com/appflow/latest/userguide/flow-triggers.html
  - https://docs.aws.amazon.com/appflow/latest/userguide/private-flows.html
  - https://docs.aws.amazon.com/appflow/latest/userguide/service-quotas.html
  - https://aws.amazon.com/appflow/pricing/
preQuestions:
  - "Athena must run SQL over CSV files that land in S3 every night, but nobody has written down their schema. What has to exist before the first query can run, and which component creates it without you writing DDL?"
  - "The sales team wants Salesforce opportunities copied into S3 every hour for analytics. Would you write a Lambda function that polls the Salesforce API, or is there a managed option? What does that option do on its first scheduled run?"
---

# AWS Glue & Amazon AppFlow

## The problem: data that is in the wrong place and the wrong shape

Analytics on AWS usually means a **data lake**: raw files in S3, queried by engines such as Athena, EMR or Redshift Spectrum. Two things get in the way.

1. **Nobody knows the schema.** A query engine needs a table definition (column names, types, file format, S3 location, partitions) before it can read anything. Hand-written `CREATE TABLE` for hundreds of changing folders doesn't scale.
2. **The data lives somewhere else.** Part of it sits in databases, and part in SaaS products (Salesforce, Zendesk, ServiceNow, Slack) that you can only reach through their APIs.

**AWS Glue** solves the first problem and the transformation work around it. **Amazon AppFlow** solves the SaaS part. Both are fully managed: there are no clusters or servers to patch.

## AWS Glue: catalog, crawlers, jobs, triggers

Glue is a serverless data integration service with four moving parts.

### The Data Catalog: metadata only

The **Glue Data Catalog** is a persistent metadata store organised as databases that contain tables. A table records the schema, the format (its *classification*, such as `csv` or `parquet`), the data's location and its partitions. **The data itself stays where it is**, in S3, RDS or DynamoDB. Athena, EMR and Redshift Spectrum all read table definitions from this one catalog, so a table defined once is visible to every engine.

### Crawlers: inferring the schema

A **crawler** connects to a data store, works out its structure and writes tables into the catalog.

1. It runs your **custom classifiers** in the order you listed them. The first one that recognises the data wins.
2. If none matches, the **built-in classifiers** try (JSON, CSV, Avro and others).
3. It groups files into tables. In S3, if most folders at one level have similar schemas, the crawler makes them **partitions of one table** rather than separate tables. `sales/year=2019/month=Jan/` becomes table `sales` with partition columns `year` and `month`.
4. It writes or updates the tables. On later runs it picks up new files and new partitions.

Crawlers run on demand or on a schedule. On a huge bucket, a crawler can use **S3 event notifications** to re-list only the folders that changed.

### Jobs: serverless Spark

A **Glue job** is an ETL script, written in **Glue Studio** (visual) or as code, that Glue runs on a managed **Apache Spark** engine. Capacity is measured in **DPUs**. One DPU is 4 vCPUs and 16 GB of memory, and a `G.1X` worker is 1 DPU. You pick a worker type and a number of workers. There is no cluster to size, start or shut down.

**Job bookmarks** make a scheduled job incremental. Glue saves state after each run, such as which S3 objects or partitions it has already processed, and the next run reads only new data. For S3 sources it compares the objects' last-modified times. Bookmarks are **disabled by default**, so a job you schedule without them re-reads the whole dataset on every run.

Glue also runs streaming ETL jobs that read from Kinesis or Kafka, and Python shell jobs for small tasks. **AWS Glue for Ray closed to new customers on 30 April 2026.** AWS suggests Ray on EKS instead, so treat it as legacy.

### Triggers and workflows

A **trigger** starts jobs and crawlers. There are three kinds:

- **scheduled**, using cron expressions;
- **conditional**, which fires when watched jobs or crawlers end in a given state, such as `SUCCEEDED` or `FAILED`;
- **on demand**.

A **workflow** groups crawlers, jobs and triggers into one pipeline you can monitor as a unit. For orchestration that spans many services, use Step Functions instead ([[aws-069-eventbridge-step-functions|EventBridge & Step Functions]]).

```mermaid
flowchart LR
    raw["S3 raw zone, CSV and JSON"] --> cr1["Crawler: classify, infer schema"]
    cr1 --> cat["Glue Data Catalog: tables, partitions"]
    cat --> job["Glue Spark job with bookmarks"]
    raw --> job
    job -->|"write Parquet"| cur["S3 curated zone"]
    cur --> cr2["Crawler updates catalog"]
    cr2 --> cat
    cat --> q["Athena, EMR, Redshift Spectrum"]
    trig["Trigger: schedule, condition, on demand"] -.-> cr1
    trig -.-> job
```

### Lake Formation: who may read the lake

The Data Catalog says what the data looks like, not who may see it. **AWS Lake Formation** (it is on the SAA-C03 in-scope list) is the **central governance layer over the Data Catalog and the S3 data lake**. It adds a **database-style permission model**: `GRANT SELECT` on a table, down to **columns, rows and cells**, instead of hand-built S3 bucket policies plus IAM policies. A request must pass **both IAM and Lake Formation**.

How a query flows: Athena (or Redshift Spectrum, EMR, Glue) asks the Data Catalog for the table, the catalog checks the user with Lake Formation, and if the S3 location is registered with Lake Formation, it **vends temporary credentials** to the engine, which reads S3 and applies the row and column filters. The user never gets direct S3 access. Other features: **LF-Tags** (tag-based access control for thousands of tables), **cross-account sharing**, and CloudTrail audit of data access.

![Lake Formation permissions flow: user query through Athena to the Data Catalog, Lake Formation and S3](https://docs.aws.amazon.com/lake-formation/latest/dg/images/lf-workflow.png)
*Figure: Lake Formation permission checks and credential vending. Source: [AWS Lake Formation guide: How it works](https://docs.aws.amazon.com/lake-formation/latest/dg/how-it-works.html)*

Rule of thumb: **Glue builds the catalog, Lake Formation decides who may read it.** Stem keywords: "column-level or row-level access to data in S3", "centrally manage permissions for a data lake across accounts", "analysts must not see PII columns in Athena".

## Amazon AppFlow: SaaS to AWS with no code

AppFlow moves data between **SaaS applications and AWS services**: Salesforce → Redshift, Zendesk → S3, and back again. You don't write code. You define a **flow**:

- a **connection** to the source, which holds stored OAuth tokens or credentials;
- the destination, such as S3, Redshift, Snowflake or another SaaS application;
- field mapping, filters, validations and masking;
- a **trigger**.

There are three triggers:

- **Run on demand**: you start each run yourself.
- **Run on event**: AppFlow starts a run when the SaaS application emits a change event. This works only for sources that publish change events, such as Salesforce.
- **Run on schedule**: either a **full** transfer (a snapshot of every record) or an **incremental** one (only records added or changed since the last successful run). The **first incremental run pulls the previous 30 days** of records. If you need more history, run an on-demand flow with a date filter first. Schedules can run as often as once a minute, but each source sets its own limit. Marketo, for example, allows one run per hour.

Some details that matter in a design:

- **Encryption.** Data is encrypted in transit and at rest.
- **Private flows.** For Salesforce, Snowflake, Singular and Trend Micro, AppFlow can move the data over **AWS PrivateLink** instead of the public internet. The console's metadata calls, which list objects and fields, still use public endpoints.
- **Cataloging.** Flows that land in S3 can register their output in the **Glue Data Catalog**, so Athena can query it straight away.
- **Rate limits.** API calls that AppFlow makes count against the SaaS provider's own API limits.
- **Run length.** A single flow run can last at most 48 hours.

## Trade-offs: which service when

| Need | Use | Why not the others |
|---|---|---|
| Schema discovery and a shared catalog for S3 data | Glue crawler + Data Catalog | Athena has no separate schema store; it reads this catalog |
| Batch ETL (CSV → Parquet, joins, cleansing) with the least operations | Glue job | EMR gives you clusters to size and run |
| Column-, row- or cell-level access to S3 data lake tables for several engines or accounts | Lake Formation | S3 bucket policies and IAM can't filter inside a file; Glue's IAM and resource policies work at database and table level, with no column, row or cell filtering |
| Full control over Spark, Hadoop, Hive or Presto clusters | EMR | Glue hides the cluster |
| Recurring SaaS → S3 or Redshift copies | AppFlow | A Lambda poller means code, retries and token handling you own |
| Database → database migration or CDC | DMS | AppFlow connects SaaS APIs, not database engines |
| Continuous delivery of a stream into S3 | Firehose ([[aws-073-kinesis|Kinesis]]) | Glue jobs are mainly batch |

**Pricing shape (illustrative, varies by Region).**

- Glue Spark jobs and crawlers are billed per DPU-hour, per second. Jobs (Glue 2.0 and later) have a **1-minute minimum**, and crawlers have a **10-minute minimum per crawl**.
- The Data Catalog is free for the **first million objects** stored and the first million requests each month.
- AppFlow charges per flow run plus per GB processed.

## Worked scenario: Salesforce plus clickstream into Athena

A retailer wants a daily dashboard that joins Salesforce opportunities with web clickstream logs, which already land in `s3://lake/raw/clicks/`.

1. **AppFlow** flow: Salesforce `Opportunity` → `s3://lake/raw/opps/`, scheduled hourly, incremental, using `LastModifiedDate` as the timestamp field, with "catalog in Glue" turned on. PrivateLink is enabled because the security team bans public transfer.
2. A **crawler** on `raw/clicks/` runs nightly and maintains the `clicks` table, with partitions `dt=2026-12-13/`.
3. A **Glue job** with bookmarks reads only the new partitions, joins them to opportunities, and writes Parquet to `s3://lake/curated/`. A **conditional trigger** starts it when the crawler reports `SUCCEEDED`.
4. Analysts query `curated` from Athena ([[aws-102-athena-redshift|Athena & Redshift]]).

Start a run manually with bookmarks on:

```bash
aws glue start-job-run \
  --job-name clicks-to-parquet \
  --arguments '{"--job-bookmark-option":"job-bookmark-enable"}'
```

**Cost sketch** (illustrative, using the $0.44 per DPU-hour rate from the pricing page's examples):

- Job: 10 DPUs for 6 minutes = 10 × 0.1 h × $0.44 ≈ **$0.44 per run**.
- Crawler: 2 DPUs that finish in 2 minutes are still billed for the 10-minute minimum = 2 × (10/60) h × $0.44 ≈ **$0.15 per crawl**.

So crawl once a night, not every five minutes.

## Exam tips & traps

- **Stem keywords.**
  - "Discover the schema", "make S3 data queryable by Athena", "central metadata catalog": **Glue crawler + Data Catalog**.
  - "Serverless ETL", "convert CSV/JSON to Parquet", "LEAST operational overhead": a **Glue job**.
  - "Salesforce, Zendesk, ServiceNow, SaaS → S3 or Redshift, no code": **AppFlow**. Add "without traversing the internet" and the answer is AppFlow with **PrivateLink**.
  - "Fine-grained (column, row, cell) access control for a data lake", "centrally govern and share data across accounts": **Lake Formation**.
- **Classic wrong answers.**
  - **EMR** for a simple ETL job: it works, but you run clusters.
  - **DMS** to pull from a SaaS app: DMS migrates databases.
  - A **Lambda function polling a SaaS API**: more code and more operations than AppFlow.
- **The catalog stores metadata, not data.** Deleting a catalog table doesn't delete the S3 objects.
- **Reprocessing everything on each run** points to missing job bookmarks, which are disabled by default.
- **Real-time stream into S3** is Firehose. Glue streaming exists, but the exam's simple-delivery answer is Firehose.
- **Numbers:**
  - 1 DPU = 4 vCPU and 16 GB.
  - Glue job minimum billing is 1 minute; a crawler's is 10 minutes.
  - The catalog's first million objects are free.
  - AppFlow's first incremental run pulls 30 days.
  - An AppFlow run can last at most 48 hours.
