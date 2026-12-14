---
id: aws-027-ec2-fundamentals-part-2
domain: aws
title: "EC2 Fundamentals — Part 2: Instance Lifecycle, Status Checks & Termination"
order: 27
section: "Elastic Compute Cloud (EC2)"
sources:
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ec2-instance-lifecycle.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/hibernating-prerequisites.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/instance-hibernate-overview.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/monitoring-system-instance-status-check.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ec2-instance-recover.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/Using_ChangingInstanceInitiatedShutdownBehavior.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/Using_ChangingDisableAPITermination.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ec2-stop-protection.html
  - https://aws.amazon.com/about-aws/whats-new/2024/08/amazon-ec2-status-checks-reachability-health-ebs-volume/
  - https://aws.amazon.com/about-aws/whats-new/2026/08/amazon-ec2-application-status-checks/
preQuestions:
  - "You stop an EC2 instance overnight and start it in the morning. Which of these changed: its private IPv4 address, its public IPv4 address, its Elastic IP?"
  - "An instance fails its system status check because of a host hardware fault. Will rebooting it fix the problem, or do you need something else?"
---
# EC2 Fundamentals — Part 2: Instance Lifecycle, Status Checks & Termination

## The problem: "turn it off" means four different things

[[aws-026-ec2-fundamentals-part-1|Part 1]] showed that an instance lives on one host in one AZ. That makes the verbs you apply to it very different from one another. **Reboot**, **stop**, **hibernate** and **terminate** each decide:

- whether the instance changes host;
- which IP addresses survive;
- whether disk and memory contents survive;
- whether you keep paying.

Exam questions turn on these differences.

## The mechanism: states and billing

```mermaid
stateDiagram-v2
  [*] --> pending: launch
  pending --> running
  running --> running: reboot, same host
  running --> stopping: stop or hibernate
  stopping --> stopped
  stopped --> pending: start, usually new host
  running --> shutting_down: terminate
  stopped --> shutting_down: terminate
  shutting_down --> terminated
```

| State | Instance usage billed? |
|---|---|
| `pending` | No |
| `running` | **Yes**, per second, with a **one-minute minimum** each time it starts |
| `stopping` | No, **except when hibernating** |
| `stopped` | No |
| `shutting-down`, `terminated` | No |

A stopped instance is **not free**. **EBS volumes** and **Elastic IP addresses** keep billing whatever the instance state is. Reserved Instances keep billing until the end of their term, even after the instance is terminated.

## What each action keeps

| | Reboot | Stop / start | Hibernate | Terminate |
|---|---|---|---|---|
| Host | **Same** | Usually new | Usually new | — |
| Private IPv4, IPv6 | Kept | Kept | Kept | — |
| **Public IPv4** | Kept | **New address** | **New address** | — |
| Elastic IP | Kept | Kept | Kept | Disassociated |
| **Instance store data** | **Kept** | **Erased** | **Erased** | Erased |
| Root EBS volume | Kept | Kept | Kept | **Deleted by default** |
| RAM | Lost | Lost | **Saved to root EBS** | Lost |

What follows from the table:

- **Public IPv4 changes on stop/start.** If clients need a fixed address, attach an **Elastic IP**, which stays with the instance. This answers the first pre-question: only the auto-assigned public IPv4 changes.
- **Instance store survives a reboot but not a stop.** Details are in [[aws-029-instance-store-vs-ebs]].
- **The root volume dies with the instance** because its `DeleteOnTermination` flag defaults to **true**. Additional EBS volumes default to **false** and survive. To keep the root volume, set the flag to false.
- **Changing the instance type** (vertical scaling) requires a **stopped** instance. You modify the type while it is stopped, then start it.

### Hibernate: stop without losing memory

**Hibernation** tells the OS to suspend to disk. It writes RAM to the **EBS root volume**, then shuts down. On start, the OS reloads RAM and processes carry on where they were. Use it for applications with a long warm-up, such as big caches or JVMs that take minutes to get fast.

