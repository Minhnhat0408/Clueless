---
id: aws-002-ha-ft-dr
domain: aws
title: "High Availability vs Fault Tolerance vs Disaster Recovery"
order: 2
section: "AWS Fundamentals"
sources:
  - https://docs.aws.amazon.com/whitepapers/latest/disaster-recovery-workloads-on-aws/disaster-recovery-options-in-the-cloud.html
  - https://docs.aws.amazon.com/whitepapers/latest/disaster-recovery-workloads-on-aws/business-continuity-plan-bcp.html
  - https://docs.aws.amazon.com/whitepapers/latest/disaster-recovery-workloads-on-aws/high-availability-is-not-disaster-recovery.html
  - https://docs.aws.amazon.com/whitepapers/latest/disaster-recovery-workloads-on-aws/disaster-recovery-is-different-in-the-cloud.html
  - https://docs.aws.amazon.com/whitepapers/latest/availability-and-beyond-improving-resilience/fault-tolerance-and-fault-isolation.html
  - https://docs.aws.amazon.com/wellarchitected/latest/reliability-pillar/availability.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_PIT.html
preQuestions:
  - "Your database replicates synchronously to a standby in another AZ. A bad deploy runs `DELETE FROM orders` without a WHERE clause. Does the standby save you?"
  - "A business says it can lose at most 15 minutes of data and must be back online within 4 hours after a Region-wide outage. Of backup-and-restore, pilot light, warm standby and active/active, which is the cheapest option that fits?"
---
# High Availability vs Fault Tolerance vs Disaster Recovery

## The problem: three words people use interchangeably

"Make it resilient" can mean three different engineering goals with very different costs. Exam questions hinge on the distinction: a stem that says "minimize downtime" wants a different answer from one that says "no interruption at all" or "recover after a Region is lost". Getting the vocabulary right is the first step to picking the right architecture.

## The mechanism: three goals, measured differently

### Availability and high availability (HA)

**Availability** is the percentage of time a workload is usable over a period, usually a month or a year. "Number of nines" is shorthand. The arithmetic of allowed downtime per year:

| Availability | Maximum downtime per year |
|---|---|
| 99% | about 3 days 15 hours |
| 99.9% | about 8 hours 45 minutes |
| 99.99% | about 52 minutes |
| 99.999% | about 5 minutes |

**High availability** means designing so the workload *usually* stays up and, when a component fails, **recovers quickly, often automatically**. A brief interruption is acceptable. Example: two web servers in two AZs behind a load balancer. If one dies, users with in-flight requests may see an error, the load balancer stops routing to it, and service continues.

Two availability rules are worth knowing because they explain why redundancy works:

- **Hard dependencies multiply.** If your app needs three components that are each 99.99% available, the whole is about 99.99% × 99.99% × 99.99% ≈ **99.97%**. Every hard dependency lowers your ceiling.
- **Independent redundant copies multiply their failure rates.** Two independent 99.9% components, either of which can serve: 100% − (0.1% × 0.1%) = **99.9999%**. This is why "spread across AZs" is so powerful, as long as the copies really fail independently.

### Fault tolerance (FT)

**Fault tolerance** is the ability to **withstand a subsystem failure and keep operating correctly, with no user-visible impact**. The mechanism is **true spares**: redundant capacity that can take over **100% of the failed part's work**, almost seamlessly. With real spares, it takes *multiple* failures to cause an outage.

The related idea is **static stability**: pre-provision the spare capacity *before* the failure rather than launching it in response. Launching new capacity during an incident depends on a **control plane** (the APIs that create and change resources). Control planes are more complex than **data planes** (the parts that serve traffic), so they are statistically more likely to be impaired at exactly the wrong moment. Static stability costs more but removes that dependency.

Rule of thumb: **HA minimizes downtime, FT eliminates it, and FT costs more.**

### Disaster recovery (DR)

**Disaster recovery** is about getting the **entire workload** back after a large event: a Region-wide outage, a ransomware attack, an operator deleting the production database. DR is measured with two business-defined numbers:

- **RPO (Recovery Point Objective):** the maximum acceptable time since the last recovery point, i.e. **how much data you can afford to lose**.
- **RTO (Recovery Time Objective):** the maximum acceptable delay between the interruption and restored service, i.e. **how long you can be down**.

```mermaid
flowchart LR
    A["Last good recovery point"] -->|"RPO: data lost"| B["Disaster strikes"]
    B -->|"RTO: downtime"| C["Service restored"]
```

### HA is not DR

The two share techniques (multiple locations, monitoring, automatic failover), but **HA protects components while DR protects the whole workload, including its data**. The key consequence: **continuous replication copies destructive changes too**. If you delete or corrupt data on the primary, a synchronous standby faithfully deletes or corrupts its copy within milliseconds. Only a **point-in-time backup** (snapshots, versioning, PITR) can undo that. So the answer to the first pre-question is no, the standby does not save you; a backup does.

