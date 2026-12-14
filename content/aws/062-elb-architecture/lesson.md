---
id: aws-062-elb-architecture
domain: aws
title: "Elastic Load Balancing Architecture"
order: 62
section: "HA & Scaling"
sources:
  - https://docs.aws.amazon.com/elasticloadbalancing/latest/userguide/how-elastic-load-balancing-works.html
  - https://docs.aws.amazon.com/elasticloadbalancing/latest/userguide/what-is-load-balancing.html
  - https://docs.aws.amazon.com/elasticloadbalancing/latest/application/application-load-balancers.html
  - https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-target-groups.html
  - https://docs.aws.amazon.com/elasticloadbalancing/latest/application/target-group-health-checks.html
  - https://docs.aws.amazon.com/elasticloadbalancing/latest/application/edit-target-group-attributes.html
  - https://docs.aws.amazon.com/elasticloadbalancing/latest/application/edit-load-balancer-attributes.html
  - https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-troubleshooting.html
  - https://docs.aws.amazon.com/elasticloadbalancing/latest/network/network-load-balancers.html
  - https://docs.aws.amazon.com/elasticloadbalancing/latest/network/edit-target-group-attributes.html
  - https://docs.aws.amazon.com/elasticloadbalancing/latest/APIReference/API_TargetGroupAttribute.html
  - https://docs.aws.amazon.com/elasticloadbalancing/latest/application/introduction.html
preQuestions:
  - "A load balancer has 2 healthy targets in AZ-A and 8 in AZ-B, and cross-zone load balancing is OFF. Clients spread evenly over both load balancer nodes. What share of traffic does each AZ-A target get?"
  - "An internet-facing load balancer sits in public subnets. Do the EC2 instances behind it need public IP addresses to receive its traffic?"
---
# Elastic Load Balancing Architecture

## The problem

Put one web server on the internet and you have three problems. It is a single point of failure. It has a fixed capacity. Clients know its IP address, so you can't replace or add servers without changing what they connect to. With several servers you need a component that:

- presents **one stable name** to clients;
- spreads requests over many servers in **several AZs**;
- stops sending traffic to servers that are sick;
- grows by itself when traffic grows.

That is **Elastic Load Balancing (ELB)**. Clients talk only to the load balancer. Servers can come and go behind it, which is what makes Auto Scaling possible ([[aws-065-launch-templates-asg|Launch Templates & ASGs]]).

ELB has four types. The **Application Load Balancer** (ALB, layer 7, HTTP/HTTPS), the **Network Load Balancer** (NLB, layer 4, TCP/UDP/TLS) and the **Gateway Load Balancer** (GWLB, for network appliances) are current generation. The **Classic Load Balancer** (CLB) is previous generation, and AWS recommends migrating off it. Choosing between them is the next lesson: [[aws-063-alb-nlb-gwlb|ALB vs NLB vs GWLB]].

## The mechanism

### Nodes: a load balancer is many machines

When you create a load balancer you **enable Availability Zones** by picking **one subnet in each**. ELB places a **load balancer node** (with network interfaces) in each enabled AZ. An ALB requires **at least two AZs**. Each ALB subnet should be at least a **/27** with at least **8 free IP addresses**, so the nodes have room to scale.

If you register targets in an AZ that is **not enabled** on the load balancer, those targets **receive no traffic**.

### DNS: how a client picks a node

The load balancer gets a DNS name such as `web-123.elb.eu-west-1.amazonaws.com`. AWS's DNS answers with the IP addresses of the nodes, and the record has a **TTL of 60 seconds**. As ELB scales or replaces nodes, it updates the record, and the short TTL means clients pick up the change quickly. The **client** chooses one of the returned IPs. That is why you always point your domain at the **name** (with a Route 53 alias record, see [[aws-046-route53-alias-vs-cname|alias vs CNAME]]) and never at an ALB IP address, which can change. NLB is the exception: it has one fixed IP per AZ (next lesson).

### Request flow

```mermaid
flowchart LR
    c["Client"] -->|"1 resolve DNS name, TTL 60 s"| dns["ELB DNS"]
    c -->|"2 connect to one node IP"| na["Node in AZ-A"]
    na -->|"3 listener rule picks target group"| tg["Target group<br/>health checks"]
    tg -->|"4 private IP"| ta["Target AZ-A"]
    tg -.->|"cross-zone on"| tb["Target AZ-B"]
```

