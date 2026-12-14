---
id: aws-106-cloudwatch-core
domain: aws
title: "CloudWatch Core: Metrics, Alarms and Logs"
order: 37
section: "Elastic Compute Cloud (EC2)"
sources:
  - https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/cloudwatch_concepts.html
  - https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/publishingMetrics.html
  - https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/CloudWatch_Alarms.html
  - https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/alarm-evaluation.html
  - https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/alarm-actions.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/viewing_metrics_with_cloudwatch.html
  - https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/alarm-promql.html
  - https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/alarms-and-missing-data.html
  - https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/alarm-combining.html
  - https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/Alarm-On-Logs.html
  - https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/cloudwatch-and-eventbridge.html
  - https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/CloudWatch-Unified-Cross-Account.html
  - https://docs.aws.amazon.com/AmazonCloudWatch/latest/logs/Working-with-log-groups-and-streams.html
  - https://docs.aws.amazon.com/AmazonCloudWatchLogs/latest/APIReference/API_PutRetentionPolicy.html
  - https://docs.aws.amazon.com/AmazonCloudWatch/latest/logs/MonitoringLogData.html
  - https://docs.aws.amazon.com/AmazonCloudWatch/latest/logs/Subscriptions.html
  - https://docs.aws.amazon.com/AmazonCloudWatch/latest/logs/S3Export.html
  - https://docs.aws.amazon.com/AmazonCloudWatch/latest/logs/AnalyzingLogData.html
  - https://docs.aws.amazon.com/AmazonCloudWatch/latest/logs/CloudWatch_Logs_Log_Classes.html
  - https://docs.aws.amazon.com/AmazonCloudWatch/latest/logs/cloudwatch_limits_cwl.html
  - https://docs.aws.amazon.com/AmazonCloudWatch/latest/logs/CloudWatchLogs_Centralization.html
preQuestions:
  - "You create a CloudWatch alarm on an EC2 instance's CPUUtilization (threshold 80%, one 5-minute period, SNS action), and the CPU stays above 80% for the next three hours. How many notifications do you receive?"
  - "A log group already holds a week of lines containing ERROR. Today you create a metric filter that counts ERROR. Does the new metric show last week's errors?"
---
# CloudWatch Core: Metrics, Alarms and Logs

## The problem: three kinds of signal

A running system produces **numbers over time** (CPU, request count), **text lines** (application logs) and **discrete events** (an instance stopped). **Amazon CloudWatch** stores the first two and raises alarms on them:

- **Metrics**: time series of numeric data points.
- **Logs** (CloudWatch Logs): log events, searchable and convertible into metrics.
- **Alarms**: watch a metric and trigger an action.

```mermaid
flowchart LR
  src["EC2, RDS, ALB, your app"] -->|"data points"| met["Metrics"]
  src -->|"log events"| logs["Logs: log groups"]
  logs -->|"metric filter"| met
  logs -->|"subscription filter"| dest["Kinesis, Firehose, Lambda"]
  logs -->|"Logs Insights"| q["Interactive queries"]
  met --> alm["Alarm: OK, ALARM, INSUFFICIENT_DATA"]
  alm --> act["SNS, EC2 action, Auto Scaling, Lambda"]
  alm -->|"state change event"| eb["EventBridge"]
```

Discrete events are routed by **EventBridge** ([[aws-069-eventbridge-step-functions|EventBridge]]), covered at the end. Who made an API call is **CloudTrail** ([[aws-105-cloudtrail|CloudTrail]]).

## Metrics: namespace, name, dimensions

A metric is identified by **namespace + name + dimensions**.

- A **namespace** is a container, so different applications don't mix. AWS uses `AWS/<service>` (for example `AWS/EC2`). There is **no default namespace** for custom metrics.
- A **dimension** is a name/value pair that is part of the identity, such as `InstanceId=i-0abc`. A metric can have up to **30**. **Every unique combination is a separate metric**, and CloudWatch does **not** aggregate across dimensions for custom metrics. You can only query combinations you actually published.
- Metrics are **Regional**, **cannot be deleted**, and expire on their own after **15 months** without new data. Publishers using the same namespace and dimensions feed the **same** metric.

**Resolution.** **Standard** resolution is 1-minute data. **High resolution** is 1-second data and exists only for **custom** metrics (`PutMetricData`). Valid periods are 1, 5, 10, 30 or any multiple of 60 seconds.

