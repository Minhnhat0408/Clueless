---
id: aws-107-cost-management
domain: aws
title: "Cost Management: Which Tool Answers Which Cost Question"
order: 96
section: "Security, Deployment & Operations"
sources:
  - https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-managing-costs.html
  - https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-controls.html
  - https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-action-configure.html
  - https://docs.aws.amazon.com/cost-management/latest/userguide/ce-what-is.html
  - https://docs.aws.amazon.com/cost-management/latest/userguide/ce-forecast.html
  - https://docs.aws.amazon.com/cost-management/latest/userguide/ri-recommendations.html
  - https://docs.aws.amazon.com/savingsplans/latest/userguide/sp-recommendations.html
  - https://docs.aws.amazon.com/cur/latest/userguide/what-is-cur.html
  - https://docs.aws.amazon.com/cur/latest/userguide/what-is-data-exports.html
  - https://docs.aws.amazon.com/cur/latest/userguide/dataexports-migrate.html
  - https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/cost-alloc-tags.html
  - https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/custom-tags.html
  - https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/aws-tags.html
  - https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/cost-allocation-backfill.html
  - https://docs.aws.amazon.com/compute-optimizer/latest/ug/what-is-compute-optimizer.html
  - https://docs.aws.amazon.com/compute-optimizer/latest/ug/metrics.html
  - https://docs.aws.amazon.com/compute-optimizer/latest/ug/enhanced-infrastructure-metrics.html
  - https://docs.aws.amazon.com/compute-optimizer/latest/ug/account-opt-in.html
  - https://docs.aws.amazon.com/cost-management/latest/userguide/manage-ad.html
  - https://aws.amazon.com/aws-cost-management/aws-budgets/pricing/
preQuestions:
  - "A cost budget has a notification at 100% of a $1,000 monthly limit. When the email arrives, is the month's spend exactly $1,000? And can the budget, by itself, stop spend from going higher?"
  - "You tagged resources with `Project=Atlas` from March, but only activated the tag in the Billing console on 1 June. Can Cost Explorer group March's costs by that tag?"
---
# Cost Management: Which Tool Answers Which Cost Question

## The problem: one bill, five different questions

An AWS bill is a long list of usage lines. The questions people ask about it are very different: *Will we overspend this month? Where did the money go? Which team owns it? Which instance is oversized? What should we commit to?* Each question has its own tool, and the exam is mostly about picking the right one. The tools sit in the **Billing and Cost Management** console.

| Question | Tool |
|---|---|
| "Alert me, or act, when spend or usage crosses a limit" | **AWS Budgets** |
| "Show and forecast my spend, grouped by service, account or tag" | **Cost Explorer** |
| "Give me every line item, hourly, so I can query it" | **Cost and Usage Report** (CUR) / **Data Exports** |
| "Split the bill by team or project" | **Cost allocation tags** |
| "Which resources are oversized or idle?" | **Compute Optimizer** |
| "What commitment should I buy?" | **Cost Explorer** (RI recommendations) and **Savings Plans Recommendations** |

## AWS Budgets: alerts and actions

A **budget** is a threshold you define, checked against your costs or usage. The types:

- **Cost budget**: spend against a dollar limit (for example monthly, or a custom period such as a three-month project).
- **Usage budget**: units, such as EC2 hours or GB stored.
- **RI and Savings Plans utilization budgets**: alert when a commitment is *under-used*, because the percentage falls below your threshold.
- **RI and Savings Plans coverage budgets**: alert when too little of your usage is *covered* by commitments.

Each alert triggers on **actual** spend or on **forecasted** spend, so you can be warned before you cross the line. Notifications go to **email**, an **SNS topic**, or both. Budgets information updates **up to three times a day**, typically 8 to 12 hours apart, so an alert always lags the real usage. AWS says plainly that spend can keep rising after the notification. That answers the first pre-question: the spend at alert time can be **above** the threshold, and an alert alone stops nothing.

To act, attach a **budget action** to an alert. It runs automatically or after your manual approval, and can:

- apply an **IAM policy** (for example a deny on launching new EC2 resources);
- attach an **SCP** (only from the organization's **management account**; see [[aws-008-organizations-scps-rcps|SCPs]]);
- target specific **EC2 or RDS instances** (not instances in another account).

Notifications are free. Your first two action-enabled budgets are free, and each further one costs about $0.10 per day (check the pricing page).

## Cost Explorer: view, forecast, recommend

**Cost Explorer** is the graph-and-filter tool. It shows up to **13 months** of history, the current month, and a forecast **18 months** ahead. Forecasts are statistical, based on past usage, with an **80% prediction interval**. If there is under one full billing cycle of data, there is no forecast. The UI is free. Each paginated API request costs $0.01, and you can't disable Cost Explorer once enabled. Data refreshes at least every 24 hours.

It also generates **purchase recommendations**:

- **Reservation recommendations** (EC2, RDS, ElastiCache, OpenSearch, Redshift, MemoryDB, DynamoDB) are computed from your **On-Demand** usage over the last **7, 30 or 60 days**. Usage already covered by RIs, Savings Plans or Spot is excluded, and Cost Explorer does *not* forecast: it assumes the past repeats.
- **Savings Plans recommendations** are likewise computed from your past usage, under Savings Plans, Recommendations in the console, and show estimated monthly savings.

How Savings Plans and RIs actually work is in [[aws-034-ec2-purchase-options-part-1|EC2 purchase options, part 1]]. For databases see the Reserved DB instances section of [[aws-051-rds-architecture|RDS architecture]]. Here you only need to know where the *recommendation* comes from.

## CUR and Data Exports: the raw lines

The **Cost and Usage Report (CUR)** is the most comprehensive dataset: one line per unique combination of product, usage type and operation, by hour, day or month, delivered to **your S3 bucket** (CSV or Parquet), refreshed at least daily, and cumulative through the month. You query it with **Athena**, load it into **Redshift** or visualize it in **QuickSight**.

**On the exam**, "detailed, hourly, resource-level cost data, queried with Athena" means CUR. **As of 2026**, AWS's guidance is that **CUR 2.0, created through AWS Data Exports**, is "the new and recommended way" to get this data. It has a fixed schema (legacy CUR's columns vary month to month), supports basic SQL column selection and row filters, and Data Exports also offers FOCUS and carbon-emissions tables. Legacy CUR is still listed as a legacy data export type, so the destination is the same: S3 plus Athena.

