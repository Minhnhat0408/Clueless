---
id: aws-038-cloudwatch-agent
domain: aws
title: "CloudWatch Agent: System & Application Logging on EC2"
order: 38
section: "Elastic Compute Cloud (EC2)"
sources:
  - https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/Install-CloudWatch-Agent.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/viewing_metrics_with_cloudwatch.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/manage-detailed-monitoring.html
  - https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/prerequisites.html
  - https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/create-cloudwatch-agent-configuration-file-wizard.html
  - https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/installing-cloudwatch-agent-ssm.html
  - https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/metrics-collected-by-CloudWatch-agent.html
  - https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/start-CloudWatch-Agent-on-premise-SSM-onprem.html
  - https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/CloudWatch-Agent-Configuration-File-Details.html
  - https://docs.aws.amazon.com/AmazonCloudWatch/latest/logs/CloudWatchLogsConcepts.html
  - https://docs.aws.amazon.com/AmazonCloudWatch/latest/logs/Working-with-log-groups-and-streams.html
  - https://docs.aws.amazon.com/AmazonCloudWatch/latest/logs/AgentReference.html
  - https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/publishingMetrics.html
  - https://docs.aws.amazon.com/AmazonCloudWatch/latest/APIReference/API_PutMetricData.html
  - https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/CloudWatch-Agent-custom-metrics-statsd.html
  - https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/CloudWatch-Agent-custom-metrics-collectd.html
preQuestions:
  - "You enable detailed monitoring on an EC2 instance. Does CloudWatch now show its memory utilisation?"
  - "You want an alarm when an instance's root volume is 90% full. Which default EC2 metric do you alarm on?"
---
# CloudWatch Agent: System & Application Logging on EC2

## The problem: CloudWatch sees the instance from the outside

Every EC2 instance sends metrics to CloudWatch without any setup. They come from the **hypervisor**, the virtualisation layer under your instance, and from the EC2 control plane, in the `AWS/EC2` namespace:

- `CPUUtilization`;
- `NetworkIn` and `NetworkOut`, plus packet counts;
- `DiskReadOps`, `DiskReadBytes` and friends, for **instance store** volumes only;
- `EBSReadOps`, `EBSWriteBytes` and friends, for EBS I/O on Nitro instances;
- the status checks `StatusCheckFailed_System`, `StatusCheckFailed_Instance` and `StatusCheckFailed_AttachedEBS`;
- CPU credits for burstable instances, and `MetadataNoToken` (calls to IMDSv1).

What is missing is anything that only the **operating system** knows. The hypervisor sees that memory pages are allocated, but not how the OS uses them. It sees disk *I/O*, but not how full a filesystem is. It cannot read `/var/log/secure` or your application's log file.

So:

- **Memory utilisation**: not collected by default.
- **Disk space used**: not collected. `DiskReadBytes` and `EBSReadOps` measure activity, not free space.
- **Log files**: not collected.

**Basic monitoring**, the free default, publishes status checks every **1 minute** and the other metrics every **5 minutes**. **Detailed monitoring** costs extra per metric and publishes the *same* default metrics every **1 minute**. On the exam, detailed monitoring = the same metrics every 1 minute: it changes the period, not the list. As of 2026, instances with detailed monitoring can also be associated with optional **metric categories** that add 10-second CPU utilisation (`CPUUtilization10Sec`) and GPU metrics, but still no OS memory or disk-space metrics. That answers the first pre-question: no, detailed monitoring never adds memory. The second: there is no default metric for disk space. You need the agent.

## The mechanism: an agent inside the instance

The **CloudWatch agent** (sometimes called the unified agent) is AWS's open-source agent, MIT-licensed. You install it inside the instance or on an on-premises server. It reads OS counters and log files, then sends:

- **in-guest metrics** such as `mem_used_percent`, `disk_used_percent` and `swap_used_percent` to CloudWatch, in the **`CWAgent`** namespace by default. They are **billed as custom metrics**.
- **log events** from files you list, to **CloudWatch Logs**.

