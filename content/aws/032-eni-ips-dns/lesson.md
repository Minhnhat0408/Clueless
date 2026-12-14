---
id: aws-032-eni-ips-dns
domain: aws
title: "Elastic Network Interfaces, Instance IPs & DNS"
order: 32
section: "Elastic Compute Cloud (EC2)"
sources:
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/using-eni.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/requester-managed-eni.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ebs-optimized.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/network-interface-attachments.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/using-instance-addressing.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/elastic-ip-addresses-eip.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/hostname-types.html
  - https://docs.aws.amazon.com/vpc/latest/userguide/AmazonDNS-concepts.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/enhanced-networking.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/efa.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/efa-limits.html
  - https://aws.amazon.com/blogs/aws/new-aws-public-ipv4-address-charge-public-ip-insights/
preQuestions:
  - "You stop and start an EC2 instance that got an automatic public IPv4 address. Does it come back with the same public IP? And its private IP?"
  - "Two instances in the same VPC talk to each other using the public DNS name ec2-52-1-2-3.compute-1.amazonaws.com. Does that traffic leave the VPC and go out through the internet gateway?"
---
# Elastic Network Interfaces, Instance IPs & DNS

## The problem

On a physical server, the IP address and MAC address belong to the network card in the box. When the box dies, its addresses die with it. Firewalls, license servers and clients that remembered them all have to be reconfigured.

EC2 splits the network identity away from the instance. The identity lives in a separate VPC object, the **elastic network interface (ENI)**. To use EC2 networking well, you need to know which addresses stick to what, and for how long.

## The mechanism: an ENI is the network identity

An **ENI** is a virtual network card that exists in one **subnet**, and therefore in one **Availability Zone**. It carries:

- a **primary private IPv4 address** from the subnet range, plus optional **secondary private IPv4** addresses;
- optional **IPv6** addresses;
- **one Elastic IP per private IPv4 address**, and optionally an automatic public IPv4;
- **security groups**. Security groups attach to the ENI, not to the instance and not to individual IPs;
- a **MAC address**;
- a **source/destination check** flag. It is on by default and drops traffic that isn't addressed to or from this ENI. You turn it off for NAT instances and routers (see [[aws-024-nat-part-1|NAT]]).

Every instance has a **primary ENI** (device index 0), and **you can't detach it**. That is why an instance can never change its primary subnet. You can attach **secondary ENIs** in three ways:

- while the instance runs (**hot attach**);
- while it is stopped (**warm attach**);
- at launch (**cold attach**).

The maximum number of ENIs depends on the instance type.

Rules that drive exam answers:

- **Same AZ only.** An ENI attaches only to an instance in its own AZ. It can be in a **different VPC that you own**, which gives you multi-homed instances that sit in two VPCs.
- **No bandwidth bonding.** You can't attach a second ENI to double the bandwidth (NIC teaming). For more bandwidth, choose a bigger instance type. The one nuance: on instance types with **multiple network cards**, ENIs attached to *different* network cards can raise the instance's total bandwidth. On the exam, the answer is still "no".
- **Same-subnet ENIs cause trouble.** Two ENIs from the same subnet can create asymmetric routing. AWS suggests a **secondary private IP** on the primary ENI instead.
- **Detaching keeps the identity.** A detached secondary ENI keeps its private IPs, Elastic IPs, IPv6 addresses, security groups and MAC. Attach it to another instance and all of them move with it.

```mermaid
flowchart LR
    C["Clients and license server<br/>use 10.0.1.50"] --> E["Secondary ENI<br/>10.0.1.50, fixed MAC, SG app"]
    subgraph AZ["One Availability Zone"]
      A["Instance A, failed"]
      B["Standby instance B"]
    end
    E -.->|"was attached"| A
    E -->|"detach and attach"| B
```

Not every ENI is yours to move. A **requester-managed network interface** is created by an AWS service in your VPC on your behalf. The AWS docs give a NAT gateway, an RDS DB instance and an interface VPC endpoint as examples. You can see them, and add or remove tags, but you **can't attach, detach or modify them**, nor move their IPs. To get rid of one, **delete the resource that owns it**, and the service removes the interface.

Three classic uses of a secondary ENI:

- **Failover**: move the ENI, and with it the IP, to a standby instance.
- **MAC-locked software licences**: the MAC moves with the ENI.
- **Separate management and data networks**: each ENI has its own subnet and security groups.

## IP addresses: what survives what

| Address | Owned by | Stop / start | Terminate |
|---|---|---|---|
| **Private IPv4** (primary or secondary) | the ENI | **kept** | released |
| **Auto-assigned public IPv4** | Amazon's pool, **not your account** | **released, then a new one on start** | released |
| **Elastic IP** | **your account**, until you release it | kept | **disassociated, still allocated (and billed)** |
| **IPv6** | the ENI | kept | released |

The **automatic public IPv4** is borrowed from Amazon's pool. Once released, you can never get it back. It is also released when you **associate an Elastic IP**, and you get a fresh one when you disassociate the EIP. Inside the OS, the instance only ever sees its private IP. The internet gateway translates the public address 1:1 (see [[aws-021-igw-routing-bastion|IGW]]). Software that needs its public IP reads it from instance metadata (see [[aws-031-connecting-to-ec2-imds|IMDS]]).

An **Elastic IP (EIP)** is a static public IPv4 address allocated to your account.

- It belongs to **one Region** and can't move to another.
- It is **IPv4 only**. There are no Elastic IPs for IPv6.
- The default quota is **5 per Region**.
- Its job is to **remap**: disassociate it from a failed instance and associate it with a healthy one, and clients keep using the same address. AWS recommends using EIPs mainly for that, and DNS names or load balancers for everything else.

