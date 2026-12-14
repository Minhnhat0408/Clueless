---
id: aws-066-asg-policies-hooks-health
domain: aws
title: "ASG Scaling Policies, Lifecycle Hooks & Health Checks"
order: 66
section: "HA & Scaling"
sources:
  - https://docs.aws.amazon.com/autoscaling/ec2/userguide/scaling-overview.html
  - https://docs.aws.amazon.com/autoscaling/ec2/userguide/as-scaling-target-tracking.html
  - https://docs.aws.amazon.com/autoscaling/ec2/userguide/as-scaling-simple-step.html
  - https://docs.aws.amazon.com/autoscaling/ec2/userguide/ec2-auto-scaling-scaling-cooldowns.html
  - https://docs.aws.amazon.com/autoscaling/ec2/userguide/ec2-auto-scaling-default-instance-warmup.html
  - https://docs.aws.amazon.com/autoscaling/ec2/userguide/ec2-auto-scaling-scheduled-scaling.html
  - https://docs.aws.amazon.com/autoscaling/ec2/userguide/ec2-auto-scaling-predictive-scaling.html
  - https://docs.aws.amazon.com/autoscaling/ec2/userguide/as-using-sqs-queue.html
  - https://docs.aws.amazon.com/autoscaling/ec2/userguide/lifecycle-hooks.html
  - https://docs.aws.amazon.com/autoscaling/ec2/userguide/lifecycle-hooks-overview.html
  - https://docs.aws.amazon.com/autoscaling/ec2/APIReference/API_PutLifecycleHook.html
  - https://docs.aws.amazon.com/autoscaling/ec2/userguide/health-checks-overview.html
  - https://docs.aws.amazon.com/autoscaling/ec2/userguide/health-check-grace-period.html
  - https://docs.aws.amazon.com/autoscaling/ec2/userguide/as-enter-exit-standby.html
  - https://docs.aws.amazon.com/autoscaling/ec2/userguide/ec2-auto-scaling-instance-protection.html
  - https://docs.aws.amazon.com/autoscaling/ec2/userguide/as-suspend-resume-processes.html
preQuestions:
  - "An Auto Scaling group sits behind an ALB. On one instance the web server process crashes, but the OS keeps running. The ALB marks the target unhealthy. With the group's default settings, does the ASG replace that instance?"
  - "One Auto Scaling group has two target tracking policies. The CPU policy wants to scale out, and the request-count policy wants to scale in. What does the group do?"
---
# ASG Scaling Policies, Lifecycle Hooks & Health Checks

## The problem: three decisions the group can't guess

An Auto Scaling group ([[aws-065-launch-templates-asg|launch templates and ASGs]]) keeps *desired* instances running. That leaves three questions it can't answer by itself:

1. **When should desired change?** That is the job of scaling policies.
2. **What must happen while an instance starts or stops?** For example, finish installing software, or copy logs off before it disappears. That is the job of lifecycle hooks.
3. **When is an instance broken?** That is the job of health checks.

## Scaling: who moves the desired number

| Method | What triggers it | Who owns the CloudWatch alarms |
|---|---|---|
| **Manual** | You set desired | — |
| **Scheduled** | A date, or a recurring cron with a time zone | — |
| **Target tracking** | Metric drifts from a **target value** | **The ASG** |
| **Step** | Alarm breach, sized by **how far** it is breached | You |
| **Simple** | Alarm breach, one fixed adjustment | You |
| **Predictive** | Forecast from **daily or weekly** history | The ASG |

### Target tracking: the thermostat

You pick a metric and a value, such as "average CPU at 50%" or "1,000 requests per target". The predefined metrics are `ASGAverageCPUUtilization`, `ASGAverageNetworkIn`, `ASGAverageNetworkOut` and `ALBRequestCountPerTarget`. The ASG **creates and manages the CloudWatch alarms** itself, and AWS says not to edit or delete them.

