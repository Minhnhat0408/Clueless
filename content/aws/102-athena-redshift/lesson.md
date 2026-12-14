---
id: aws-102-athena-redshift
domain: aws
title: "Analytics: Amazon Athena & Amazon Redshift"
order: 102
section: "NoSQL Databases & DynamoDB"
sources:
  - https://docs.aws.amazon.com/athena/latest/ug/what-is.html
  - https://docs.aws.amazon.com/athena/latest/ug/performance-tuning-data-optimization-techniques.html
  - https://docs.aws.amazon.com/athena/latest/ug/partitions.html
  - https://docs.aws.amazon.com/athena/latest/ug/ctas.html
  - https://docs.aws.amazon.com/athena/latest/ug/federated-queries.html
  - https://docs.aws.amazon.com/athena/latest/ug/workgroups-manage-queries-control-costs.html
  - https://docs.aws.amazon.com/athena/latest/ug/workgroups-setting-control-limits-cloudwatch.html
  - https://aws.amazon.com/athena/pricing/
  - https://docs.aws.amazon.com/redshift/latest/dg/c_high_level_system_architecture.html
  - https://docs.aws.amazon.com/redshift/latest/mgmt/working-with-clusters.html
  - https://docs.aws.amazon.com/redshift/latest/dg/c-using-spectrum.html
  - https://docs.aws.amazon.com/redshift/latest/mgmt/working-with-snapshots.html
  - https://docs.aws.amazon.com/redshift/latest/mgmt/cross-region-snapshot-copy.html
  - https://docs.aws.amazon.com/redshift/latest/mgmt/managing-cluster-multi-az.html
  - https://docs.aws.amazon.com/redshift/latest/mgmt/serverless-capacity.html
  - https://docs.aws.amazon.com/redshift/latest/mgmt/serverless-billing-on-demand.html
  - https://docs.aws.amazon.com/redshift/latest/mgmt/zero-etl-using.html
  - https://docs.aws.amazon.com/redshift/latest/mgmt/enhanced-vpc-routing.html
preQuestions:
  - "Analysts run one Athena query a day over 3 TB of gzip-compressed CSV logs in S3, but only ever read 2 of the 40 columns. Roughly what fraction of the data does each query scan, and what single change would cut the bill most?"
  - "Your Redshift cluster runs in us-east-1 with automated snapshots on their default settings. us-east-1 suffers a Region-wide outage. Can you restore the warehouse in us-west-2?"
---
# Analytics: Amazon Athena & Amazon Redshift

## The problem: SQL over data that doesn't fit an OLTP database

Your application database answers "show order 42" in a millisecond. It struggles with "revenue by product category by week for three years", which reads billions of rows but only a few columns. That second kind of question is **analytics** (OLAP). AWS offers two main SQL answers for it, and the exam constantly asks which one to choose:

- **Amazon Athena:** serverless SQL **directly on files in S3**. There is nothing to run, and you pay per query.
- **Amazon Redshift:** a **data warehouse**. You load data into managed storage, and a cluster of nodes, or Redshift Serverless capacity, runs heavy, frequent queries fast.

**Redshift Spectrum** sits between them: Redshift SQL reading S3 files in place.

## The mechanism of Athena

### Schema-on-read

Athena never loads or changes your data. A table in Athena is just **metadata** in the **AWS Glue Data Catalog**: column names and types, a file format, and an S3 location ([[aws-075-glue-appflow|Glue Data Catalog]]). When a query runs, Athena reads the files at that location and applies the schema as it goes. This is **schema-on-read**, the opposite of a relational database's schema-on-write.

```mermaid
flowchart LR
  Q["Analyst SQL"] --> A["Athena, serverless"]
  A --> C["Glue Data Catalog: schema, partitions"]
  A -->|"reads only matching partitions and columns"| S3["S3: CSV, JSON, Parquet, ORC"]
  A --> R["Results written to S3"]
  A -->|"Federated Query connectors"| O["DynamoDB, RDS, CloudWatch Logs"]
```