## The four DR strategies

AWS groups DR into four approaches, ordered from cheapest and slowest to most expensive and fastest:

```mermaid
flowchart LR
    BR["Backup and restore"] --> PL["Pilot light"] --> WS["Warm standby"] --> AA["Multi-site active/active"]
```

1. **Backup and restore.** Back up data, copy it to the recovery Region, and on disaster **redeploy everything** from infrastructure as code. Cheapest, slowest. Backup frequency sets the RPO. For example, RDS point-in-time recovery uploads transaction logs to S3 every five minutes, so its RPO is roughly 5 minutes, but RTO includes rebuilding the whole stack.
2. **Pilot light.** Data is **continuously replicated** and core infrastructure (databases, storage) is always on in the recovery Region. Application servers are defined but **switched off** (ideally not deployed at all). On failover you deploy or start them and scale up. It **cannot serve traffic** until you act.
3. **Warm standby.** A **scaled-down but fully functional** copy runs all the time. It **can serve traffic immediately** at reduced capacity, and failover means only scaling up. That is the precise difference from pilot light.
4. **Multi-site active/active.** Full workloads run in several Regions and **all serve traffic**. Recovery time can be near zero for most disasters. **Hot standby** is the active/passive variant, where only one Region takes traffic. Data corruption still requires backups, so RPO for that case is never zero.

A common rule of thumb, not an AWS guarantee: backup and restore is measured in hours, pilot light in tens of minutes, warm standby in minutes, and active/active in near real time.

**On the exam:** you may see **CloudEndure Disaster Recovery**. **As of 2026,** the service is **AWS Elastic Disaster Recovery (DRS)**. It replicates servers at block level into a low-cost staging area (a pilot light pattern) and AWS states an RPO measured in seconds and an RTO in minutes.

## When to use what

- **HA** for nearly every production workload: multi-AZ, a load balancer, auto scaling.
- **FT** where any interruption is unacceptable, such as payment switching or life-safety systems, and the budget allows true spares.
- **DR** is always needed in some form, at least **backups** against data loss. Climb the strategy ladder only as far as RTO and RPO require.
- **Fail over using data-plane actions** (for example, DNS health checks shifting traffic) rather than control-plane calls that create resources in the middle of an incident.

Related lessons: [[aws-001-shared-responsibility-global-infrastructure|AZs and Regions]], [[aws-047-route53-health-checks-failover|Route 53 failover]], [[aws-053-rds-backups-restore|RDS backups and PITR]].

## Worked scenario: choosing a strategy

Requirements: **RPO 15 minutes, RTO 4 hours** after a Region outage, minimal cost. The app is an ALB, 6 EC2 instances and a 500 GB RDS database in `us-east-1`.

| Strategy | Meets RPO 15 min? | Meets RTO 4 h? | Always-on cost in DR Region |
|---|---|---|---|
| Backup and restore, daily snapshot copied | No: up to 24 h of data lost | Maybe | Storage only |
| Backup and restore, continuous backup + cross-Region copy | Possibly, if copies land often enough | Only if the IaC rebuild is tested well under 4 h | Storage only |
| Pilot light: cross-Region read replica, servers off | Yes, as long as the asynchronous replica lag stays well under 15 min | Yes: promote replica, launch 6 instances | One DB instance |
| Warm standby: replica + 2 small instances | Yes | Yes, with margin | DB + 2 instances |

**Pilot light** is the cheapest option that safely meets both targets. Backup and restore is cheaper but only fits if you can prove recovery-point frequency and rebuild time. Warm standby buys RTO margin you weren't asked for. Whatever you choose, keep **point-in-time backups** as well, because replication alone does not protect against corruption.

## Exam tips & traps

- **Stem keywords:** "minimize downtime", "automatically recover" → **HA** (multi-AZ). "No interruption", "continue operating during component failure" → **FT**. "Region outage", "RPO / RTO" → **DR strategy**.
- **Pilot light vs warm standby:** pilot light **can't serve traffic** without action; warm standby **can**, at reduced capacity.
- **Classic wrong answer:** "Multi-AZ replication protects against accidental deletion". It replicates the deletion. You need backups, versioning or PITR.
- **Cheapest that meets the RTO/RPO** is the usual stem. Don't choose active/active unless near-zero RTO is demanded.
- **Numbers:** 99.99% ≈ 52 min/year, 99.9% ≈ 8 h 45 min/year. Hard dependencies multiply availability down, and independent redundant copies multiply failure rates down.
- **CloudEndure DR = AWS Elastic Disaster Recovery** (pilot light style, RPO in seconds).
