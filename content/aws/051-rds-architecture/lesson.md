---
id: aws-051-rds-architecture
domain: aws
title: "RDS Architecture"
order: 51
section: "Relational Database Service (RDS)"
sources:
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Welcome.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_VPC.WorkingWithRDSInstanceinaVPC.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/CHAP_Storage.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_PIOPS.Autoscaling.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_WorkingWithParamGroups.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_WorkingWithOptionGroups.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_WorkingWithReservedDBInstances.html
  - https://docs.aws.amazon.com/savingsplans/latest/userguide/plan-types.html
  - https://aws.amazon.com/savingsplans/database-pricing/
preQuestions:
  - "You turn on \"Public access\" for an RDS instance. An EC2 instance in the same VPC connects using the RDS endpoint name. Does its traffic go out to the internet and back, or stay inside the VPC?"
  - "Your RDS instance is at 95% of its 500 GiB storage. You enable storage autoscaling with a maximum of 1,000 GiB, then later delete half the data. Does the allocated storage shrink back?"
---
# RDS Architecture

## The problem

The previous lesson, [[aws-050-database-models-acid-base|database models & databases on EC2]], showed that a self-managed database makes you own the OS, the engine, backups and failover. **Amazon RDS** (Relational Database Service) takes those jobs over. But it is not a black box on the internet. It runs **inside your VPC**, on **EBS storage**, behind a **DNS name**, and every one of those choices shows up in exam questions:

- Why can't the app connect?
- Why is it slower than the IOPS I paid for?
- Why did it run out of disk?

## The mechanism

### The DB instance

The basic building block is the **DB instance**: an isolated database environment running one engine. As of 2026 the engines are Db2, MariaDB, SQL Server, MySQL, Oracle and PostgreSQL. One instance can hold **many databases** (schemas). You pick three things:

- **Instance class**: CPU and memory, for example `db.r7g.large`. Families: `db.m` general purpose, `db.r` and `db.x` memory-optimised, `db.t` burstable.
- **Storage**: EBS volumes attached to the instance (details below).
- **Configuration**:
  - a **parameter group** holds engine settings such as `max_connections`;
  - an **option group** turns on optional engine features, such as Oracle TDE.

You get **no OS access**. You never SSH into an RDS host.

### Networking: the DB subnet group

```mermaid
flowchart TB
    subgraph vpc["Your VPC"]
      app["App on EC2<br/>sg-app"]
      subgraph sng["DB subnet group"]
        sa["Private subnet AZ a"]
        sb["Private subnet AZ b"]
        sc["Private subnet AZ c"]
      end
      eni["RDS ENI in subnet AZ a<br/>sg-db: 3306 from sg-app"]
    end
    app -->|"mydb.xxxx.rds.amazonaws.com"| eni
    sa --- eni
    eni --- ebs["EBS volumes"]
    eni -.->|"backups"| s3["AWS-managed S3"]
```

1. You create a **DB subnet group**: a named list of subnets. It must have subnets in **at least two AZs** in the Region, even for a Single-AZ instance. That is what lets RDS later add a standby elsewhere or move the instance. A Local Zone subnet group is the exception and holds one subnet.
2. At launch, **RDS picks a subnet** from the group, takes an IP from it and attaches a network interface there. The instance now lives in that subnet's AZ.
3. A **security group** on that interface controls who can connect. Best practice is to allow the database port from the **app tier's security group**, not from IP ranges.
4. Clients connect to an **endpoint**: a DNS name such as `mydb.abc123.us-east-1.rds.amazonaws.com` plus a port. Always use the name, never the IP. The IP behind the name changes when RDS replaces or fails over the instance.

