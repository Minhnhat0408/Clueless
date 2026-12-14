---
id: aws-080-global-accelerator
domain: aws
title: "AWS Global Accelerator"
order: 80
section: "Global Content Delivery"
sources:
  - https://docs.aws.amazon.com/global-accelerator/latest/dg/what-is-global-accelerator.html
  - https://docs.aws.amazon.com/global-accelerator/latest/dg/introduction-how-it-works.html
  - https://docs.aws.amazon.com/global-accelerator/latest/dg/introduction-components.html
  - https://docs.aws.amazon.com/global-accelerator/latest/dg/about-endpoint-groups-traffic-dial.html
  - https://docs.aws.amazon.com/global-accelerator/latest/dg/about-endpoints-endpoint-weights.html
  - https://docs.aws.amazon.com/global-accelerator/latest/dg/about-endpoint-groups-health-check-options.html
  - https://docs.aws.amazon.com/global-accelerator/latest/dg/preserve-client-ip-address.html
  - https://docs.aws.amazon.com/global-accelerator/latest/dg/about-accelerators.eip-accelerator.html
  - https://docs.aws.amazon.com/global-accelerator/latest/dg/introduction-pricing.html
  - https://docs.aws.amazon.com/global-accelerator/latest/dg/limits-global-accelerator.html
  - https://aws.amazon.com/global-accelerator/faqs/
preQuestions:
  - "A multiplayer game runs UDP servers in two Regions, and players far away suffer lag. Can CloudFront fix this, and if not, what does?"
  - "Your app sits behind Route 53 failover records with a 60-second TTL. The primary Region dies. Do all clients move to the secondary within a minute, or could some keep hitting the dead Region much longer?"
---
# AWS Global Accelerator

## The problem: the public internet is the slow, unpredictable part

A user in São Paulo calls an API running in `us-east-1`. Their packets cross maybe a dozen ISP networks before reaching AWS. Each hop adds latency, and any congested peering link adds **jitter** (variation in delay) and packet loss. You can't fix those networks, and you can't cache an API response or a game packet.

Two further problems hide here:

- **Changing IPs.** An Application Load Balancer's (ALB's) IP addresses can change over time, so a customer whose firewall only allows fixed IPs can't allow-list it.
- **Slow failover.** DNS-based failover (Route 53) only works once clients re-resolve the name. Resolvers and applications that cache answers longer than the TTL keep sending traffic to the dead Region.

**AWS Global Accelerator** attacks all three. It is a **network-layer (layer 4, TCP/UDP) proxy** that runs at AWS **edge locations**, the same worldwide points of presence CloudFront uses.

## The mechanism

### Two static anycast IPs

When you create an accelerator, AWS gives it **two static IPv4 addresses**, or **four** (2 IPv4 + 2 IPv6) for a dual-stack accelerator. These are **anycast** addresses: the same IPs are announced from many edge locations at once, so the internet's own routing delivers each client's packets to the **nearest** edge.

- The two IPs come from two independent **network zones** (isolated infrastructure, like AZs for the edge). If one address is blocked or disrupted, clients can retry the other.
- The IPs stay yours **as long as the accelerator exists, even when it is disabled**. Only **deleting** the accelerator releases them. You can also bring your own IPv4 range (BYOIP).

### From the edge to your Region

At the edge, Global Accelerator **terminates the client's TCP connection** and, almost at once, opens a new one to your endpoint. That new leg travels over the **AWS global network**, not the public internet. The client's handshake therefore completes against a nearby edge, which cuts round trips, and the long-haul part runs on a monitored, uncongested backbone.

The configuration has four layers:

| Component | What it holds |
|---|---|
| **Listener** | Port or port range plus protocol: **TCP, UDP or both** |
| **Endpoint group** | One per **Region**, with a **traffic dial** (default 100%) and health-check settings |
| **Endpoint** | An **ALB** (internet-facing or internal), **NLB**, **EC2 instance** or **Elastic IP**, each with a **weight** (default 128, max 255) |
| **Accelerator** | **Standard** (best healthy endpoint) or **custom routing** (deterministic mapping) |

```mermaid
flowchart LR
    u1["Player in Tokyo"] -->|"anycast IP"| e1["Nearest edge"]
    u2["Player in Paris"] -->|"same IP"| e2["Nearest edge"]
    e1 -->|"AWS backbone"| g1["Endpoint group ap-northeast-1, dial 100%"]
    e2 -->|"AWS backbone"| g2["Endpoint group eu-west-1, dial 100%"]
    g1 --> n1["NLB or EC2, weighted"]
    g2 --> n2["ALB, weighted"]
    g1 -.->|"no healthy endpoint"| g2
```

### Choosing an endpoint

For a **standard accelerator**, the edge picks the endpoint group closest to the user, then an endpoint inside it by weight, skipping unhealthy ones.

- **Traffic dial** (per endpoint group) caps the share of traffic *already directed to that Region* that the group accepts. Set us-east-1 to 50%, and half of what would have gone there spills to the next-best Region. Set it to 0 to drain a Region for maintenance.
- **Weights** (per endpoint) split a group's traffic in proportion to each weight, for example to test a new stack inside one Region.
- **Health checks.** For ALB and NLB endpoints, Global Accelerator uses the load balancer's own target health. It probes EC2 and EIP endpoints itself, and a **UDP listener is health-checked over TCP**, so the instance needs a TCP server on that port. If **no** endpoint is healthy, it **fails open** and sends traffic to all of them.

