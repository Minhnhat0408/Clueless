---
id: aws-108-migration-planning
domain: aws
title: "Migration Planning: the 7 Rs, Discovery and Application Migration Service"
order: 90
section: "Hybrid Environments & Migration"
sources:
  - https://docs.aws.amazon.com/prescriptive-guidance/latest/large-migration-guide/migration-strategies.html
  - https://docs.aws.amazon.com/application-discovery/latest/userguide/what-is-appdiscovery.html
  - https://docs.aws.amazon.com/application-discovery/latest/userguide/application-discovery-service-availability-change.html
  - https://docs.aws.amazon.com/migrationhub/latest/ug/whatishub.html
  - https://docs.aws.amazon.com/migrationhub/latest/ug/migrationhub-availability-change.html
  - https://docs.aws.amazon.com/mgn/latest/ug/what-is-mgn.html
  - https://docs.aws.amazon.com/mgn/latest/ug/Replication-Related-FAQ.html
  - https://docs.aws.amazon.com/mgn/latest/ug/replication-server-settings.html
  - https://docs.aws.amazon.com/mgn/latest/ug/launching-test-servers.html
  - https://docs.aws.amazon.com/mgn/latest/ug/launch-cutover.html
  - https://docs.aws.amazon.com/managedservices/latest/userguide/cloud-endure.html
  - https://docs.aws.amazon.com/snowball/latest/developer-guide/snowball-edge-availability-change.html
  - https://docs.aws.amazon.com/general/latest/gr/full_shutdown_services.html
  - https://aws.amazon.com/about-aws/whats-new/2021/05/announcing-general-availability-of-aws-application-migration-service/
preQuestions:
  - "You must move 200 on-premises VMs to AWS with minimal downtime, changing nothing in the applications. Do you re-install each application on a new EC2 instance, or is there a way to copy each server as it is? How does the source keep running during the copy?"
  - "Before migrating, you need to know which servers talk to which, so you can move them together. Can an agentless VMware scan tell you which processes run on each VM, or cover your physical servers?"
---
# Migration Planning: the 7 Rs, Discovery and Application Migration Service

## The problem: hundreds of servers and no map

A migration starts with two questions that have nothing to do with copying data. *What do we actually have, and which servers depend on which?* And *for each application, how much are we willing to change it?* Moving a server that another server silently depends on breaks both. Rebuilding an application that only needs a lift costs months. Planning tools answer the first question, and the **7 Rs** answer the second.

## The 7 Rs: what you do with each application

AWS's migration guidance lists seven strategies. You pick one per application, not one for the company.

| Strategy | What it means | Typical example |
|---|---|---|
| **Rehost** ("lift and shift") | Move as is, no application changes | VMs to EC2 |
| **Replatform** ("lift, tinker and shift") | Move with some optimization | SQL Server to RDS for SQL Server |
| **Refactor / re-architect** | Redesign to use cloud-native features | Monolith to microservices or serverless |
| **Repurchase** ("drop and shop") | Replace with a different product | On-premises CRM to a SaaS CRM |
| **Relocate** | Move a platform wholesale, or move between VPCs, Regions or accounts | An RDS instance to another account |
| **Retain** | Keep it where it is, for now | Data-residency rules, mainframes, recent upgrades |
| **Retire** | Switch it off | "Zombie" apps (average CPU and memory under 5%), or no inbound connection for 90 days |

AWS's guidance for large migrations is to rehost, relocate, replatform or retire, and to **modernize after the move**: refactor is the most complex and costly strategy.

## Discovery: Application Discovery Service

You cannot choose an R without an inventory. **AWS Application Discovery Service (ADS)** collects configuration and utilization data about on-premises servers and databases. It has three input methods:

| | **Agentless Collector** | **Discovery Agent** | **File import** |
|---|---|---|---|
| How | An OVA appliance deployed in **VMware vCenter** | Installed on **each server**, Windows or Linux | Upload a template or RVTools export |
| Covers | VMs managed by vCenter (not physical servers) | VMs **and physical servers** | Whatever you supply |
| Gets | Hostnames, IPs, MACs, disk allocation, database engine versions and schemas, and **average and peak CPU, RAM and disk I/O** | Static configuration, detailed time-series performance, **inbound and outbound network connections, and running processes** | Depends on the file |
| Deployment | One per vCenter | One per server | None |

The trade-off is visibility versus effort. The agentless collector sees *around* each VM from the hypervisor and so cannot look inside it: it cannot see **running processes**, and it never covers physical servers. AWS's own pages are inconsistent about network connections (the prose says the collector cannot see them, a comparison table lists TCP connections for it), so for dependency mapping with processes the safe answer is the agent. The agent sees inside, which is what **dependency mapping** needs (server A connects to server B on port 1521, so they belong to the same application). That answers the second pre-question: no, and no for physical servers either. Install the agent where you need dependencies. Both can run at once on VMware.

Older exam stems may say **Discovery Connector**, the earlier VMware appliance. It was replaced by the Agentless Collector and shut down on **17 November 2025** (AWS General Reference shutdown list).

All data is stored in your **Migration Hub home Region**. You can export it, or query it with Athena, and use the utilization data in a cost model.

**Migration Hub** is the single place to see discovered servers, group them into applications and track migration status across tools, with updates coming from MGN and DMS.

