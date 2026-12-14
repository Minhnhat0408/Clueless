---
id: aws-063-alb-nlb-gwlb
domain: aws
title: "ALB vs NLB vs GWLB"
order: 63
section: "HA & Scaling"
sources:
  - https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-listeners.html
  - https://docs.aws.amazon.com/elasticloadbalancing/latest/application/listener-rules.html
  - https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-target-groups.html
  - https://docs.aws.amazon.com/elasticloadbalancing/latest/network/introduction.html
  - https://docs.aws.amazon.com/elasticloadbalancing/latest/network/load-balancer-listeners.html
  - https://docs.aws.amazon.com/elasticloadbalancing/latest/network/network-load-balancers.html
  - https://docs.aws.amazon.com/elasticloadbalancing/latest/network/edit-target-group-attributes.html
  - https://docs.aws.amazon.com/elasticloadbalancing/latest/network/load-balancer-security-groups.html
  - https://docs.aws.amazon.com/elasticloadbalancing/latest/gateway/introduction.html
  - https://docs.aws.amazon.com/elasticloadbalancing/latest/gateway/gateway-load-balancers.html
  - https://docs.aws.amazon.com/waf/latest/developerguide/waf-chapter.html
  - https://aws.amazon.com/elasticloadbalancing/features/
  - https://docs.aws.amazon.com/elasticloadbalancing/latest/gateway/getting-started.html
preQuestions:
  - "A partner's firewall only allows outbound traffic to a fixed list of IP addresses, and your API sits behind an Application Load Balancer. Can you give the partner the ALB's IPs? If not, what do you put in front?"
  - "You must route /api/* to one service and /images/* to another behind a single load balancer. Will a Network Load Balancer do it?"
---
# ALB vs NLB vs GWLB

## The problem

All Elastic Load Balancing types share the same skeleton: nodes per AZ, listeners, target groups and health checks ([[aws-062-elb-architecture|ELB architecture]]). They differ in **how much of the traffic they understand**. That decides what they can do, how fast they are, and what the target sees. A large share of SAA-C03 load-balancer questions comes down to "which type?", and the stem almost always contains one keyword that settles it.

## The mechanism: three depths of inspection

### Application Load Balancer: reads the HTTP request (layer 7)

An ALB terminates the client's HTTP or HTTPS connection and **parses the request**: method, host, path, headers, query string and source IP. Its listeners speak **HTTP and HTTPS**, and it supports WebSockets, HTTP/2 on HTTPS listeners (up to 128 parallel requests on one connection) and gRPC.

Each listener has **rules**, evaluated in priority order with the **default rule last**. A rule's conditions can be:

- `host-header` (`api.example.com`), `path-pattern` (`/images/*`);
- `http-header`, `http-request-method`, `query-string`, `source-ip`.

Each rule ends in exactly **one** terminal action:

- **forward** to a target group, or to **several weighted target groups** (blue/green, canary);
- **redirect**, for example HTTP → HTTPS with a 301;
- **fixed-response**, for example a 503 maintenance page.

An optional **authenticate** step (Cognito or any OIDC provider) can run before forwarding.

Target types are `instance`, `ip` and **`lambda`**. The ALB is the only ELB type that can invoke a Lambda function. It is also the ELB type that **AWS WAF** attaches to ([[aws-092-waf-shield|WAF & Shield]]).

Because the ALB opens a fresh connection to the target, the target sees the ALB's IP. The client IP travels in **`X-Forwarded-For`**. ALB IP addresses **change** as it scales, so you can't give anyone a fixed IP.

### Network Load Balancer: forwards connections (layer 4)

An NLB never looks inside the payload. It sees protocol, IPs and ports. Listeners are **TCP, UDP, TCP_UDP and TLS**. Recent docs also list **QUIC**, a newer addition that exam questions won't assume. For each new flow it picks a target with a **flow hash** (protocol, source and destination IP and port, plus the TCP sequence number), and the whole connection stays on that target. Because it does so little, it handles **millions of requests per second** at very low latency.

What makes it the answer:

- **Static IPs.** One IP per enabled AZ, and for an internet-facing NLB you can assign **your own Elastic IP per subnet**. This is what firewall allowlists need.
- **Client IP preservation.** For `instance` target groups the target sees the **real client IP** by default. For `ip` targets it's on by default for UDP/TCP_UDP (and can't be turned off), and off by default for TCP/TLS, where you can enable it or use **Proxy Protocol v2**.
- **Non-HTTP protocols.** Gaming, VoIP, IoT over UDP, database or MQTT over TCP.
- **PrivateLink.** An NLB is the front of a **VPC endpoint service**, which other VPCs and accounts consume privately ([[aws-082-vpc-endpoints|VPC endpoints]]).
- **An ALB as a target.** The NLB gives static IPs and PrivateLink, the ALB behind it gives path routing, and the client IP still reaches the ALB, which adds it to `X-Forwarded-For`.
- **TLS pass-through.** A TCP listener on 443 forwards encrypted bytes without decrypting. See [[aws-064-ssl-offload-stickiness|SSL offload & stickiness]].

Newer NLB **listener rules** exist, but they only split traffic by the client's IP version (IPv4 vs IPv6), never by content. NLB **cross-zone** is off by default. **Security groups:** older exam-era material says an NLB has none, so targets had to allow client IPs. Current docs show NLBs support security groups, but only if you attach one **when you create** the NLB. Created without one, it can't get one later.

