---
id: aws-064-ssl-offload-stickiness
domain: aws
title: "SSL Offload & Session Stickiness"
order: 64
section: "HA & Scaling"
sources:
  - https://docs.aws.amazon.com/elasticloadbalancing/latest/application/create-https-listener.html
  - https://docs.aws.amazon.com/elasticloadbalancing/latest/application/https-listener-certificates.html
  - https://docs.aws.amazon.com/elasticloadbalancing/latest/application/describe-ssl-policies.html
  - https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-target-groups.html
  - https://docs.aws.amazon.com/elasticloadbalancing/latest/application/edit-target-group-attributes.html
  - https://docs.aws.amazon.com/elasticloadbalancing/latest/application/mutual-authentication.html
  - https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-limits.html
  - https://docs.aws.amazon.com/elasticloadbalancing/latest/APIReference/API_TargetGroupAttribute.html
  - https://docs.aws.amazon.com/elasticloadbalancing/latest/APIReference/API_CreateListener.html
  - https://docs.aws.amazon.com/elasticloadbalancing/latest/network/load-balancer-listeners.html
  - https://docs.aws.amazon.com/elasticloadbalancing/latest/network/edit-target-group-attributes.html
  - https://docs.aws.amazon.com/elasticloadbalancing/latest/classic/elb-sticky-sessions.html
preQuestions:
  - "Compliance says the load balancer must never see decrypted traffic. Which load balancer type and which listener protocol do you pick?"
  - "You turn on sticky sessions so users stop losing their shopping carts. Then one instance crashes. What happens to the carts of users who were stuck to it?"
---
# SSL Offload & Session Stickiness

## The problem

Two design questions come up whenever HTTPS traffic goes through a load balancer.

1. **Where does TLS end?** Decrypting costs CPU and needs the private key. If the load balancer decrypts, it can read paths and headers to route, and the servers are spared the crypto. But the traffic behind it may then be plaintext, and some compliance regimes forbid that. Some forbid the load balancer from ever holding the key at all.
2. **Does a user keep hitting the same server?** An application that keeps sessions in memory (a cart, a login) breaks when request 2 lands on a different instance from request 1.

Both are tested on SAA-C03, usually together with ALB vs NLB ([[aws-063-alb-nlb-gwlb|ALB vs NLB vs GWLB]]).

## The mechanism: three places to end TLS

```mermaid
flowchart LR
    subgraph bridging["Bridging"]
      c1["Client"] -->|"HTTPS"| a1["ALB decrypts,<br/>routes, re-encrypts"] -->|"HTTPS"| t1["Target with cert"]
    end
    subgraph pass["Pass-through"]
      c2["Client"] -->|"TLS bytes"| n2["NLB TCP 443<br/>never decrypts"] -->|"same TLS session"| t2["Target with real cert"]
    end
    subgraph offload["Offload"]
      c3["Client"] -->|"HTTPS"| a3["ALB decrypts"] -->|"plain HTTP"| t3["Target, no cert"]
    end
```

**SSL offload.** An ALB **HTTPS listener** forwards to an **HTTP target group**. The certificate and all the TLS work stay on the load balancer, and targets get plain HTTP inside the VPC. This is the cheapest option for the targets and the simplest certificate management: one certificate, typically from ACM, which renews automatically.

**SSL bridging (re-encryption).** An HTTPS listener forwards to an **HTTPS target group**. The ALB decrypts (so it can still route on path and host and apply WAF), then opens a **new** TLS connection to the target. Targets need a certificate, and here is a heavily tested detail: the ALB **does not validate target certificates**, so a **self-signed or even expired** certificate works. The VPC authenticates traffic between the load balancer and the target at the packet level.

**SSL pass-through.** An NLB with a **TCP listener on port 443** forwards the encrypted bytes untouched. The TLS session runs end to end between the client and the target. The load balancer has no key and cannot read anything, so no path routing and no WAF. Every target holds the real public certificate and does the crypto. An ALB **cannot** do pass-through, because an HTTPS listener always terminates.

Watch the NLB wording. A **TLS listener** on an NLB **terminates** TLS with a certificate, which is offload (to a TCP target group) or re-encryption (to a TLS target group). Only a **TCP** listener passes through.

| | Offload | Bridging | Pass-through |
|---|---|---|---|
| Listener → target group | ALB HTTPS → HTTP | ALB HTTPS → HTTPS | NLB TCP:443 → TCP |
| LB holds a key / sees content | yes | yes | **no** |
| Encrypted to the target | no | yes | yes, one session |
| Target certificate | none | any, not validated | real, trusted |

### Certificates, SNI and security policies

An HTTPS (or NLB TLS) listener has exactly one **default certificate**, and you can add more to its **certificate list**. With **SNI** (Server Name Indication), the client sends the hostname it wants during the handshake, and the load balancer picks the matching certificate. So one listener on 443 can serve `shop.example.com` and `blog.example.org` with separate certificates. The default certificate is used when the client sends no SNI or nothing matches. An ALB allows **25** certificates beyond the default (an adjustable quota). Without SNI, the alternatives are a wildcard certificate, which covers one subdomain level (`*.example.com` covers `a.example.com`), or a SAN certificate. Where certificates come from and their Region rules are covered in [[aws-078-acm-cloudfront-tls|ACM & CloudFront TLS]].

