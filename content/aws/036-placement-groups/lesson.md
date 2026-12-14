---
id: aws-036-placement-groups
domain: aws
title: "EC2 Placement Groups"
order: 36
section: "Elastic Compute Cloud (EC2)"
sources:
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/placement-groups.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/placement-strategies.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/change-instance-placement-group.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ec2-capacity-reservations.html
  - https://aws.amazon.com/about-aws/whats-new/2026/06/ec2-time-sync-precision-time-placement-group/
preQuestions:
  - "You need 12 instances in one AZ, and no two may share a rack. Can a single spread placement group hold them?"
  - "An MPI job needs the lowest possible latency between 16 nodes, and the architect also wants the nodes spread over two AZs for high availability. Can one placement group give both?"
---
# EC2 Placement Groups

## The problem: you normally have no say in where an instance lands

When you launch an instance, EC2 picks a physical host for it. A **host** is one physical server. Hosts sit in **racks**, cabinets of servers that share power and top-of-rack network switches. If a rack loses power, every instance on it fails at once. Failures like this, where several instances go down together because they share hardware, are called **correlated failures**.

By default, EC2 already "tries to place the instances in such a way that all of your instances are spread out across the underlying hardware to minimize correlated failures". That default is a best effort, not a promise, and it does nothing for performance.

A **placement group** lets you override the default in one of two directions:

- put instances **closer together** than usual, for network performance;
- **guarantee** that they are kept apart, for resilience.

Placement groups are **free**. You create one, then name it when you launch instances.

## The mechanism: three classic strategies

```mermaid
flowchart TB
  subgraph CL["Cluster: one AZ, close together"]
    direction LR
    c1["i-1"] --- c2["i-2"] --- c3["i-3"] --- c4["i-4"]
  end
  subgraph SP["Spread: one rack per instance, max 7 per AZ"]
    direction LR
    s1["Rack A: i-1"]
    s2["Rack B: i-2"]
    s3["Rack C: i-3"]
  end
  subgraph PA["Partition: each partition owns its racks, max 7 per AZ"]
    direction LR
    p1["P1: racks 1-2, many instances"]
    p2["P2: racks 3-4, many instances"]
    p3["P3: racks 5-6, many instances"]
  end
```

### Cluster: as close as possible

A **cluster placement group** is a grouping of instances **inside a single Availability Zone**, placed in the same **high-bisection-bandwidth segment** of the network. **Bisection bandwidth** is the total bandwidth between two halves of a network. When it is high, every node can talk to every other node at full speed at the same time.

What you get, with enhanced networking:

- **Single-flow traffic** (one TCP connection) of up to **10 Gbps** inside the group, against **5 Gbps** outside a cluster group.
- Lower latency and higher packets per second. Add ENA or EFA for the best results (see [[aws-032-eni-ips-dns|ENIs, IPs & DNS]]).
- Traffic to the internet or over Direct Connect is still limited to **5 Gbps**.
- Between two instances, throughput is limited by **the slower of the two**.

The costs:

- **One AZ only.** If that AZ has a problem, the whole group is affected. AWS notes that instances are "not isolated to a single rack", but there is no guarantee of separation either.
- **Capacity errors.** EC2 must find enough close-together hardware all at once. AWS recommends **launching all instances in one request** and using **one instance type**. Adding instances later or mixing types raises the chance of an **insufficient capacity error**. If that happens, AWS suggests stopping and starting all instances in the group, which may move them to hardware with room for everyone.
- **Burstable T instances are not supported** (nor Mac1 or M7i-flex).
- To reserve capacity, create an **On-Demand Capacity Reservation inside the cluster group** (see [[aws-035-ec2-purchase-options-part-2|Purchase Options — Part 2]]). Zonal RIs cannot reserve capacity in a placement group.

### Spread: every instance on its own rack

A **spread placement group** puts each instance on **distinct hardware**. In a Region, that means a **separate rack, with its own network and power source**.

- It **can span multiple AZs**.
- The limit is **7 running instances per AZ per group**. In a Region with 3 AZs, that is 21 instances. An 8th instance in a full AZ does not launch.
- Need more? Use **several spread groups**. Instances are spread within each group, but not guaranteed to be spread across groups.
- Mixing instance types and launching over time is fine, because each instance needs only one free rack.
- Not supported for **Dedicated Instances**.