**Status, exam versus 2026.** On the exam, ADS and Migration Hub are the standard planning answers. **As of 2026**, both are closed to new customers (**7 November 2025**) and **retire on 31 March 2027**. AWS points to **AWS Transform**, which includes discovery and assessment. Exam questions written earlier use the old names, so know both.

## Application Migration Service (MGN): copying servers as they are

**AWS Application Migration Service (MGN)** is the rehost tool. **As of 2026**, AWS docs call it **AWS Transform MGN**. Exam stems use the old name, and it is the same service. It is built on **CloudEndure Migration** technology. AWS made MGN generally available in May 2021 as the replacement, and the CloudEndure Migration service is now end of life, so a "CloudEndure" option on an older question points to the same lineage.

How it works:

1. **Install the AWS Replication Agent** on each source server (physical, virtual or another cloud). It reads all blocks of the disks once (**initial sync**), then captures every write and sends it on, **continuously, at block level**. The source keeps running.
2. In your AWS account, MGN launches a **lightweight replication server** (default `t3.small`) in a **staging area subnet**. The agent sends data to it over **TCP port 1500**. The replication server writes it to **staging EBS volumes**. So you pay for small instances and cheap disks during the wait, not for a full-size copy of each server. You can send the traffic over a VPN or Direct Connect by choosing private IP.
3. When the data is in sync, you launch a **test instance**: MGN converts the disks so they boot on EC2 (using a **conversion server** it launches and manages), and a real instance starts from the latest replicated state. Replication continues, so you can test as often as you like. AWS recommends testing at least **two weeks** before cutover.
4. At the planned time you launch the **cutover instance**, with a cutover window typically **measured in minutes**. After you confirm it works, **finalize cutover**: replication stops, replicated data and replication resources are discarded, and the agent is uninstalled.

You manage scale with three templates (**replication**, **launch**, **post-launch**), and by grouping servers into **applications** and applications into **waves**. You can launch up to 100 source servers in one operation.

```mermaid
flowchart LR
  src["Source server with Replication Agent"] -->|"block-level writes, TCP 1500"| rep["Replication server t3.small in staging subnet"]
  rep --> ebs["Staging EBS volumes"]
  ebs -->|"launch test"| test["Test instance"]
  ebs -->|"launch cutover"| cut["Cutover instance"]
  cut -->|"finalize cutover"| done["Replication stops, agent removed"]
```

## Which tool moves what?

| You need to move | Use | Why |
|---|---|---|
| **Whole servers** (OS, apps, disks) with little downtime | **MGN** | Block-level replication, no application changes |
| **A database**, possibly to another engine | **DMS** (+ Schema Conversion or SCT for a heterogeneous move) | Moves data and ongoing changes, converts schema. See [[aws-059-dms|DMS]] |
| **Files and objects** from NAS, NFS, SMB, S3 | **DataSync** | Scheduled, verified, incremental file transfer. See [[aws-089-datasync-transfer-family|DataSync and Transfer Family]] |
| **Tens of TB or more over a slow link** | **Snow family** (offline) | **As of 2026**, closed to new customers since 7 Nov 2025, with support ending 31 Dec 2026. See [[aws-088-snow-family|Snow family]] |

MGN works on whole machines, so it will rehost a server that runs a database, but it never changes the engine. If the plan is "Oracle on a VM to Aurora PostgreSQL", that is replatform and needs DMS.

## Worked scenario: a four-application portfolio

1. **Intranet wiki** on 3 VMware VMs: discovery shows the VMs idle, but **no inbound connection for 90 days** → **Retire**.
2. **Order system** (web VMs plus Oracle): agent-based discovery shows the web tier talks to Oracle on port 1521. Decision: **replatform** the database to Aurora PostgreSQL with DMS, **rehost** the web tier with MGN.
3. **Legacy ERP** with licence terms tied to hardware: **Retain**, revisit later.
4. **File archive** on a NAS, 80 TB: **DataSync** over Direct Connect to S3.

Customers who already use Migration Hub can track each application's status there until it retires. New customers use AWS Transform for the same planning.

## Exam tips & traps

- **"Lift and shift", "no code changes", "minimal downtime", "physical or virtual servers"** → **Application Migration Service (MGN)**. "CloudEndure" in an old option is the same lineage.
- **"Discover on-premises servers, dependencies, utilization"** → **Application Discovery Service**. **"Which processes run on each server"** or **physical servers** → the **agent**, not the agentless collector (VMware only, no process view). Old stems may call the collector "Discovery Connector".
- **"Track migration progress across tools"** → **Migration Hub**. As of 2026: ADS and Migration Hub are closed to new customers and retire **31 March 2027**.
- **"Convert schema, change database engine"** → **DMS with Schema Conversion or SCT**. MGN does not convert engines.
- **"Move file data, schedule, verify"** → **DataSync**. "Offline, petabyte" → Snow family (as of 2026: closed to new customers since 7 Nov 2025, support ends 31 Dec 2026).
- Classic wrong answer: using **DMS or DataSync** to migrate an entire server. They move data, not the operating system and applications.
- Memorise: the **7 Rs**, **TCP 1500**, test before cutover, **finalize cutover** to stop replication.