1. **Listener.** The node accepts the connection on a **listener**, a protocol and port such as HTTPS:443.
2. **Rules.** The listener's rules pick a **target group**: a set of registered targets (instances, IPs, Lambda for ALB) with one health-check configuration.
3. **Routing algorithm.** The node picks a healthy target. ALB uses **round robin** by default (least outstanding requests and weighted random are options). NLB uses a **flow hash**, so one TCP connection stays on one target.
4. **Two connections.** The client's connection ends at the node, which opens its **own** connection to the target, using the target's **private IP**. The target therefore sees the node's IP as the source. ALB passes the original client IP in the **`X-Forwarded-For`** header, along with `X-Forwarded-Proto` and `X-Forwarded-Port`.
5. **Idle timeout.** An **ALB** closes a connection that sits with no data for the **connection idle timeout**, **60 seconds by default** (1 to 4,000 s). A target that stays silent past that limit causes an HTTP **504**, so slow requests need a longer timeout. Keep the application's own keep-alive timeout **higher** than the ALB's, or the ALB may reuse a connection the app just closed and the client gets a **502**. An **NLB** tracks TCP flows instead: the idle timeout is **350 s** by default (60 to 6,000 s), and after it a late packet gets a TCP RST.

![Load balancer with two listeners and rules forwarding to target groups with health checks](https://docs.aws.amazon.com/images/elasticloadbalancing/latest/application/images/component_architecture.png)
*Figure: Load balancer, listeners with rules, and target groups with health checks. Source: [Elastic Load Balancing User Guide: What is an Application Load Balancer?](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/introduction.html)*

### Target types: what can sit behind a target group

A target group has one **target type**, fixed when you create it: **`instance`** (registered by instance ID, traffic goes to the primary private IP), **`ip`** or **`lambda`**. The `ip` type is the one that reaches beyond your VPC:

- You may register private IPs from the target group's own VPC subnets and from the ranges **10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16** (RFC 1918) and **100.64.0.0/10** (RFC 6598). **Public, internet-routable IPs are not allowed.**
- Inside those ranges that means instances in a **peered VPC** (same or another Region), **on-premises servers** reachable over **Direct Connect or Site-to-Site VPN**, and any IP-addressable AWS resource.
- Instances in a **peered VPC cannot be registered by instance ID**. Register them by IP.

### Scheme: internet-facing vs internal

- **Internet-facing:** nodes get **public** IPs. Their subnets must be public (routed to an internet gateway), because the nodes need that route to receive and answer internet traffic.
- **Internal:** nodes have **private IPs only**. The DNS name is still publicly resolvable, but it resolves to private addresses, so only clients with a network path into the VPC can connect.

In **both** cases the nodes reach targets over **private IPs**. Targets therefore live in **private subnets** with no public IP. The classic three-tier design uses an internet-facing load balancer in front of the web tier and an **internal** load balancer between the web tier and the app tier, so each tier scales on its own.

### Cross-zone load balancing

Each node receives the traffic that DNS sent to it, roughly an equal share per node. The question is where a node may send it.

- **Cross-zone on:** any node can use targets in **all** enabled AZs.
- **Cross-zone off:** a node only uses targets **in its own AZ**.

AWS's own example has 2 targets in AZ-A and 8 in AZ-B, with each node receiving 50% of the traffic:

| | Each AZ-A target | Each AZ-B target |
|---|---|---|
| Cross-zone on | 10% | 10% |
| Cross-zone off | **25%** (50% ÷ 2) | **6.25%** (50% ÷ 8) |

![Cross-zone off: two targets get 25 each and eight targets get 6.25 each](https://docs.aws.amazon.com/images/elasticloadbalancing/latest/userguide/images/cross_zone_load_balancing_disabled.png)
*Figure: Cross-zone load balancing off: each node splits its 50% share among only its own AZ's targets. Source: [Elastic Load Balancing User Guide: How Elastic Load Balancing works](https://docs.aws.amazon.com/elasticloadbalancing/latest/userguide/how-elastic-load-balancing-works.html)*

Defaults differ by type, and this is heavily tested:

- **ALB:** always on at the load balancer level. You can turn it off per target group.
- **NLB and GWLB:** **off** by default and can be enabled. For an NLB, enabling it adds **inter-AZ data transfer charges**.
- **CLB:** on if created in the console, off if created through the API/CLI.

### Health checks

The load balancer sends a health check to every registered target on a fixed interval. ALB defaults for instance/IP targets:

- **HTTP GET /**, every **30 s**, with a **5 s** timeout;
- **5** consecutive successes to become healthy, **2** consecutive failures to become unhealthy;
- success code **200**.

Lambda targets use different defaults. A new target must pass its initial health checks before it gets traffic.

**Fail open:** if **every** target in a target group is unhealthy, the load balancer sends traffic to **all** of them anyway. It assumes the health check is wrong rather than returning errors to everyone. A target group can also be given a stricter minimum healthy count or percentage, below which the ALB fails over DNS to another AZ or routes to all targets.

### Deregistration delay (connection draining)

When a target is deregistered (scale-in, deployment), it enters `draining`. It gets no new requests, but in-flight requests have time to finish. The default is **300 seconds**, configurable from 0 to 3600.

### Slow start: easing a new target in

By default, a target gets its full share of requests as soon as it is registered and passes its first health check. A JVM or cache that needs minutes to warm up can fall over under that load. **Slow start mode** (`slow_start.duration_seconds`) makes the ALB send a newly healthy target a **linearly growing share** of requests for **30 to 900 seconds**. The default is **0, which means off**. A target leaves slow start when the period ends or it turns unhealthy. It can't be combined with the least-outstanding-requests or weighted-random algorithms. The ASG counterpart, instance warmup, is in [[aws-066-asg-policies-hooks-health|ASG scaling policies]].

### Security groups

The load balancer's security group must allow the listener port from clients, and must allow traffic to the targets on the target and **health-check** ports. The targets' security group should allow traffic only **from the load balancer's security group**, so nobody can bypass the load balancer.

## Consequences and trade-offs

- **ELB is regional.** It survives an AZ failure if you enable several AZs and keep healthy targets in each. Surviving a Region failure needs Route 53 or Global Accelerator in front of load balancers in two Regions.
- **Cross-zone off** keeps traffic inside an AZ (cheaper for NLB, and contains an AZ problem), but it overloads targets in any AZ with fewer instances. Keep instance counts per AZ balanced.
- **Long deregistration delay** protects long requests but slows every deployment and scale-in by up to that amount.
- **Fail open** keeps a site up during a bad health check, but it also sends traffic to genuinely broken targets.

## When to use it, and when not

Use ELB in front of any horizontally scaled fleet: web tiers, APIs, containers. For a single instance with an Elastic IP, a load balancer adds cost with no availability gain. For global traffic steering, ELB is not enough on its own. Combine it with Route 53 or Global Accelerator.

## Worked scenario: the uneven fleet

An NLB spans AZ-A and AZ-B. An ASG ended up with 2 instances in AZ-A and 8 in AZ-B after an AZ-A capacity shortage, and the 2 AZ-A instances are at 95% CPU.

```bash
aws elbv2 modify-load-balancer-attributes \
  --load-balancer-arn arn:aws:elasticloadbalancing:...:loadbalancer/net/api/abc \
  --attributes Key=load_balancing.cross_zone.enabled,Value=true
```

Illustrative. Each instance now gets about 10% instead of 25% versus 6.25%. The cost is EC2 data transfer charges for traffic crossing AZs. The longer-term fix is to rebalance the ASG so each AZ has the same number of instances.

## Exam tips & traps

- **Stem keywords:** "distribute traffic across instances in multiple AZs", "only healthy instances", "decouple tiers" → ELB with target-group health checks.
- **Private instances behind a public LB:** an internet-facing LB in **public subnets**; targets in **private subnets** with no public IP.
- **"Uneven load because AZs have different instance counts"** → enable **cross-zone** load balancing. It's **off by default on NLB/GWLB**, always on for ALB.
- **"Users get errors during scale-in/deploys"** → raise the **deregistration delay** (default **300 s**). **"Backend must log the client IP"** behind an ALB → read **`X-Forwarded-For`**.
- **Classic wrong answers:** putting the ALB's IP in DNS (use the name or an alias); registering targets in an AZ not enabled on the LB; a single-AZ ALB (needs **≥ 2 AZs**).
- **"New instances need time to warm up"** → **slow start mode** (30-900 s, off by default). **"Load balance across on-premises servers or a peered VPC"** → an `ip` **target group** with private IPs. Public IPs aren't allowed.
- **Numbers:** ALB idle timeout **60 s** (raise it for 504s on long requests, and keep the app's keep-alive higher), NLB TCP idle timeout **350 s** · DNS TTL **60 s**; health check **30 s / 5 s / 5 healthy / 2 unhealthy**; ALB subnets **/27** with **8 free IPs**.