A **security policy** fixes which TLS versions and ciphers the listener accepts. **Exam era vs now:** the classic default is `ELBSecurityPolicy-2016-08`, which still allows TLS 1.0–1.2, and the CLI, CloudFormation and CDK still default to it. As of 2026 the **console** default is `ELBSecurityPolicy-TLS13-1-2-Res-PQ-2025-09` (TLS 1.3 and 1.2, with post-quantum key exchange). "Require TLS 1.2+" or "FIPS" in a stem means choosing the right policy on the listener.

**Mutual TLS** on an ALB has two modes. In **passthrough** mode the ALB forwards the client certificate chain to targets in `X-Amzn-Mtls-*` headers, and the targets verify it. In **verify** mode the ALB checks client certificates against a **trust store** itself.

## The mechanism: sticky sessions

Stickiness is a **target group** attribute, not a listener or load balancer setting.

**ALB duration-based stickiness** (`lb_cookie`):

1. The first request has no cookie, so the routing algorithm picks target A.
2. The ALB adds an encrypted cookie named **`AWSALB`** (plus `AWSALBCORS` for cross-site requests) that encodes "target A".
3. Later requests carry the cookie, and the ALB sends them to A.

The stickiness duration is configurable from **1 second to 7 days** (default **1 day**). The cookie's own expiry is a fixed 7 days and can't be configured. If A becomes unhealthy, is deregistered or is draining, the ALB picks a new healthy target and **rewrites the cookie**.

**ALB application-based stickiness** (`app_cookie`). Your application sets its own cookie (its name is configured on the target group). The ALB adds an `AWSALBAPP-n` cookie next to it. Names starting `AWSALB`, `AWSALBAPP` and `AWSALBTG` are reserved. Because each target group has its own cookie name, app-based stickiness works across **multiple ALB layers**, whereas `AWSALB` is a single name and can be sticky on only one layer. After a failover, an app-based session stays on its new target even when the old one recovers.

**Rules worth remembering:**

- Stickiness **requires cross-zone load balancing to be on**. Enabling it on a target group with cross-zone off fails.
- WebSocket connections are sticky anyway: after the HTTP 101 upgrade, cookies aren't used.
- App-based stickiness doesn't work with weighted target groups.

**NLB stickiness** uses **`source_ip`**, with no cookies. Everyone behind one corporate NAT shares an IP and lands on the same target. It is **not supported on TLS (or QUIC) listeners**, and it may reset when targets change health or are registered or deregistered. The legacy Classic Load Balancer's cookie is `AWSELB`.

## Consequences and trade-offs

Stickiness hides a design problem but doesn't fix it:

- **Uneven load.** Heavy users pile onto one instance, and instances added by a scale-out only get new users.
- **Lost state.** When a stuck-to instance fails or is scaled in, the session data in its memory is gone. The user is re-routed and loses the cart anyway.

The real fix is **stateless** servers, with session state kept in a shared store such as ElastiCache or DynamoDB ([[aws-101-dax-elasticache|caching]]). Then any instance can serve any request and Auto Scaling stays clean.

For TLS: offload is cheapest and simplest. Bridging buys encryption in transit everywhere and keeps layer-7 features. Pass-through buys "the load balancer never sees plaintext" and gives up all layer-7 features.

## Worked scenario: a regulated checkout

A payments service must encrypt traffic all the way to the instance, while still routing `/api/*` and `/static/*` to different fleets and using WAF:

```bash
aws elbv2 create-target-group --name api-https --protocol HTTPS --port 443 \
  --vpc-id vpc-0abc --target-type instance
aws elbv2 create-listener --load-balancer-arn arn:...:loadbalancer/app/pay/1 \
  --protocol HTTPS --port 443 --ssl-policy ELBSecurityPolicy-TLS13-1-2-2021-06 \
  --certificates CertificateArn=arn:aws:acm:...:certificate/pay \
  --default-actions Type=forward,TargetGroupArn=arn:...:targetgroup/api-https/2
```

Illustrative. This is **bridging**: the instances can run a self-signed certificate. The policy is set explicitly, because the CLI default would allow TLS 1.0. If the auditor instead demands that **no AWS-managed component** decrypt, the design switches to an **NLB TCP:443** listener and loses path routing and WAF at the load balancer.

## Exam tips & traps

- **"End-to-end encryption, the load balancer must not decrypt"** → **NLB, TCP listener on 443** (pass-through). An NLB **TLS** listener terminates TLS, so it is wrong here.
- **"Encrypt to the instances but keep path routing/WAF"** → ALB HTTPS listener → **HTTPS target group** (bridging). Target certificates aren't validated, so self-signed is fine.
- **"Offload CPU from web servers, manage certificates centrally"** → ALB HTTPS listener → HTTP targets, with an ACM certificate.
- **"Many HTTPS domains on one load balancer"** → **SNI** with a certificate list (25 per ALB beyond the default).
- **"Users lose sessions when hitting other instances"** → quick fix: **sticky sessions**. Better: **external session store**.
- **Classic wrong answers:** "an ALB can pass TLS through"; "stickiness is set on the listener"; "stickiness makes the app highly available"; "NLB stickiness uses cookies".
- **Numbers:** stickiness duration **1 s – 7 days, default 1 day**; cookie names **AWSALB / AWSALBAPP / AWSELB (CLB)**.