```mermaid
flowchart LR
  subgraph EC2["EC2 instance"]
    os["OS and app: memory, disk, log files"] --> ag["CloudWatch agent"]
  end
  ps["Parameter Store: AmazonCloudWatch-linux config"] -->|"fetch config"| ag
  role["Instance role: CloudWatchAgentServerPolicy"] -.->|"temporary credentials"| ag
  ag -->|"metrics, CWAgent namespace"| cwm["CloudWatch Metrics"]
  ag -->|"log events"| cwl["CloudWatch Logs"]
  cwl -->|"metric filter"| cwm
  cwm --> al["CloudWatch alarm, then SNS or Auto Scaling"]
```

### Step by step

1. **Permissions.** Attach an instance role with the managed policy **`CloudWatchAgentServerPolicy`**. It allows publishing metrics, creating and writing log groups and streams, and reading the agent's configuration from Parameter Store, **but only for parameter names that begin with `AmazonCloudWatch-`**. A config stored as `/myteam/cw-config` produces `AccessDenied` on `GetParameter`. On-premises servers cannot use an instance role, so they use an IAM user's keys. (Roles are covered in [[aws-006-iam-roles-deep-dive|IAM Roles Deep Dive]].)
2. **Install.** Install the package by hand, or across a fleet with **Systems Manager Run Command**: the document `AWS-ConfigureAWSPackage` with the package name `AmazonCloudWatchAgent`.
3. **Configure.** The **configuration wizard** builds a JSON config. Even its **Basic** Linux metric set includes `mem_used_percent` and `disk_used_percent`. Disk metrics have a `Partition` dimension, so every partition is its own custom metric. The wizard also asks which log files to collect and offers to store the config in **[[aws-039-ssm-parameter-store|Parameter Store]]**.
4. **Start.** Run the SSM document `AmazonCloudWatch-ManageAgent` with the `configure` action and `ssm` as the config source. Every instance then pulls the same config.
5. **Network.** The agent calls the CloudWatch, CloudWatch Logs and EC2 endpoints over HTTPS, plus SSM if you use Parameter Store. A private subnet needs a NAT gateway or **interface VPC endpoints** (see [[aws-082-vpc-endpoints|VPC Endpoints]]).

**The older agent.** Old material mentions the **CloudWatch Logs agent**, which is logs-only. It is **deprecated**, and AWS says that if you use **IMDSv2** you *must* use the newer unified agent. In questions, always choose the CloudWatch agent.

### Custom application metrics

Memory and disk come from the OS, but sometimes you want a number only your **application** knows, such as queue depth, orders per minute or cache hit rate. There are two routes into CloudWatch (alarms, namespaces and statistics are in [[aws-106-cloudwatch-core|CloudWatch core]]):

- **Call `PutMetricData` yourself.** The application, or a script using the AWS CLI or an SDK, publishes a data point to a namespace of your choice, and CloudWatch creates the metric if it doesn't exist. The caller needs the `cloudwatch:PutMetricData` permission, so on EC2 the **instance role** supplies it. You can mark a metric **high resolution** (1-second granularity), and every call is billed. Timestamps may be up to **two weeks** in the past and **two hours** in the future.
- **Send StatsD or collectd data to the agent.** The agent can listen for **StatsD** (a UDP listener on port **8125** by default, enabled with a `"statsd": {}` entry under `metrics_collected` in the agent config) on Linux and Windows. It can also act as a server for **collectd**, on **Linux only**. Your code uses an ordinary StatsD client, and the agent aggregates the readings (every **60 seconds** by default) and publishes them. The app needs no AWS SDK and no credentials, because the agent holds them.

**As of 2026**, the CloudWatch docs say that for **new** implementations OpenTelemetry is recommended for publishing custom metrics. `PutMetricData`, StatsD and collectd are still what the exam describes.