Two consequences are easy to miss.

1. **Failover applies to new connections.** An established connection keeps going to its endpoint, even an unhealthy or removed one, until the **idle timeout** expires: **340 seconds for TCP, 30 seconds for UDP**. Traffic dial changes also affect only new connections.
2. **Pings never reach you.** The edge answers ICMP echo itself, so `ping` measures the distance to the edge, not to your servers.

### Custom routing accelerators

A **custom routing accelerator** maps each accelerator port to one specific EC2 private IP and port in a VPC subnet. Your matchmaking service decides that player 42 joins the session on instance X, port 7001, and hands the player the matching accelerator IP and port. It has **no health checks and no failover**, because you chose the destination. It supports **IPv4 only**.

### Client IP preservation

Because the edge terminates connections, the source IP your endpoint sees may be the accelerator's. Client IP preservation is available for **ALB**, **EC2** and **NLB with security groups** endpoints. It is **not** available for **Elastic IP** endpoints or NLBs **without** security groups. Custom routing endpoints always see the client IP.

## Consequences and trade-offs

- **Global Accelerator vs CloudFront.** Both use edge locations and both integrate with AWS Shield. **CloudFront** is an HTTP(S) content delivery network that **caches**. **Global Accelerator** never caches: it carries any TCP or UDP traffic. See [[aws-076-cloudfront-architecture-origins|CloudFront architecture]].
- **Global Accelerator vs Route 53.** Route 53 routing policies ([[aws-048-route53-routing-policies|routing policies]]) are cheap but depend on DNS caching. Global Accelerator moves traffic behind IPs that never change, so failover does not wait for clients to re-resolve.
- **Cost.** You pay a **fixed hourly fee per accelerator, enabled or disabled**, plus a per-GB premium on the dominant traffic direction on top of normal data transfer, plus public IPv4 address charges. A forgotten disabled accelerator still bills.
- **Quotas** (default): **20 standard** and **10 custom routing** accelerators per account, **10 listeners** per accelerator, and **10 endpoints** per endpoint group. Quotas live in `us-east-1`, but the API always runs in `us-west-2`.

## When to use it, and when not

Use it for:

- **Non-HTTP** global workloads: UDP games, VoIP, IoT over MQTT.
- HTTP apps that need **static IPs** for allow-listing, or **deterministic, fast multi-Region failover**.
- Blue/green shifting between Regions with traffic dials.

Don't use it for:

- **Cacheable** web content: use CloudFront.
- A single-Region app whose clients are all nearby: an ALB or NLB alone is enough.
- **S3 buckets or on-premises servers** as direct endpoints. Neither is supported. For on-premises, put an NLB in a Region in front of them.

For static IPs in **one** Region only, an NLB with Elastic IPs is cheaper ([[aws-063-alb-nlb-gwlb|ALB vs NLB vs GWLB]]).

## Worked scenario: shifting 10% of traffic to a new Region

A trading API runs behind an ALB in `eu-west-1`. You add a new stack in `eu-central-1` and want European users to try it gradually. Create the endpoint group with a low dial:

```bash
aws globalaccelerator create-endpoint-group \
  --region us-west-2 \
  --listener-arn arn:aws:globalaccelerator::111122223333:accelerator/abcd/listener/0123 \
  --endpoint-group-region eu-central-1 \
  --traffic-dial-percentage 10 \
  --endpoint-configurations EndpointId=arn:aws:elasticloadbalancing:eu-central-1:111122223333:loadbalancer/app/new-api/5678,Weight=128,ClientIPPreservationEnabled=true
```

Note `--region us-west-2`: every Global Accelerator API call goes there, whatever Region the endpoints live in. Users near Frankfurt are now directed to `eu-central-1`, but the group accepts only **10%** of them. The other 90% overflow to the next-closest healthy group, `eu-west-1`.

Raise the dial to 50, then 100, as error rates stay low. Existing connections are not cut at each step. If the new ALB fails its health checks, new connections flow back to `eu-west-1` immediately, and clients keep calling the same two IPs throughout.

## Exam tips & traps

- **Stem keywords:** "static IP addresses", "allow-list", "UDP", "gaming", "VoIP", "MQTT", "fast regional failover without DNS caching". Each points to **Global Accelerator**.
- **Classic wrong answer: CloudFront for UDP or non-HTTP.** CloudFront is HTTP(S) only. Conversely, Global Accelerator is wrong for "cache static content near users".
- **Classic wrong answer: Route 53 failover for "immediate" failover.** It is limited by DNS caching. Global Accelerator keeps the same IPs.
- **"Send X% of users to a Region"** → **traffic dial**. **"Split traffic between endpoints in one Region"** → **endpoint weights**.
- **"Route each player to a specific server and port"** → **custom routing accelerator**, which has no automatic failover.
- **Numbers:** **2** static IPv4 (4 with dual-stack). Idle timeout **340 s TCP / 30 s UDP**. Default weight **128** (max 255). Traffic dial default **100%**.
- **Trap:** disabling an accelerator keeps its IPs **and** its hourly charge. Only deleting releases the IPs.