### You pay for bytes scanned

With the per-query model, Athena bills **per TB scanned**, rounded up to the nearest MB with a **10 MB minimum per query**. DDL statements and failed queries are free. AWS's pricing examples use **US$5 per TB**, and the real rate varies by Region. The alternative is **Capacity Reservations**, dedicated capacity billed per hour with no per-scan charge. Every cost lever reduces the bytes read:

- **Partitioning.** Store data under paths such as `s3://logs/year=2026/month=12/`. A query that filters on `year` and `month` skips every other folder.
- **Compression** (GZIP, Snappy and others). Fewer bytes on disk means fewer bytes scanned.
- **Columnar formats (Parquet, ORC).** Values of one column are stored together, so a query that names 2 columns reads only those 2.

Text formats such as CSV are row-oriented, so Athena must read **every column of every row** in the files it touches. That answers the first pre-question: gzip helps, but each query still scans all 40 columns of the whole 3 TB compressed size. Converting to **Parquet** cuts the scan to roughly the 2 needed columns, about 1/20 of it. Partitioning by date would cut it further if queries filter by date. One way to convert is a **CTAS** (`CREATE TABLE AS SELECT`) query that writes Parquet to a new S3 location.

### More features

- **Federated Query.** Data source connectors let one SQL statement join S3 data with DynamoDB, RDS, CloudWatch Logs and others, without an ETL pipeline. Classic connectors run as Lambda functions in your account. As of April 21, 2026, some newly created connectors are registered as Glue Data Catalogs and don't use a Lambda function in your account.
- **Workgroups** separate teams. Each has its own results location and **data usage controls**: a per-query limit cancels the query, and a per-workgroup limit raises an SNS alarm.
- **Typical data:** CloudTrail, VPC Flow Logs and ALB logs, data-lake files and DynamoDB exports.

## The mechanism of Redshift

### Leader, compute nodes, slices

A provisioned cluster has a **leader node** and **compute nodes**.

- The leader node accepts client connections (JDBC/ODBC, PostgreSQL-compatible), parses and plans each query, compiles it, and sends the code to the compute nodes.
- Each compute node is split into **slices**, and each slice holds part of the data and processes it in parallel. This is **MPP**, massively parallel processing.
- The leader aggregates the partial results.
- A table's **distribution key** decides which slice each row lives on. A good key keeps joined rows together, so less data moves between nodes.