### Gateway Load Balancer: a bump in the wire (layer 3)

A GWLB is not for serving an application. It inserts a fleet of **third-party virtual appliances** (firewalls, IDS/IPS, deep packet inspection) **transparently** into the traffic path. It listens for **all IP packets on all ports** and sends them to the appliances wrapped in **GENEVE** on **UDP port 6081**. Flow stickiness (5-tuple by default) keeps both directions of a flow on the same appliance. If an appliance fails, existing flows stay with their old appliance and new flows go to healthy ones.

Traffic reaches the GWLB through **Gateway Load Balancer endpoints** (GWLBE), which are PrivateLink endpoints in the consumer VPC used as the **next hop in route tables**.

```mermaid
flowchart LR
    igw["Internet gateway"] -->|"ingress route: next hop GWLBE"| gwe["GWLB endpoint<br/>app VPC"]
    gwe -->|"GENEVE UDP 6081"| gw["GWLB<br/>security VPC"]
    gw --> fw["Firewall appliances"]
    fw --> gw
    gw --> gwe
    gwe --> app["App subnets"]
```

![Internet traffic passes via a GWLB endpoint to security appliances, then to the app](https://docs.aws.amazon.com/images/elasticloadbalancing/latest/gateway/images/vpc-endpoint-service-gwlbe-new.png)
*Figure: GWLB endpoint in the app VPC sends traffic to a Gateway Load Balancer fronting security appliances in a provider VPC. Source: [Elastic Load Balancing User Guide: Getting started with Gateway Load Balancers](https://docs.aws.amazon.com/elasticloadbalancing/latest/gateway/getting-started.html)*

AWS-managed firewalling with no appliances to run is a different service, **AWS Network Firewall**. GWLB is the answer when the stem says "third-party appliance" or "vendor firewall".

## Consequences and trade-offs

| Need | ALB | NLB | GWLB |
|---|---|---|---|
| Route by path, host, header | ✅ | ❌ | ❌ |
| Redirect, fixed response, OIDC auth | ✅ | ❌ | ❌ |
| Lambda target / WAF | ✅ | ❌ | ❌ |
| Static or Elastic IP | ❌ | ✅ one per AZ | ❌ |
| Real client IP at the network level | ❌ (header) | ✅ | ✅ |
| UDP / arbitrary TCP | ❌ | ✅ | all IP |
| PrivateLink endpoint service | ❌ | ✅ | via GWLBE |
| Cross-zone default | on | off | off |

The deeper a load balancer looks, the more it can do and the more work it spends per request. The ALB trades raw speed and static IPs for intelligence. The NLB trades intelligence for speed, fixed addresses and transparency. A common combined design is NLB → ALB, or **Global Accelerator** in front of an ALB ([[aws-080-global-accelerator|Global Accelerator]]) when you need static anycast IPs plus layer-7 routing.

## When to use which

- **Default for web apps, APIs, microservices and containers:** ALB.
- **Static IPs, UDP, extreme throughput, client IP at the packet level, or PrivateLink:** NLB.
- **Inline third-party security appliances for all traffic:** GWLB.
- **Classic Load Balancer:** only for legacy, never for a new design.

## Worked scenario: one hostname, three needs

A SaaS company exposes `api.example.com`:

1. Partners allowlist IPs, so the endpoint needs **fixed IPs**: an **NLB** with an Elastic IP in each of 3 AZs.
2. `/v1/*` goes to an ECS service and `/reports/*` to a Lambda function: an **ALB**, registered as the NLB's target.
3. All inbound traffic must pass the security team's vendor firewall: an **ingress route** on the internet gateway sends traffic to a **GWLB endpoint** first.

```text
Client -> IGW -> GWLBE -> GWLB -> firewall -> GWLBE -> NLB (EIPs) -> ALB
          ALB rules:  path /v1/*      -> forward  tg-ecs      (ip targets)
                      path /reports/* -> forward  tg-lambda   (lambda target)
                      default         -> fixed-response 404
```

Illustrative. The ECS tasks still see the client's IP in `X-Forwarded-For`, because the NLB preserves it when forwarding to the ALB.

## Exam tips & traps

- **Stem → type:** "path-based / host-based routing", "multiple domains", "redirect HTTP to HTTPS", "Lambda target", "WAF" → **ALB**. "Static IP / Elastic IP / allowlist", "UDP", "millions of requests per second", "PrivateLink endpoint service" → **NLB**. "Third-party virtual appliances", "inspect all traffic", "GENEVE" → **GWLB**.
- **Static IPs AND path routing** → **NLB with an ALB target**, or Global Accelerator + ALB.
- **Classic wrong answers:** NLB path routing (it's layer 4); Lambda behind an NLB (ALB only); WAF on an NLB; "ALB has a static IP".
- **GWLB vs Network Firewall:** GWLB scales **your** appliances; Network Firewall is AWS-managed.
- **Client IP:** ALB → `X-Forwarded-For` header; NLB → preserved at the packet level for instance targets.
- **Numbers:** GENEVE **6081**; HTTP/2 up to **128** parallel requests per connection; one static IP or EIP **per AZ** on NLB.