Use it for a **small number of critical instances** that must never fail together, such as a primary and standby node, or three quorum members. This answers the first pre-question: no. 12 instances in one AZ exceeds the limit of 7. Use two spread groups, or a partition group if rack-level groups of instances are acceptable.

### Partition: rack isolation at scale

A **partition placement group** divides the group into **partitions**. Each partition **has its own set of racks**, and no two partitions share a rack.

- Up to **7 partitions per AZ**. The number of instances is limited **only by your account limits**, so hundreds of instances are fine.
- It can span multiple AZs in a Region.
- You can see **which partition each instance is in**, and you can launch into a specific partition. **Topology-aware** software such as HDFS, HBase, Cassandra or Kafka can use this to put replicas in different partitions, so one rack failure never takes out every copy.
- With Dedicated Instances, the limit is 2 partitions.

![Partition placement group in one Availability Zone with three partitions, each holding its own group of instances](https://docs.aws.amazon.com/images/AWSEC2/latest/UserGuide/images/placement-group-partition.png)
*Figure: Partitions in a partition placement group. Source: [EC2 User Guide: Placement strategies](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/placement-strategies.html)*

The difference from spread is the unit of failure. In spread it is **one instance**. In partition it is **one partition**.

### A newer fourth strategy

**On the exam**, there are three strategies. **As of 2026**, AWS has added a fourth (announced June 2026): the **precision time placement group**. It places instances on hardware with direct access to high-precision time sources, for microsecond-accurate clocks. It can be the parent of a cluster group. It is unlikely to matter for SAA-C03.

## General rules worth knowing

- An instance can be in **one placement group at a time**, and groups **cannot be merged**.
- To move an instance into, out of or between groups, it must be **stopped** first.
- A stopped instance stays in its group when started again, but the start fails if there is no capacity.
- **Dedicated Hosts cannot be launched into placement groups.**
- A Spot Instance configured to **stop or hibernate** on interruption cannot be launched in a placement group.
- Matching Capacity Reservations and zonal RIs are still used automatically inside a group. Only a cluster group can have capacity reserved explicitly.

## When to use which, and when not

| Need | Strategy | Watch out for |
|---|---|---|
| Lowest latency, highest node-to-node throughput (HPC, MPI, distributed training) | Cluster | Single AZ, capacity errors |
| A handful of instances that must not fail together | Spread | 7 per AZ |
| Hundreds of nodes, rack-aware replication | Partition | 7 partitions per AZ |
| General web tier | None | The default spreading is enough |

That answers the second pre-question: no. A cluster group is single-AZ by definition. For HA, run a separate cluster group per AZ and accept that traffic *between* AZs gets no cluster benefit.

## Worked scenario: a 6-node Cassandra ring

A team runs Cassandra with a replication factor of 3 in one AZ and wants a single rack failure to cost at most one replica of any row.

```bash
aws ec2 create-placement-group --group-name cass-ring \
  --strategy partition --partition-count 3

aws ec2 run-instances --image-id ami-0abc1234example \
  --instance-type r6i.2xlarge --count 2 \
  --placement "GroupName=cass-ring,PartitionNumber=1"
# Repeat with PartitionNumber=2 and 3.
# Output (illustrative): each instance's Placement shows its PartitionNumber
```

The team maps each partition to a Cassandra rack, using the partition number that `describe-instances` reports for each node. Cassandra then puts the three replicas of each row in three different partitions. Losing the racks behind partition 2 removes one replica, and the other two keep serving.

## Exam tips & traps

- **Stem keywords**: "low latency", "high network throughput between nodes", "HPC", "tightly coupled" point to **Cluster**. "Small number of critical instances", "must not share hardware" point to **Spread**. "HDFS, HBase, Cassandra, Kafka", "rack-aware", "hundreds of instances" point to **Partition**.
- **Number to memorise: 7.** Spread allows 7 running instances per AZ. Partition allows 7 partitions per AZ, with no such cap on instances.
- **Classic wrong answer**: "a cluster placement group across multiple AZs for HA". Cluster is always single-AZ.
- **Cluster launch fails with insufficient capacity**: launch everything in one request with one instance type. Stop and start all instances, then retry. Reserve with an ODCR in the group.
- Spread and partition **can** span AZs.
- To move a running instance into a group, **stop it first**. Groups cannot be merged, and Dedicated Hosts cannot join one.