**Retention is tiered, and old data is rolled up:**

| Data point period | Kept for |
|---|---|
| Under 60 seconds (high resolution) | **3 hours** |
| 60 seconds | **15 days** |
| 300 seconds (5 minutes) | **63 days** |
| 3,600 seconds (1 hour) | **455 days** (15 months) |

So 1-minute data is queryable at 1-minute detail for 15 days. After that you only get 5-minute resolution, and after 63 days only hourly. Planning to "see a 1-minute spike from two months ago" fails.

**EC2 default metrics.** EC2 publishes CPU, network, disk I/O and status checks from the hypervisor: every 5 minutes (basic) or 1 minute (detailed), with status checks every minute either way. Memory and disk space are invisible to it. That needs the agent, covered in [[aws-038-cloudwatch-agent|the next lesson]].

## Alarms: states, evaluation, actions

An alarm watches one metric (or a metric math expression) and is always in one of three states:

- **OK**: within the threshold.
- **ALARM**: breaching.
- **INSUFFICIENT_DATA**: just started, or the metric has no data.

**Evaluation settings.** *Period* is the length of each data point. *Evaluation Periods* (N) is how many recent data points to look at. *Datapoints to Alarm* (M) is how many of those N must breach. M of N does not need consecutive breaches. CloudWatch re-evaluates every minute on a sliding window.