## Cost allocation tags: who spent it

A **tag** is a key-value label. A **cost allocation tag** is a tag you *activate* for billing so that it appears in Cost Explorer, Budgets and CUR. Two kinds:

- **User-defined tags** (shown with a `user:` prefix in the cost allocation report): you create and apply them.
- **AWS-generated tags**, with the reserved `aws:` prefix, such as `aws:createdBy` (who created the resource, populated only in some Regions). AWS applies them only after you activate them, and only to resources created afterwards.

Three traps follow from the mechanism:

1. **Activation is a separate step**, done by the **management account** (or a standalone account). Tags can take up to 24 hours to appear.
2. **Tags are not retroactive.** Cost data is tagged from activation. A **backfill** can request up to **12 months**, once per 24 hours, but only works if the tag was *already on the resource* during those months. That answers the second pre-question: March costs are only groupable if `Project` was on the resources in March **and** you run the backfill.
3. An untagged resource still appears in the report, just without a value in the tag column.

## Compute Optimizer: right-sizing

**Compute Optimizer** analyzes resource configuration and **CloudWatch** utilization to recommend a better size, or flag idle resources. It covers EC2, Auto Scaling groups, EBS, Lambda, ECS on Fargate, RDS/Aurora and more. You must **opt in** first. The default lookback is **14 days**, and the paid **enhanced infrastructure metrics** option extends it to **93 days**. Memory is not a default EC2 metric, so memory-aware recommendations need memory data from CloudWatch (see [[aws-038-cloudwatch-agent|the CloudWatch agent]]) or a partner tool.

**Cost Anomaly Detection** (outside the exam list) uses machine learning on your spend and alerts you about unusual spikes, by email or SNS. It is the "something weird happened" tool, not a limit.

```mermaid
flowchart TD
  q{"What do you need?"}
  q -->|"Alert or act at a limit"| b["Budgets"]
  q -->|"Explore, forecast, find a commitment"| ce["Cost Explorer"]
  q -->|"Line items in S3, SQL"| cur["CUR / Data Exports"]
  q -->|"Split cost by team"| tag["Activate cost allocation tags"]
  q -->|"Resize or remove resources"| co["Compute Optimizer"]
  q -->|"Spot an unexpected spike"| cad["Cost Anomaly Detection"]
```

## Worked scenario: a dev account that must not run away

Goal: email the team at 80% of a $500 month, and block new EC2 launches at 100% forecast. Illustrative CLI input (`aws budgets create-budget`):

```json
{
  "BudgetName": "dev-monthly",
  "BudgetType": "COST",
  "TimeUnit": "MONTHLY",
  "BudgetLimit": { "Amount": "500", "Unit": "USD" }
}
```

```json
[
  { "Notification": { "NotificationType": "ACTUAL", "ComparisonOperator": "GREATER_THAN",
                      "Threshold": 80, "ThresholdType": "PERCENTAGE" },
    "Subscribers": [ { "SubscriptionType": "EMAIL", "Address": "dev-team@example.com" } ] },
  { "Notification": { "NotificationType": "FORECASTED", "ComparisonOperator": "GREATER_THAN",
                      "Threshold": 100, "ThresholdType": "PERCENTAGE" },
    "Subscribers": [ { "SubscriptionType": "SNS", "Address": "arn:aws:sns:us-east-1:111122223333:cost-alerts" } ] }
]
```

Then add a budget action on the forecast alert that applies a deny-`ec2:RunInstances` IAM policy, with manual approval so a human confirms it. Existing instances keep running: this only blocks *new* spend.

## Exam tips & traps

- **"Notify when cost exceeds / is forecast to exceed a threshold"** → **Budgets**. **"Visualize and forecast"** → **Cost Explorer**.
- **"Detailed hourly line items, query with Athena"** → **CUR** (**CUR 2.0 in Data Exports** as of 2026).
- **"Allocate cost to a project or team"** → **cost allocation tags**, and **you must activate them** (management account). Tags are not retroactive.
- **"Underused EC2 / right-size"** → **Compute Optimizer**, after opt-in. It recommends sizes. Cost Explorer recommends commitments to buy.
- Classic wrong answer: "a budget stops spending". It alerts, and optionally runs an action, with a lag of up to a day. Only IAM/SCP/instance actions limit new spend.
- **"Recommend a Savings Plan or RI purchase"** → **Cost Explorer** reservation recommendations (7, 30 or 60 days of On-Demand usage) and **Savings Plans Recommendations**, both in the Billing and Cost Management console.
- Numbers: Cost Explorer **13 months back, 18 forward**; Budgets updates **up to 3 times a day**; Compute Optimizer **14 days** (93 enhanced); tag backfill **12 months**.