![Redshift architecture: leader node, compute nodes, managed storage, S3 and client connections](https://docs.aws.amazon.com/images/redshift/latest/dg/images/architecture.png)
*Figure: Redshift provisioned or Serverless architecture. Source: [Redshift guide: System architecture](https://docs.aws.amazon.com/redshift/latest/dg/c_high_level_system_architecture.html)*

Storage is **columnar** and heavily compressed. On **RA3** and **RG** nodes it is **Redshift Managed Storage**: hot data sits on local SSD and the rest in S3, so compute and storage scale and bill separately. As of 2026, AWS recommends RG (Graviton) or RA3 nodes.

### Getting data in

- **`COPY` from S3** is the parallel bulk-load path, and the exam's default answer for loading files.
- **Zero-ETL integrations** replicate Aurora MySQL and PostgreSQL, RDS for MySQL, PostgreSQL and Oracle, and **DynamoDB** into Redshift continuously, with no pipeline to build.
- **Redshift Spectrum** queries S3 files through external tables **without loading them**. Multiple clusters can query the same S3 data, and warehouse tables can be joined with the data lake. As of 2026, RG clusters have an integrated data lake engine that runs on the cluster itself, while RA3 still uses Spectrum. On the exam, the answer is "Spectrum".
- **Enhanced VPC routing** forces `COPY` and `UNLOAD` traffic through your VPC, so endpoints, security groups and Flow Logs apply. It doesn't apply to Spectrum.

### Provisioned or Serverless

- **Provisioned clusters:** you choose the node type and count, and pay per node-hour. This fits steady workloads.
- **Redshift Serverless:** capacity is measured in **RPUs**, where 1 RPU = 16 GB of memory, with a base of at least **4 RPUs**. You pay RPU-hours **per second** while queries run, with a **60-second minimum** charge. This fits spiky or occasional use.

### Resilience

```mermaid
flowchart LR
  C["Cluster us-east-1"] -->|"about every 8 h or 5 GB per node of changes"| A["Automated snapshots, default 1 day retention"]
  C --> M["Manual snapshots, kept until deleted"]
  A -->|"cross-Region snapshot copy, must be enabled"| D["us-west-2: restore to a new cluster"]
  M --> D
```

- **Automated snapshots** are incremental. They are taken about every **8 hours** or after every **5 GB per node** of changes, whichever comes first. Default retention is **1 day**, and RG or RA3 allow **1–35 days**. On RG and RA3 they can't be disabled.
- **Cross-Region snapshot copy** is **off until you enable it**. That answers the second pre-question: with default settings, the snapshots live only in us-east-1, so there is nothing to restore in us-west-2.
- A restore always creates a **new cluster**.
- **Multi-AZ** (RG and RA3) runs compute in two AZs behind one endpoint. The SLA is 99.99%, compared with 99.9% for a single AZ. Provisioned clusters are single-AZ unless you choose Multi-AZ.

## Athena or Redshift?

| Signal in the question | Answer |
|---|---|
| Ad-hoc or occasional SQL on S3, serverless, pay per query | **Athena** |
| Heavy, frequent BI dashboards, complex joins, many concurrent users | **Redshift** |
| Join warehouse tables with S3 data without loading it | **Redshift Spectrum** |
| Join S3 with DynamoDB or RDS in one query, no ETL | **Athena Federated Query** |
| Spiky warehouse use, no cluster to manage | **Redshift Serverless** |
| Transactions (OLTP) | neither: RDS, Aurora or DynamoDB ([[aws-050-database-models-acid-base|OLTP vs OLAP]]) |

## Worked scenario: cost of a log query

ALB logs: 3 TB a month as gzip text. The security team queries one day at a time and reads 4 of the roughly 30 fields. Using AWS's example rate of $5/TB (illustrative):

1. **As is:** with no partitions, even a one-day query reads every file, and gzip text can't skip columns. Each query scans 3 TB: 3 × $5 = **$15**.
2. **Partitioned by day:** the query reads one day, about 0.1 TB, so **$0.50**.
3. **Partitioned and in Parquet:** Parquet is compressed per column. Reading 4 of 30 columns scans roughly 0.1 × 4/30 ≈ 0.013 TB, which is **under $0.07**.

Converting to Parquet partitioned by day, with a CTAS query or a Glue job, cuts each query's cost by more than 200 times for this access pattern.

## Exam tips & traps

- **"Query data in S3 with SQL, no infrastructure, pay per query"**, or **"analyze CloudTrail / ALB / Flow Logs occasionally"** → **Athena**.
- **"Reduce Athena cost"** → **partition, compress, convert to Parquet/ORC**. The wrong answer is "add more capacity", because Athena bills on bytes scanned.
- **"Data warehouse, petabytes, BI tools, complex joins all day"** → **Redshift**. **"Load S3 files into Redshift"** → `COPY`.
- **"Query S3 from Redshift without loading"** → **Spectrum**. **"Near-real-time analytics on Aurora or DynamoDB without building ETL"** → **zero-ETL integration**.
- **"Redshift DR in another Region"** → enable **cross-Region snapshot copy**. Trap: it's not automatic, and a restore makes a **new** cluster.
- **"Limit how much data a team's queries can scan"** → Athena **workgroup** data usage controls.
- Numbers: Athena **10 MB** minimum per query. Redshift snapshots **8 h / 5 GB per node**, retention **1 day** default, **35 days** max on RG/RA3. Serverless **1 RPU = 16 GB**, **60 s** minimum charge.
