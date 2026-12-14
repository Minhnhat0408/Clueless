---
id: aws-081-vpc-flow-logs
domain: aws
title: "VPC Flow Logs"
order: 81
section: "Advanced VPC Networking"
sources:
  - https://docs.aws.amazon.com/vpc/latest/userguide/flow-logs.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/flow-logs-basics.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/flow-log-records.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/flow-logs-limitations.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/flow-logs-records-examples.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/flow-logs-cwl.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/flow-logs-s3.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/flow-logs-s3-create-flow-log.html
  - https://docs.aws.amazon.com/vpc/latest/mirroring/what-is-traffic-mirroring.html
preQuestions:
  - "You ping an instance from home. The security group allows inbound ICMP, and the subnet's network ACL allows inbound ICMP but has no outbound rule for it. What does the flow log show: one ACCEPT, one REJECT, or one of each?"
  - "An auditor asks you to prove which SQL statements a compromised instance sent to the database last week. Can VPC Flow Logs answer that?"
---
# VPC Flow Logs

## The problem: the network is a black box

A connection times out. Did the packet leave the client? Was it blocked by a security group (SG), by a network ACL (NACL), or did the server never answer? Inside a VPC you can't plug a laptop into a switch port and run `tcpdump` on the wire. Security teams also want a record of who talked to whom, for forensics and anomaly detection.

**VPC Flow Logs** fills that gap. It records **metadata** about IP traffic going to and from **network interfaces** (ENIs) in a VPC. Picture a **phone bill**: who called whom, when, for how long, and whether the call connected. It never records the conversation itself.

## The mechanism

### What gets monitored

You attach a flow log to one of three scopes:

- a **VPC**, which monitors every ENI in it;
- a **subnet**, which monitors every ENI in that subnet;
- a single **network interface**.

"Every ENI" includes interfaces that AWS services create in your subnets: **Elastic Load Balancing, RDS, ElastiCache, Redshift, WorkSpaces, NAT gateways and transit gateways**. An ENI created after the flow log starts to be logged as soon as it carries traffic.

For each flow log you choose:

- the **traffic type**: `ACCEPT`, `REJECT` or `ALL`;
- the **destination**: CloudWatch Logs, Amazon S3 or Amazon Data Firehose (formerly Kinesis Data Firehose, the name older exam questions use, see [[aws-073-kinesis|Kinesis]]);
- the **record format**: the fixed default, or a custom list of fields.

Collection happens **outside the traffic path**, so creating or deleting a flow log has **no effect on throughput or latency**.

### From packets to records

A **flow** is the set of packets on one ENI that share a **5-tuple**: source IP, destination IP, source port, destination port and protocol. AWS counts packets and bytes per flow during an **aggregation interval** (also called a capture window), then emits one **record** per flow.

- The default maximum interval is **10 minutes**. You can choose **1 minute**, which produces more records.
- On **Nitro-based instances** the interval is always **1 minute or less**, whatever you set.
- After the interval, delivery is **best effort**: typically about **5 minutes** to CloudWatch Logs and about **10 minutes** to S3.

So flow logs are **near-real-time at best**. They are not a live packet feed.

```mermaid
flowchart LR
    pk["Packets on an ENI"] --> agg["Group by 5-tuple during the aggregation interval"]
    agg --> rec["One record per flow: bytes, packets, ACCEPT or REJECT"]
    rec --> cwl["CloudWatch Logs: one log stream per ENI"]
    rec --> s3["S3: log files, text or Parquet"]
    rec --> fh["Data Firehose: stream to other tools"]
```

### Reading a record

The **default format** contains the version 2 fields in a fixed order:

```
version account-id interface-id srcaddr dstaddr srcport dstport protocol packets bytes start end action log-status
2 123456789010 eni-1235b8ca123456789 172.31.16.139 172.31.16.21 20641 22 6 20 4249 1418530010 1418530070 ACCEPT OK
```

Read it left to right: on that ENI, 172.31.16.139 opened an SSH connection (destination port **22**, protocol **6 = TCP**) to 172.31.16.21. Twenty packets and 4,249 bytes were **accepted**. `start` and `end` are Unix timestamps. Other protocol numbers worth knowing are **17 = UDP** and **1 = ICMP**.

- **`action`**: `ACCEPT`, or `REJECT` when an SG or NACL blocked the traffic (or packets arrived after the connection closed).
- **`log-status`**: `OK`; `NODATA` when there was no traffic in the interval; or `SKIPDATA` when AWS dropped records because of an internal capacity limit.

A **custom format** lets you pick and order fields such as `vpc-id`, `subnet-id`, `instance-id`, `tcp-flags`, `flow-direction`, `traffic-path` and `pkt-srcaddr`/`pkt-dstaddr`.

The `pkt-` fields matter behind a NAT gateway. The ordinary `srcaddr`/`dstaddr` fields show the **ENI's primary private IP**, while `pkt-srcaddr`/`pkt-dstaddr` show the **original packet address**. See [[aws-024-nat-part-1|NAT, Part 1]].