![Private RDS instance in a DB subnet group, reached from an EC2 web server](https://docs.aws.amazon.com/images/AmazonRDS/latest/UserGuide/images/con-VPC-sec-grp.png)
*Figure: An RDS instance in a DB subnet group, protected by a security group, with a web tier in a public subnet. Source: [Amazon RDS User Guide: What is Amazon RDS?](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Welcome.html)*

**Public access.** By default, an instance has only a private IP. If you set **Public access = Yes**, it also gets a public IP:
- **Inside the VPC**, the endpoint name resolves to the **private** IP, so traffic stays in the VPC.
- **Outside the VPC**, the same name resolves to the **public** IP.

That setting alone does not make the instance reachable. You also need:
- **every** subnet in the DB subnet group to be public, with an internet gateway route;
- the VPC's **DNS hostnames** and **DNS resolution** attributes turned on;
- a **security group rule** that allows the client.

### Storage

RDS (but not Aurora) stores data on **EBS** volumes attached to the instance.

| Type | Performance model |
|---|---|
| **gp3** (General Purpose) | Baseline **3,000 IOPS and 125 MiB/s**. From **400 GiB** (200 GiB for Oracle), RDS stripes across 4 volumes and the baseline becomes **12,000 IOPS and 500 MiB/s**. At or above the threshold you can provision more IOPS and throughput independently of size. SQL Server doesn't stripe and has no threshold, so it can provision more at any size. |
| **gp2** (previous generation) | **3 IOPS per GiB** (minimum 100). Volumes under 1,000 GiB can burst to 3,000 IOPS on credits. |
| **io2 Block Express** (Provisioned IOPS) | Up to **256,000 IOPS**, for I/O-intensive, latency-sensitive production OLTP. You pay for the provisioned IOPS whether you use them or not. |
| **Magnetic** | Deprecated: no new instances, and existing volumes were migrated to gp3. From 1 July 2026 you can't restore a snapshot to magnetic either. |

A single storage volume goes up to **64 TiB**. Oracle and SQL Server can attach up to three extra volumes, for up to 256 TiB in total.

**The instance class is a ceiling.** Each instance class has its own maximum EBS IOPS. AWS's example: if the class allows 40,000 IOPS, attaching volumes that add up to 256,000 IOPS still gives you **40,000**. When provisioned storage doesn't deliver, check the class.

### Storage autoscaling

When you enable **storage autoscaling**, RDS starts a storage increase when **all** of these hold:

- free space is **≤ 10%** of allocated storage;
- that low-space condition has lasted **at least 5 minutes**;
- the previous storage modification has finished optimising, and there have been **fewer than 4 storage modifications in the past 24 hours**.

Each increase is the **largest** of:

- **10 GiB**;
- **10%** of current allocated storage;
- the growth predicted for the next **7 hours**.

It stops at the **maximum storage threshold** you set. That threshold must be at least 10% above current storage, and AWS recommends at least 26% above it. Enabling autoscaling needs **no reboot and causes no downtime**.

Two limits:

- **It never scales down.** You can't reduce allocated storage at all. To shrink, use a **blue/green deployment** with a smaller green database, or migrate to a new, smaller instance.
- **It can't save you from every large data load.** After one modification, the next one waits for storage optimisation to finish, and you get only 4 modifications per 24 hours.

### Paying less: Reserved DB instances

On-demand RDS bills by the hour. For a database that runs 24/7 for years, you can buy a **Reserved DB instance (RI)** for a **1-year or 3-year term**. It is not a physical instance. It is a **billing discount** that AWS applies automatically to any running DB instance that matches it, whether that instance existed before the purchase or starts afterwards.

- **What must match:** the **Region**, the **engine** (the engine version doesn't matter) and the **instance class family**. SQL Server, Db2 and Oracle also match on edition and license type (license-included or bring-your-own-license).
- **Size flexibility:** for MySQL, MariaDB, PostgreSQL, Db2 and Oracle BYOL, the discount follows normalized units across sizes **within the same class type**. A `db.r6i.large` RI covers half of a `db.r6i.xlarge`. It does **not** apply to `db.r6id.large` or `db.r7g.large`, which are different class types. **RDS for SQL Server and Oracle License Included get no size flexibility.**
- **Multi-AZ and Single-AZ both qualify.** A Multi-AZ instance simply consumes twice the normalized units of a Single-AZ one.
- **Payment options:** **No Upfront** (1-year term only), **Partial Upfront** or **All Upfront**. Not every instance class offers every option.
- **What it covers:** only the **instance hours**. Storage, backup storage and I/O are billed as usual.
- **Commitment:** you **can't cancel** an RI, and you pay for it whether or not a matching instance runs. You can delete the DB instance and later start a compatible one to keep the discount.

**On the exam**, "steady-state production database, lowest cost" means RDS Reserved Instances, and Savings Plans were not an option for RDS. **As of 2026**, AWS also sells **Database Savings Plans**: a 1-year, no-upfront commitment of up to 35% off (a ceiling that varies by service and usage), applied across RDS, Aurora, DynamoDB and other database services, regardless of engine or Region. It covers only **Generation 7 and newer** instance classes (and serverless usage), so older classes such as `db.r6g` stay RI-only. Compute Savings Plans still cover only EC2, Fargate and Lambda. For the same workload you can't combine a Database Savings Plan with an RDS RI. Prices are illustrative and vary by Region, so compare relative discounts only.

## Consequences and trade-offs

- **Two AZs in the subnet group, one AZ for the instance.** A Single-AZ instance fails with its AZ. The subnet group only makes Multi-AZ *possible*. [[aws-052-rds-multi-az|Multi-AZ]] is what makes it happen.
- **DNS is the contract.** Failover, restore-in-place patterns and blue/green switchovers all work by changing what a name points to. An app that pins an IP, or caches DNS forever, breaks every time.
- **gp3 vs io2.** gp3 is cheaper and, at or above the size threshold (any size on SQL Server), lets you buy IOPS separately from size. io2 Block Express is for workloads that need consistent sub-millisecond I/O at high IOPS.
- **You still own:** schema and query tuning, the security group design, the choice of instance class, and whether you enable Multi-AZ or backups.

## When to use RDS, and when not

Use RDS for most relational OLTP workloads on a supported engine where you don't need OS access. Look elsewhere for:

- OS access, or an unsupported engine or version: EC2, or RDS Custom ([[aws-055-rds-security-custom|RDS security & Custom]]);
- Aurora-specific features (shared cluster storage, fast failover, global databases): Aurora;
- analytics at warehouse scale: Redshift.

## Worked scenario: a private database for a web tier

The goal is MySQL reachable only from the app servers, with room to grow.

```bash
aws rds create-db-subnet-group \
  --db-subnet-group-name shop-db \
  --db-subnet-group-description "private DB subnets" \
  --subnet-ids subnet-priv-a subnet-priv-b subnet-priv-c

aws rds create-db-instance \
  --db-instance-identifier shop-db \
  --engine mysql --db-instance-class db.m7g.large \
  --storage-type gp3 --allocated-storage 500 \
  --max-allocated-storage 700 \
  --db-subnet-group-name shop-db \
  --vpc-security-group-ids sg-db \
  --no-publicly-accessible \
  --master-username admin --manage-master-user-password
```

- **Security group.** `sg-db` allows TCP 3306 from `sg-app` only.
- **Storage.** 500 GiB of gp3 is above the 400 GiB threshold, so the baseline is 12,000 IOPS and 500 MiB/s.
- **Autoscaling.** `--max-allocated-storage 700` turns on storage autoscaling with headroom (40% above 500, more than the 26% AWS recommends).
- **Connecting.** The app reads the endpoint name from configuration, never an IP.
- **Illustrative growth.** If free space drops to 45 GiB (9%) for more than 5 minutes, RDS adds max(10 GiB, 50 GiB, forecast). That is at least 50 GiB, taking the instance to 550 GiB.

## Exam tips & traps

- **"Database must not be reachable from the internet"** → private DB subnet group, **Public access = No**, and a security group that references the app tier's security group.
- **"App fails after failover because it connects by IP"** → always connect with the **endpoint DNS name**.
- **"Unpredictable growth, avoid storage-full outages"** → **storage autoscaling** with a maximum storage threshold. It only grows, never shrinks.
- **"Reduce allocated storage"** → impossible in place. Use **blue/green** or migrate to a new instance.
- **"Provisioned 64,000 IOPS but only getting 40,000"** → the **instance class** EBS limit is the bottleneck. Scale the class.
- **"Change max_connections"** → **parameter group**. **"Enable an engine feature such as Oracle TDE"** → **option group**.
- **"Production database runs 24/7 for years, MOST cost-effective"** → **RDS Reserved DB instances** (1 or 3 years). They discount instance hours only, can't be cancelled, and EC2 Reserved Instances or Compute Savings Plans don't apply to RDS. As of 2026 a Database Savings Plan is the flexible alternative, for Generation 7+ classes only.
- **Trap: "Public access = Yes, so it's reachable."** It also needs public subnets with an IGW, DNS attributes and a security group rule.
- **Numbers:** subnet group ≥ **2 AZs** · gp3 **3,000 IOPS / 125 MiB/s** baseline · autoscale at **≤10% free for 5 min, < 4 changes per 24 h**.