The metric must **move in proportion to the number of instances**: add instances and the average falls. CPU across a load-balanced fleet works. Raw queue length doesn't, because doubling the workers doesn't halve the number of messages waiting at that moment. AWS's list of metrics that **do not work** also names the load balancer's total **`RequestCount`** (the traffic arriving doesn't depend on how many instances you have, so adding instances never lowers it) and **`Latency`**, which doesn't change proportionally. The per-instance form, **`ALBRequestCountPerTarget`**, does work. AWS also recommends metrics published at **one-minute or finer** intervals. EC2 metrics such as CPU are five-minute by default, so turn on **detailed monitoring** for faster reactions.

When several target tracking policies share a group, Auto Scaling favours availability. It **scales out if any policy wants to**, and **scales in only if all of them agree**. That answers the second pre-question: the group scales out.

### Step and simple: alarms you own

- **Step scaling** maps breach size to adjustment, for example +1 instance at 60–70% CPU and +3 above 70%. It **keeps reacting** to further breaches while a scaling activity is under way.
- **Simple scaling** makes one adjustment and then **waits for a cooldown** before it reacts again. The default cooldown is **300 seconds**. AWS recommends not using simple policies or cooldowns at all.

Instead of a cooldown, target tracking and step scaling use **instance warmup**: a new instance's metrics don't count toward the group's average until its warmup ends. Otherwise, a booting instance at 100% CPU would trigger more scale-out. AWS strongly recommends setting a **default instance warmup**, which is off by default.

### Scheduled and predictive

- **Scheduled** actions change min, max or desired at a set time. Use them for **known** events: a 9 a.m. login wave or a sale that starts at noon.
- **Predictive** scaling learns **cyclical** patterns, such as business hours or weekends, from history, and launches capacity **before** the load arrives. It helps most when instances boot slowly. It doesn't react to surprises, so pair it with target tracking.

### Queue workers: backlog per instance

For workers that poll Amazon SQS ([[aws-072-sqs-mq|SQS]]), scale on **backlog per instance**: messages waiting ÷ in-service instances. Set the target to the backlog each instance can clear within your latency budget: **acceptable latency ÷ average processing time per message**. The AWS example: 10 s ÷ 0.1 s = a target of **100**. With 1,500 messages and 10 instances, the backlog is 150 per instance, so the group grows by 5 to 15. You can compute this metric with CloudWatch metric math instead of publishing it yourself.

![SQS backlog per instance becomes a custom CloudWatch metric driving a target tracking policy](https://docs.aws.amazon.com/images/autoscaling/ec2/userguide/images/sqs-as-custom-metric-diagram.png)
*Figure: Scaling on backlog per instance: SQS queue length and group size feed a custom metric for target tracking. Source: [Amazon EC2 Auto Scaling User Guide: Scaling policy based on Amazon SQS](https://docs.aws.amazon.com/autoscaling/ec2/userguide/as-using-sqs-queue.html)*

## Lifecycle hooks: pausing an instance mid-transition

A **lifecycle hook** holds an instance in a wait state so that your code can run first.

![Lifecycle states: Pending, Pending:Wait, InService, Terminating, Terminating:Wait, with a hook at launch and at termination](https://docs.aws.amazon.com/images/autoscaling/ec2/userguide/images/how-lifecycle-hooks-work.png)
*Figure: Where launch and termination lifecycle hooks pause an instance. Source: [Amazon EC2 Auto Scaling User Guide: How lifecycle hooks work](https://docs.aws.amazon.com/autoscaling/ec2/userguide/lifecycle-hooks-overview.html)*

```mermaid
flowchart LR
  P["Pending"] --> PW["Pending:Wait"]
  PW -->|"CONTINUE"| IS["InService"]
  PW -.->|"ABANDON"| T1["Terminate and replace"]
  IS -->|"scale in or unhealthy"| TW["Terminating:Wait"]
  TW -->|"CONTINUE, ABANDON or timeout"| TD["Terminated"]
  TW -.->|"event"| EB["EventBridge to Lambda or SSM"]
```

- **Launch hook** (`Pending:Wait`): install packages, pull configuration or register with an external system, so the instance is ready before it gets traffic.
- **Termination hook** (`Terminating:Wait`): copy logs, finish a job or deregister cleanly.
- **Notification:** the ASG sends an event to **Amazon EventBridge**. A rule there can invoke Lambda or SSM Run Command. The CLI, SDK and CloudFormation can also target an SNS topic or SQS queue directly. Your code ends the wait with `complete-lifecycle-action`.
- **Timeout:** the default heartbeat timeout is **1 hour**. Recording a heartbeat restarts it, up to a global maximum of **48 hours or 100 × the heartbeat timeout, whichever is smaller**.
- **On timeout**, the hook applies its **default result**, which is **ABANDON** unless you set CONTINUE. On a launch hook, ABANDON terminates the instance and launches a replacement.
- **Termination hooks are best-effort by default.** Both CONTINUE and ABANDON end in termination. The hook buys time; it doesn't guarantee your action finished.

## Health checks: what counts as broken

| Check | What it looks at | On by default? |
|---|---|---|
| **EC2 status checks** | Instance is `running` and status checks aren't `impaired` | **Yes** |
| **ELB** | The load balancer's target health, which is your app's health path | No |
| **VPC Lattice**, **EBS** | Lattice target health, and EBS volume reachability and I/O | No |
| **Custom** | Your code calls `set-instance-health` | — |

The key consequence: with only EC2 checks, a box whose **web server has crashed** still looks healthy. The ALB stops sending it traffic, but the ASG **keeps it forever**. That answers the first pre-question: no, not until you **turn on ELB health checks** for the group.

Details that decide exam answers:

- Any state other than `running` (such as `stopped`) is an **immediate** failure. For an `impaired` status check, the ASG **waits a few minutes** for AWS to fix the problem first.
- The **health check grace period** ignores failed checks while a new instance boots. It defaults to **300 s in the console** but **0 s in the CLI and SDK**. Too short, and instances are killed mid-boot, replaced, and killed again.
- Once the group is above 90% of desired, it replaces unhealthy instances **at most 10% of desired at a time**, to limit damage from a misconfigured check.

### Controls for humans

- **Standby** takes an `InService` instance out of load balancer traffic for troubleshooting, without the ASG terminating it.
- **Scale-in protection** stops the ASG choosing that instance during **scale-in only**. It does **not** stop health-check replacement, or termination with `terminate-instance-in-auto-scaling-group`.
- **Suspend processes** pause individual parts of the loop, such as `ReplaceUnhealthy`, `AZRebalance`, `Launch` or `ScheduledActions`.

## When to use what

- Steady web tier → **target tracking** on CPU or `ALBRequestCountPerTarget`.
- Known calendar event → **scheduled**. Repeating daily shape and slow boot → **predictive** plus target tracking.
- Custom alarm, bigger reaction to a bigger breach → **step**. New design → never **simple**.

## Worked scenario: a web tier that scales and drains

```bash
# Keep about 1,000 requests per instance
aws autoscaling put-scaling-policy --auto-scaling-group-name web-asg \
  --policy-name req-per-target --policy-type TargetTrackingScaling \
  --target-tracking-configuration '{"PredefinedMetricSpecification":
    {"PredefinedMetricType":"ALBRequestCountPerTarget",
     "ResourceLabel":"app/web-alb/50dc6c495c0c9188/targetgroup/web-tg/73e2d6bc24d8a067"},
    "TargetValue":1000}'

# Replace instances the ALB sees as unhealthy, after a 5-minute boot window
aws autoscaling update-auto-scaling-group --auto-scaling-group-name web-asg \
  --health-check-type ELB --health-check-grace-period 300

# Hold terminating instances for up to 10 minutes to ship logs
aws autoscaling put-lifecycle-hook --auto-scaling-group-name web-asg \
  --lifecycle-hook-name ship-logs \
  --lifecycle-transition autoscaling:EC2_INSTANCE_TERMINATING \
  --heartbeat-timeout 600 --default-result CONTINUE
```

An EventBridge rule matches the `EC2 Instance-terminate Lifecycle Action` event and runs an SSM document that uploads `/var/log/app` to S3, then calls `complete-lifecycle-action`. Illustrative behaviour: at 4,500 requests per minute per target the group scales out at once, but it scales in gently, and every instance leaving the group ships its logs first.

## Exam tips & traps

- **Trap:** total ALB `RequestCount`, `Latency` or raw SQS queue length as a target tracking metric. They don't move in proportion to instance count. Use `ALBRequestCountPerTarget` or backlog per instance.
- **"Keep CPU at 50%" or "keep requests per instance at N"** → **target tracking**. **"Bigger breach, bigger step"** → step. **"Every weekday at 9 a.m."** → scheduled. **"Recurring pattern, slow boot, scale before the load"** → **predictive**.
- **"App returns errors but the ASG doesn't replace the instance"** → enable **ELB health checks** on the ASG. EC2 status checks can't see the app.
- **"New instances keep being terminated before they finish booting"** → raise the **health check grace period**.
- **"Run a script before an instance gets traffic"** or **"copy logs before termination"** → **lifecycle hook** + EventBridge → Lambda or SSM.
- **"Scale workers on an SQS queue"** → target tracking on **backlog per instance**, not raw queue length.
- Trap: the **300 s cooldown** applies to **simple** scaling. Target tracking and step use warmup.
- Trap: scale-in protection doesn't block health-check replacement. Termination hooks are best-effort.
- Numbers: hook timeout **1 h** by default, maximum **48 h or 100 × heartbeat**. Grace period **300 s** in the console, **0** in the CLI.