![Private instance reaching the internet through a NAT gateway and internet gateway](https://docs.aws.amazon.com/images/vpc/latest/userguide/images/flow-log-nat-gateway.png)
*Figure: a flow log on the NAT gateway's network interface records traffic from the instance and to the internet. Source: [Amazon VPC User Guide: Flow log record examples](https://docs.aws.amazon.com/vpc/latest/userguide/flow-logs-records-examples.html)*

### Diagnosing SG vs NACL

Security groups are **stateful**: if a request is allowed in, its reply is automatically allowed out. NACLs are **stateless**: the reply must match an outbound rule too ([[aws-023-sg-nacl-part-2|SG vs NACL, Part 2]]). Flow logs expose that difference.

You ping 172.31.16.139 from 203.0.113.12. The SG allows inbound ICMP, and the NACL allows inbound ICMP but not outbound. You get:

```
2 123456789010 eni-1235b8ca123456789 203.0.113.12 172.31.16.139 0 0 1 4 336 1432917027 1432917142 ACCEPT OK
2 123456789010 eni-1235b8ca123456789 172.31.16.139 203.0.113.12 0 0 1 4 336 1432917094 1432917142 REJECT OK
```

The request is **ACCEPT** and the reply is **REJECT**. The SG cannot reject a reply, so a rejected response points at the **NACL**. If the SG had blocked the inbound ping, you would see a **single REJECT** record, because the packet never reached the instance.

## Consequences and trade-offs

**Configuration is immutable.** You can't change a flow log's IAM role, destination format or fields after creation. To add `vpc-id`, delete the flow log and create a new one. Deleting a flow log doesn't delete data already delivered.

**Some traffic is never logged**, including:

- queries to the **Amazon DNS server** (Route 53 Resolver), although traffic to your own DNS server *is* logged;
- instance metadata at **169.254.169.254** and Amazon Time Sync at **169.254.169.123**;
- **DHCP** and **ARP**;
- Windows license activation;
- traffic to the VPC router's reserved IP;
- traffic between an endpoint ENI and a Network Load Balancer ENI.

**Other limits:**

- You can't create a flow log for a **peered VPC in another account**.
- One resource supports up to **250 flow log subscriptions** per account.

**Choosing a destination:**

| | CloudWatch Logs | Amazon S3 | Data Firehose |
|---|---|---|---|
| Layout | Log group, **one stream per ENI** | Log file objects | Delivery stream |
| Strength | Metric filters, **alarms**, Logs Insights | Cheap retention, **Athena** SQL, **Parquet** | Streaming to SIEMs and partners |
| Permissions | IAM role for the flow logs service | Bucket policy | Delivery stream |

On S3, **Parquet** format makes queries **10 to 100 times faster** than plain text, and takes about **20% less storage** than gzip text. **Hive-compatible prefixes** make partitioning easy for Athena ([[aws-102-athena-redshift|Athena]]).

All three destinations bill as **vended logs**, for ingestion and archival.

## When to use it, and when not

**Flow logs answer** "which IPs and ports talked, how much, and was it allowed?". Use them for troubleshooting connectivity, spotting port scans and rejected SSH attempts, and auditing traffic patterns.

**Flow logs don't answer** three other questions:

- **What was inside the packets?** Use **Traffic Mirroring**, which copies actual packets from an ENI to an appliance (an instance, NLB or GWLB with a UDP listener) for content inspection or intrusion detection.
- **Who changed the security group?** That is an API call, so use **CloudTrail**.
- **Which DNS names did instances look up?** Use Route 53 Resolver query logging.

## Worked scenario: alarm on SSH probes

A team wants an alarm when anything outside the VPC repeatedly tries SSH and gets rejected. They create a VPC-level flow log for rejected traffic only:

```bash
aws ec2 create-flow-logs \
  --resource-type VPC --resource-ids vpc-0abc1234 \
  --traffic-type REJECT \
  --log-destination-type cloud-watch-logs \
  --log-group-name vpc-rejects \
  --deliver-logs-permission-arn arn:aws:iam::111122223333:role/FlowLogsToCWL \
  --max-aggregation-interval 60
```

They then add a CloudWatch Logs **metric filter** that matches `dstport = 22` and `action = REJECT`, and an **alarm** on that metric when it exceeds 50 per 5 minutes. Expect a lag of several minutes between the probe and the alarm: aggregation plus delivery.

For long-term forensics, a second flow log (type `ALL`) writes **Parquet to S3**, queried with Athena only when needed.

## Exam tips & traps

- **Stem keywords:** "capture information about IP traffic", "troubleshoot why connections are rejected", "source and destination IPs and ports", "monitor traffic to a subnet". These point to **VPC Flow Logs**.
- **Classic wrong answer: Flow Logs to inspect payloads.** They hold metadata only. Payload inspection or an IDS needs **Traffic Mirroring**.
- **Classic wrong answer: CloudTrail for traffic.** CloudTrail logs **API calls**, not packets.
- **REJECT on the reply only** → missing **NACL outbound** (or ephemeral port) rule. A single REJECT on the request → SG or inbound NACL.
- **"Query months of flow logs cheaply with SQL"** → **S3** (Parquet) + **Athena**. **"Alarm on rejected traffic"** → **CloudWatch Logs** + metric filter.
- **Immutable:** "add a field to an existing flow log" means delete and recreate.
- **Numbers:** aggregation **10 min default / 1 min** (always ≤1 min on Nitro). Delivery ~**5 min** to CloudWatch Logs, ~**10 min** to S3. Protocols **6 TCP, 17 UDP, 1 ICMP**.