**On the exam vs 2026:**

- **On the exam**, older material says an Elastic IP is free while it is attached to a running instance and costs money only when idle.
- **Since 1 February 2024**, AWS charges for **all public IPv4 addresses**: auto-assigned ones, attached EIPs and idle EIPs alike. The announced rate was $0.005 per IP-hour. Rates are Region-dependent, so check VPC pricing.

That changes the design advice. To cut costs:

- put instances behind a load balancer, with no public IPs on the instances;
- use private subnets with NAT;
- use EC2 Instance Connect Endpoint for administration;
- use IPv6 where you can.

## DNS hostnames

Every instance gets a **private DNS hostname**. There are two styles:

- **IP name**, the legacy style: `ip-10-0-1-50.ec2.internal` in us-east-1, or `ip-10-0-1-50.<region>.compute.internal` elsewhere.
- **Resource name**: built from the instance ID (`i-0abc….<region>.compute.internal`). It is used automatically in IPv6-only subnets.

Instances with a public IPv4 also get a **public DNS hostname** such as `ec2-52-1-2-3.compute-1.amazonaws.com`. It resolves with **split-horizon DNS**: from **outside** the VPC, it returns the public IP or EIP; from **inside** the instance's network, it returns the **private IP**. Instances that call each other by public DNS name therefore stay on private addresses.

**Public** DNS hostnames are assigned only when the VPC has **both `enableDnsSupport` and `enableDnsHostnames`** turned on; the private hostname is always assigned, and `enableDnsSupport` also decides whether the Amazon-provided resolver answers for those names at all. The default VPC has both on. A new custom VPC has `enableDnsHostnames` off (see [[aws-020-vpc-fundamentals-subnets|VPC fundamentals]]).

## Enhanced networking and EFA, briefly

**Enhanced networking** uses **SR-IOV**: the hardware presents virtual NICs that the instance drives directly. The result is more packets per second, lower latency and lower jitter. All **Nitro** instances use the **Elastic Network Adapter (ENA)**, which supports up to **100 Gbps** on supported types.

**Elastic Fabric Adapter (EFA)** is an ENA with an extra **OS-bypass** path. HPC software using **MPI** and ML training using **NCCL** reach the network hardware through Libfabric, skipping the kernel's TCP/IP stack. EFA traffic **can't cross AZs or VPCs** and **isn't routable**, but normal IP traffic through the same interface is. Pair it with a cluster placement group (see [[aws-036-placement-groups|placement groups]]).

### EBS-optimized instances

An instance reaches its EBS volumes **over the network**. If that storage traffic shared the same path as your application traffic, a download could slow a database's disk I/O. **EBS-optimized** instances get an optimised configuration stack and **dedicated bandwidth for EBS I/O**, which minimises that contention. Many current instance types are **EBS-optimized by default**, so there is nothing to enable (and disabling it has no effect). A few older types support it as an **opt-in with an additional hourly fee**, and some don't support it at all. Either way, an instance's EBS performance is capped by the **smaller** of the instance type's EBS limit and the combined performance of its attached volumes.

## Worked scenario: a licence server that must survive failure

A vendor licence is bound to a MAC address. Clients connect to `10.0.1.50`.

```bash
# Create a dedicated ENI in the app subnet (outputs illustrative)
aws ec2 create-network-interface --subnet-id subnet-0a1 \
  --private-ip-address 10.0.1.50 --groups sg-0lic
# -> eni-0lic, MacAddress 0a:5f:...:11
aws ec2 attach-network-interface --network-interface-id eni-0lic \
  --instance-id i-0primary --device-index 1

# Primary fails: move the identity to the standby in the SAME AZ
aws ec2 detach-network-interface --attachment-id eni-attach-0abc --force
aws ec2 attach-network-interface --network-interface-id eni-0lic \
  --instance-id i-0standby --device-index 1
```

The IP, MAC and security group all follow the ENI, so the licence check passes and clients need no change. If the standby were in another AZ, this wouldn't work. You would need DNS or a load balancer instead.

## Exam tips & traps

- **Stem keywords:**
  - "keep the same private IP or MAC during failover" → **move a secondary ENI** or a **secondary private IP**, within **the same AZ**;
  - "fixed public IP that survives stop/start" → **Elastic IP**;
  - "public DNS hostname missing in a custom VPC" → enable **`enableDnsHostnames`** and **`enableDnsSupport`**.
- **Classic wrong answer:** "attach a second ENI to double throughput". It isn't supported. Pick a larger or network-optimised instance type.
- **Classic wrong answer:** "detach the primary ENI to move the instance to another subnet". The primary ENI can't be detached.
- **Classic wrong answer:** "EIPs are free while attached". All public IPv4 addresses are billed now.
- **Lifecycle:**
  - an auto-assigned public IP changes on **stop/start**;
  - a private IP changes only on **terminate**;
  - an EIP stays allocated after **terminate** until you release it.
- **"Storage I/O competes with network traffic"** or "dedicated throughput to EBS" → **EBS-optimized** instance types. They are on by default for current types.
- **An ENI you can't detach, with a description such as a NAT gateway or an endpoint** → a **requester-managed** interface. Delete the owning resource instead.
- **Tightly coupled HPC or MPI with the lowest inter-node latency** → **EFA**, together with a cluster placement group.
- **Numbers to memorise:**
  - **5** EIPs per Region (default);
  - ENA up to **100 Gbps**;
  - one EIP per private IPv4.