![Hibernate flow: RAM is written to an encrypted EBS root volume, the instance stops, then resumes on start](https://docs.aws.amazon.com/images/AWSEC2/latest/UserGuide/images/hibernation-flow.png)
*Figure: Hibernation saves RAM to the encrypted root volume. Source: [EC2 User Guide: How Amazon EC2 instance hibernation works](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/instance-hibernate-overview.html)*

Prerequisites:

- You must **enable it at launch**. You can't add it to an existing instance.
- The root volume must be **EBS** (gp2, gp3, io1 or io2), **encrypted**, and big enough to hold the RAM.
- RAM must be **under 150 GiB on Linux**, or at most **16 GiB on Windows**.
- **Bare metal** sizes are not supported.
- It is **not supported in Auto Scaling groups or Amazon ECS**. An Auto Scaling group marks the hibernated instance unhealthy and may replace it.
- You can't keep an instance hibernated for **more than 60 days**.

## Status checks: who has to fix it?

EC2 runs status checks **every minute**. All passing means **OK**. Any failure means **impaired**, and the matching CloudWatch metric increments.

| Check | What it tests | Typical causes | Who fixes it |
|---|---|---|---|
| **System** | The AWS host and its network and power | Lost power or network, host hardware or software fault | **AWS**, or you **stop/start** to move hosts |
| **Instance** | Your OS and network config. EC2 sends an ARP request to the network interface. | Bad network or startup config, exhausted memory, corrupted file system, incompatible kernel | **You**: reboot, fix the config |
| **Attached EBS** | Whether attached EBS volumes are reachable and complete I/O | Storage subsystem or host issues | Wait for AWS, replace the volume, or fail over |

The **system** check answers the second pre-question. The fault is in the host, and **a reboot keeps the same host**, so it won't help. You either wait for AWS or **stop and start** the instance (EBS-backed), which in most cases moves it to new hardware.

**Exam era vs 2026.** Classic study material teaches **two** checks, system and instance. That is still the core exam distinction. The docs now list **five**:

- the **attached EBS** check, built into status checks in **August 2024** and available on **Nitro** instances only;
- **application status checks**, launched in **August 2026**. They are opt-in HTTP or HTTPS probes that EC2 sends every 60 seconds to your app's port and path, and Auto Scaling groups can replace instances that fail them;
- **performance status checks** on supported accelerated instance types.

### Automatic recovery

When a **system** status check fails, EC2 can move the instance to new hardware for you. **Simplified automatic recovery** is **on by default** for supported instances. Alternatively, you create a **CloudWatch alarm with the recover action**.

The recovered instance keeps:

- its **instance ID**;
- its **private, public and Elastic IP addresses**;
- its metadata and placement group;
- its attached EBS volumes;
- its **AZ**.

It loses RAM contents, and with alarm-based recovery, instance store data.

Unlike a manual stop/start, recovery **keeps the public IPv4**. Recovery does **not** run when only the **instance** check fails, and it never leaves the AZ. AWS says it is designed for individual instances, not for building a resilient system.

The two mechanisms differ in ways that decide which one a question wants:

| | Simplified automatic recovery | CloudWatch alarm with the recover action |
|---|---|---|
| Setup | **On by default** on supported types | You create the alarm on `StatusCheckFailed_System` |
| Cost | No additional cost | Might incur CloudWatch charges |
| Notification | Basic, through the AWS Health Dashboard | Customisable, through **SNS** |
| `metal` sizes | **Excluded** | Included |
| Instance store attached at launch | Not supported | Supported on a few older types, with the data lost |
| Speed | Standard attempt | Faster attempts than simplified recovery |

Neither works for an instance in an **Auto Scaling group** (the group replaces unhealthy instances instead), one using an **Elastic Fabric Adapter**, or one on a **Dedicated Host** (which has its own Dedicated Host auto recovery).

## Shutdown behaviour and protection

- **`InstanceInitiatedShutdownBehavior`** decides what `shutdown` from **inside the OS** does on an EBS-backed instance. The default is **stop**, and you can set it to **terminate**. An instance with an **instance-store root** always terminates on OS shutdown.
- **Termination protection** (`DisableApiTermination`) blocks terminate calls from the **console, CLI or API**.
- **Stop protection** (`DisableApiStop`) blocks stop calls **and** terminate calls from those same interfaces.

Neither protection blocks:

- an **OS-initiated shutdown**, including when the shutdown behaviour is `terminate`;
- **AWS scheduled events** such as instance retirement;
- **Auto Scaling** scale-in or replacement of unhealthy instances. To protect a specific instance in an Auto Scaling group, use **instance scale-in protection**, or suspend the `ReplaceUnhealthy` process.

You **cannot enable either protection on Spot Instances**, and stop protection is not available with an instance-store root volume.

## Vertical vs horizontal scaling

- **Vertical** ("scale up") means a bigger instance type. It needs a **stop**, so there is downtime. It is capped by the largest type available, and it remains a single point of failure.
- **Horizontal** ("scale out") means more instances behind a load balancer. It has **no downtime** to scale and survives instance or AZ loss. The application must be **stateless**, with sessions stored externally.

Stems with "elastic", "highly available" or "unpredictable traffic" point to horizontal scaling with Auto Scaling.

## Worked scenario: protecting a long-warm-up cache node

An analytics node takes 20 minutes to load its cache into memory after boot. Ops wants to stop it at night to save money, keep the same public endpoint, and make sure nobody deletes it by accident.

```bash
# illustrative: launch with hibernation, an encrypted root, protection, and an EIP
aws ec2 run-instances --image-id ami-0abc --instance-type r7g.xlarge \
  --hibernation-options Configured=true \
  --block-device-mappings '[{"DeviceName":"/dev/xvda","Ebs":{"VolumeSize":64,"Encrypted":true}}]' \
  --disable-api-termination
aws ec2 associate-address --instance-id i-0123 --allocation-id eipalloc-0456
aws ec2 stop-instances --instance-ids i-0123 --hibernate   # at night
```

Why this works:

- 32 GiB of RAM fits on the 64 GiB encrypted root.
- In the morning the cache is already warm.
- The Elastic IP survives the stop.
- Termination protection blocks console, CLI and API terminates, though not an OS shutdown set to terminate.
- While the instance is stopped, you still pay for the EBS root volume and the Elastic IP.

## Exam tips & traps

- **Fixed address after a weekly stop** → an **Elastic IP**. Rebooting instead of stopping also keeps the address, but you keep paying for compute.
- Read which check failed. **System** means host trouble: stop/start or let recovery move the instance. **Instance** means your OS or config: reboot or fix it, and recovery won't run.
- **Recovery for a `metal` instance, or an SNS alert when it recovers** → the **CloudWatch alarm recover action**. The default simplified recovery excludes metal sizes.
- **Slow warm-up, fast resume, no overnight compute bill** → **hibernation** on a new instance launched with it enabled and an **encrypted** EBS root. Limits: RAM under **150 GiB** on Linux, **60 days** maximum, not in Auto Scaling groups.
- **Auto Scaling kills instances mid-job** → the group's **scale-in protection**. EC2 termination and stop protection don't apply to Auto Scaling.
- **Bills continue after a stop** → EBS storage and Elastic IPs. **Root volume vanished after termination** → its `DeleteOnTermination` default of true.
- **Lost scratch files** after maintenance → the data was on instance store. A reboot would have kept it.
- Billing: per second with a **one-minute minimum** each time the instance starts. A reboot does not restart the billing period.