## CloudWatch Logs structure

- **Log event**: one record, a timestamp and a message.
- **Log stream**: the events from one source, for example `/var/log/secure` on one instance.
- **Log group**: streams that share **retention, monitoring and access-control** settings, for example `/var/log/secure` from every web server.
- **Retention**: by default, log data is kept **indefinitely**. Set a retention period per log group to control cost.
- **Metric filter**: a pattern on a log group that turns matching events into a CloudWatch metric. This is how you alarm on log *content*, such as "more than 5 `Failed password` lines in 5 minutes".

## Consequences and trade-offs

- **Cost.** Agent metrics are custom metrics, and every partition, process or dimension multiplies them. Log ingestion and storage are also billed. Collect what you will actually alarm on or debug with.
- **Operational dependency.** If the agent stops, metrics stop. An alarm on missing data can catch that.
- **Choosing the tool.**

| Need | Tool |
|---|---|
| CPU, network, status every 5 minutes | Default basic monitoring |
| The same metrics every minute | Detailed monitoring |
| Memory, disk space, swap, processes | CloudWatch agent |
| OS or application log files | CloudWatch agent to CloudWatch Logs |
| On-premises server metrics in CloudWatch | CloudWatch agent with IAM user credentials |
| Lambda or ECS `awslogs` output | Built-in integration, no agent |

**As of 2026**, the agent documentation also describes OpenTelemetry-based configuration models alongside the classic one. The exam assumes the classic model: `CWAgent` namespace and custom-metric billing.

## Worked scenario: scaling on memory for 200 instances

A Java service in an Auto Scaling group runs out of memory long before its CPU is busy, so CPU-based scaling fails. The team:

1. Adds `CloudWatchAgentServerPolicy` to the launch template's instance role.
2. Stores the agent config in Parameter Store as `AmazonCloudWatch-linux`, with `mem_used_percent` aggregated by `AutoScalingGroupName` and `/opt/app/logs/app.log` sent to the log group `/app/prod`.
3. Installs and starts the agent at boot from user data, or with Run Command for existing instances.

```bash
sudo /opt/aws/amazon-cloudwatch-agent/bin/amazon-cloudwatch-agent-ctl \
  -a fetch-config -m ec2 -s -c ssm:AmazonCloudWatch-linux
# Output (illustrative): Successfully fetched the config ... amazon-cloudwatch-agent started
```

4. Creates a target tracking policy on `CWAgent` `mem_used_percent` per ASG, aiming at 70%.
5. Adds a metric filter on `/app/prod` for `OutOfMemoryError`, with an alarm to SNS.

## Exam tips & traps

- **Stem keywords**: "memory utilisation", "disk space", "swap", "collect application logs from EC2" point to the **CloudWatch agent**. "Install and configure the agent on hundreds of instances" points to **SSM Run Command plus a config in Parameter Store**.
- **Classic wrong answer**: "enable detailed monitoring to see memory". Detailed monitoring is faster, not deeper.
- **Disk trap**: `DiskReadBytes` and `EBSReadOps` are I/O, not free space. Use `disk_used_percent`.
- **Agent installed but no data**: check the instance role (`CloudWatchAgentServerPolicy`), the `AmazonCloudWatch-` parameter prefix and the network path (NAT or VPC endpoints).
- **Alert on words in logs**: use a **metric filter** on the log group, then an alarm.
- **Numbers**: basic monitoring every 5 minutes (status checks every 1 minute), detailed every 1 minute. Log retention defaults to **never expire**.
- **"Application-level metric such as queue depth or active sessions"** → **`PutMetricData`** (SDK or CLI, with an instance role) or **StatsD / collectd through the CloudWatch agent**. Neither the default EC2 metrics nor the logs-only agent produce it.
- The old **CloudWatch Logs agent** is deprecated, and IMDSv2 instances must use the unified agent. Agent metrics are **custom metrics** and cost money.