![Alarm graph: three consecutive periods over the threshold put the alarm in ALARM, while a single spike does not](https://docs.aws.amazon.com/images/AmazonCloudWatch/latest/monitoring/images/alarm_graph.png)
*Figure: An alarm with 3 evaluation periods. Source: [CloudWatch user guide: Alarm evaluation](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/alarm-evaluation.html)*

**Choose the alarm period at least as long as the metric's resolution.** A basic-monitoring EC2 metric arrives every 5 minutes, so use a period of 300 seconds or more. **High-resolution alarms** (sub-minute periods of 10 or 30 seconds) cost more. One AWS page also lists 20 seconds.

**Actions.** An alarm can notify **SNS** ([[aws-070-sns|SNS]]), invoke **Lambda**, run **EC2 actions** (stop, terminate, reboot, **recover**), scale an **Auto Scaling group** ([[aws-066-asg-policies-hooks-health|ASG policies]]), or open a Systems Manager **OpsItem** or **Incident Manager** incident. Most can be attached to a transition into OK, ALARM or INSUFFICIENT_DATA (OpsItems and incidents: ALARM only).

That answers the first pre-question: **one** notification. Actions fire only on a **state transition**, not while the alarm stays in a state. The exception is **Auto Scaling** actions, which repeat every minute while the alarm stays in ALARM, so the scaling request is repeated.

**Missing data.** Choose how a missing data point counts: `notBreaching`, `breaching`, `ignore` (keep the current state) or `missing` (the **default**: INSUFFICIENT_DATA if every point is missing). A metric that only reports on error (such as throttled requests) needs `notBreaching`. A heartbeat metric usually wants `breaching`.

**Composite alarms** combine other alarms with a rule: `AND`, `OR`, `NOT` and `AT_LEAST`. For example, `ALARM(HighCpu) AND ALARM(HighLatency)` pages the team only when both are bad, which **cuts alert noise**. A composite alarm can monitor up to 100 alarms, but it can only notify SNS, invoke Lambda or create OpsItems and incidents. It **cannot run EC2 or Auto Scaling actions**.

**As of 2026**, AWS also offers **log alarms** (an alarm on the scheduled results of a Logs Insights query, with no metric filter needed) and PromQL alarms. The exam still expects metric filter plus metric alarm.

## Logs: filters, streaming, queries

The structure (event, stream, group) and the agent that ships files are in the agent lesson. What follows is what you do with logs.

- **Retention** is set per log group. Log data is kept **indefinitely** unless you set it. Choices run from 1 day to 3,653 days (10 years). An **account-level retention policy** can override groups by name prefix.
- **Metric filter**: a pattern that turns matching log events into a **metric**, so you can alarm on text. It is **not retroactive**: only events that arrive **after** the filter exists produce data points. That answers the second pre-question: no, last week's errors are never counted. Set a `defaultValue` of 0 so periods with logs but no match report a zero (a period with no logs at all still has no data point). Up to 100 filters per log group.
- **Subscription filter**: a **real-time feed** of matching events, delivered in gzip batches (usually in under three minutes) to **Kinesis Data Streams**, **Data Firehose** or **Lambda** (and OpenSearch). Up to **5 per log group**. Firehose is the usual route to S3 or a SIEM, and Kinesis covers the streaming side.
- **Export to S3**: a **batch** task for a time range. AWS recommends against using it to archive continuously. Use a subscription for that.
- **Logs Insights**: interactive queries with a pipe syntax, billed by **data scanned**. It auto-discovers fields in CloudTrail, VPC, Route 53 and Lambda logs and JSON logs.

```text
fields @timestamp, @message
| filter @message like /ERROR/
| stats count() by bin(5m)
| sort @timestamp desc
```

- **Log classes**: **Standard** is full-featured. **Infrequent Access** costs less to ingest and suits forensics, but has **no metric filters, subscription filters or Live Tail**. The class **cannot be changed** after creation. **As of 2026**, AWS has renamed it **Essentials** (the old value is still accepted).

## Many accounts: cross-account observability

Instead of logging in to 40 accounts, designate a **monitoring account** and link **source accounts** to it. In the monitoring account you create a **sink**, and each source account creates a **link** to it (the Observability Access Manager, OAM). The monitoring account then sees **metrics** (all namespaces or a subset), **log groups**, X-Ray traces and more, and can run Logs Insights and create alarms on source-account metrics. Key facts:

- It is **per Region**.
- Use **AWS Organizations** to onboard an OU or the whole organization, so new accounts join automatically.
- Logs and metrics sharing has **no extra cost**.
- A source account can share with up to 5 monitoring accounts.

**As of 2026**, Logs **centralization** rules can also *copy* new log data from many accounts into a central one.

## CloudWatch and EventBridge

CloudWatch sends an event to EventBridge whenever an **alarm changes state**, so a rule can route it to any target, not just SNS. A **threshold over time on a number** means an alarm. A **discrete event** (an instance stopped, an API call) means an EventBridge rule. They chain: alarm, state-change event, EventBridge, target.

## Worked scenario: alert on errors, page only when it matters

```bash
aws logs put-metric-filter --log-group-name /app/prod --filter-name Errors \
  --filter-pattern '"ERROR"' \
  --metric-transformations metricName=ErrorCount,metricNamespace=MyApp,metricValue=1,defaultValue=0

aws cloudwatch put-metric-alarm --alarm-name HighErrors --namespace MyApp \
  --metric-name ErrorCount --statistic Sum --period 300 --evaluation-periods 3 \
  --datapoints-to-alarm 2 --threshold 10 --comparison-operator GreaterThanThreshold \
  --treat-missing-data notBreaching

aws cloudwatch put-composite-alarm --alarm-name PageOnCall \
  --alarm-rule 'ALARM(HighErrors) AND ALARM(HighLatency)' \
  --alarm-actions arn:aws:sns:us-east-1:111122223333:oncall
```

Here a 2-of-3 alarm ignores a single noisy period, and `notBreaching` treats quiet periods as healthy. The composite alarm sends SNS only when errors **and** latency are bad.

## Exam tips & traps

- **Stem keywords**: "monitor performance", "alarm when CPU exceeds", "notify when" mean **CloudWatch alarm plus SNS**. "Trigger when a log contains X" means **metric filter plus alarm**. "Stream logs to another system" means a **subscription filter**.
- **Classic wrong answers**: **CloudTrail** or **Config** for performance monitoring. EC2 **detailed monitoring** for memory (it only makes the default metrics 1-minute).
- **Alarms act only on state changes.** The exception is Auto Scaling actions. Composite alarms cannot do EC2 or Auto Scaling actions.
- **Metric filters are not retroactive.** For old logs, use **Logs Insights** or export to S3.
- **Retention numbers**: under 60 seconds for 3 hours, 1 minute for 15 days, 5 minutes for 63 days, 1 hour for 455 days. Logs are kept forever by default.
- **High-resolution** means 1-second custom metrics, and sub-minute alarm periods (10 or 30 seconds) cost more.
- **Cross-account**: a monitoring account linked to source accounts through a sink and links, per Region. Use Organizations to onboard.
