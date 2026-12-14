---
id: aws-078-acm-cloudfront-tls
domain: aws
title: "ACM & CloudFront SSL/TLS"
order: 78
section: "Global Content Delivery"
sources:
  - https://docs.aws.amazon.com/acm/latest/userguide/acm-overview.html
  - https://docs.aws.amazon.com/acm/latest/userguide/acm-services.html
  - https://docs.aws.amazon.com/acm/latest/userguide/managed-renewal.html
  - https://docs.aws.amazon.com/acm/latest/userguide/dns-renewal-validation.html
  - https://docs.aws.amazon.com/acm/latest/userguide/dns-validation.html
  - https://docs.aws.amazon.com/acm/latest/userguide/import-certificate.html
  - https://docs.aws.amazon.com/acm/latest/userguide/acm-public-certificates.html
  - https://docs.aws.amazon.com/acm/latest/userguide/acm-certificate-characteristics.html
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/cnames-and-https-requirements.html
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/cnames-https-dedicated-ip-or-sni.html
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/using-https-viewers-to-cloudfront.html
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/using-https-cloudfront-to-custom-origin.html
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/using-https-cloudfront-to-s3-origin.html
  - https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/field-level-encryption.html
  - https://docs.aws.amazon.com/cloudfront/latest/APIReference/API_ViewerCertificate.html
  - https://docs.aws.amazon.com/apigateway/latest/developerguide/how-to-edge-optimized-custom-domain-name.html
  - https://docs.aws.amazon.com/global-accelerator/latest/dg/about-endpoints.html
preQuestions:
  - "Your ALB in eu-west-1 already uses an ACM certificate for www.example.com. You now put CloudFront in front of it with the same domain name. Can the distribution reuse that certificate?"
  - "An EC2 origin serves HTTPS with a self-signed certificate, and you set CloudFront's origin protocol policy to HTTPS only. What do viewers get when CloudFront has to fetch from that origin?"
---

# ACM & CloudFront SSL/TLS

## The problem: certificates expire and live in the wrong place

HTTPS needs an X.509 certificate that a browser trusts and that matches the hostname. Running certificates by hand means three chores: proving you own the domain, installing the certificate and private key on every server, and renewing before expiry, which outages show people forget. With a CDN in the path there are **two** TLS connections to get right, not one.

## ACM: how it works

**AWS Certificate Manager (ACM)** issues, stores and renews public and private certificates. It attaches them to **integrated services**: Elastic Load Balancing, CloudFront, API Gateway, Elastic Beanstalk, Cognito, App Runner and others.

1. **Request** a certificate for `example.com`, `*.example.com` or a list of names.
2. **Validate ownership.** With **DNS validation**, ACM gives you one CNAME record per name. Put it in your DNS: Route 53 can add it with one click. As long as the CNAME stays in place, ACM can revalidate without your help.
3. **Issue and attach.** You never handle the private key. The integrated service pulls the certificate by ARN.
4. **Renew.** ACM renews automatically when the certificate is **in use by an AWS service** and its **validation CNAMEs still resolve**. The ARN stays the same, so nothing has to be re-attached.

Some properties have big consequences:

- **Certificates are regional resources.** An ALB in `eu-west-1` uses a certificate from `eu-west-1`. Using the same name on ALBs in two Regions means requesting, and validating, a certificate in each Region. Certificates can't be copied between Regions.
- **CloudFront only reads from `us-east-1`** (N. Virginia), because it is a global service. That answers the first pre-question: the `eu-west-1` certificate can't be used, so request another one for the same name in `us-east-1`. Edge-optimized API Gateway endpoints use CloudFront, so the same rule applies to them.
- **Imported certificates are never renewed by ACM.** If you import a certificate from another CA, you have to watch its expiry (ACM emits EventBridge events) and re-import a new one.
- **A wildcard covers exactly one level.** `*.example.com` covers `www.example.com` but neither `a.b.example.com` nor the apex `example.com`. Add the apex as a second name. The alias record that points the name at CloudFront is covered in [[aws-046-route53-alias-vs-cname|alias vs CNAME]].

**Exam era vs now:**

| Topic | On the exam | As of 2026 |
|---|---|---|
| Certificates on EC2 | Not possible. An ACM public certificate can't be exported, so use a third-party certificate. | A new certificate **requested with export enabled** can be used outside AWS (only certificates created on or after 17 June 2025), and ACM also supports **ACME** issuance on your own hosts. Choose "third-party or self-managed" if the answer options predate this. |
| Validity and renewal | 395-day (about 13-month) certificates, renewed 60 days before expiry | Public certificates are valid for **198 days** and renew **45 days** before expiry. |
| Email validation | An alternative to DNS validation | Being **deprecated throughout 2027**. Use DNS validation. |
| Price | Public certificates for integrated services are free | Still free, including exported and ACME-issued ones |

## CloudFront: two TLS legs

```mermaid
sequenceDiagram
    participant V as Viewer
    participant E as CloudFront edge
    participant O as Origin
    V->>E: ClientHello with SNI www.example.com
    E-->>V: certificate for www.example.com from ACM us-east-1
    V->>E: GET /cart over TLS
    E->>O: new TLS connection per origin protocol policy
    O-->>E: origin certificate, must chain to a trusted CA and match the origin name
    E-->>V: response
```

### Leg 1: viewer to CloudFront

- The default `*.cloudfront.net` domain comes with CloudFront's own certificate.
- For your own domain, add it as an **alternate domain name**. Then attach a certificate that covers it, either ACM-issued or imported, **in `us-east-1`**. A distribution takes one certificate.
- **SNI**: the client sends the hostname in its TLS ClientHello, so CloudFront can serve many certificates from shared IP addresses. It is recommended and free. All browsers and clients released after 2010 support it.
- **Dedicated IP** (`vip`): CloudFront gives your certificate its own IP addresses at **every** edge location. This serves very old clients that don't send SNI, at an **extra monthly charge**.
- The **security policy** sets the minimum TLS version and ciphers for viewers, for example `TLSv1.2_2021`.
- The **viewer protocol policy** is set per behaviour:
  - **HTTP and HTTPS**;
  - **Redirect HTTP to HTTPS**: a 301 for GET and HEAD, a 307 for other methods;
  - **HTTPS only**: plain HTTP gets a 403.

### Leg 2: CloudFront to origin

The **origin protocol policy** is HTTP only, HTTPS only, or **Match viewer**. Use Match viewer only when viewers are forced onto HTTPS.

For HTTPS to a custom origin:

- The origin's certificate must chain to a CA on the **Mozilla Included CA list**. ACM certificates qualify.
- One of its names must match the **origin domain name**, or the `Host` header if you forward it.
- If the certificate is **self-signed, expired, invalid or sent in the wrong chain order**, CloudFront drops the connection and returns **502 Bad Gateway**. That answers the second pre-question.

TLS termination on the load balancer itself is covered in [[aws-064-ssl-offload-stickiness|SSL offload]].

For other origins:

- **ALB as origin:** give it an ACM certificate **in the ALB's own Region**. Only the viewer-side certificate has to be in `us-east-1`.
- **S3 REST endpoint:** HTTPS works.
- **S3 website endpoint:** **HTTP only**, because S3 doesn't offer HTTPS there.

### Field-level encryption

For data such as card numbers, CloudFront can encrypt **up to 10 specified POST form fields** at the edge with your public key. Every tier behind it sees ciphertext, and only the component holding the private key can decrypt them.

## When to use what

- Public site or API on AWS: **ACM-issued with DNS validation**. It is free and renews itself.
- A certificate from a CA your company mandates: **import** it, and own the renewal.
- An end-to-end encryption requirement: viewer policy **Redirect HTTP to HTTPS** or **HTTPS only**, origin policy **HTTPS only**, and a trusted certificate on the origin.
- Very old clients: a **dedicated IP**. Otherwise always use SNI.

## Worked scenario: shop.example.com end to end

The ALB is in `ap-southeast-1`, and the brand wants HTTPS everywhere.

1. Request the viewer certificate, which **must** be in `us-east-1`:

```bash
aws acm request-certificate --region us-east-1 \
  --domain-name shop.example.com \
  --subject-alternative-names example.com \
  --validation-method DNS
```

2. Create the CNAMEs that ACM returns in Route 53. Status moves to `ISSUED`.
3. Request a second certificate for `origin.shop.example.com` in **`ap-southeast-1`**, attach it to the ALB's HTTPS listener, and point a Route 53 alias at the ALB under that name.
4. Distribution settings (illustrative):

```json
"Aliases": { "Quantity": 1, "Items": ["shop.example.com"] },
"ViewerCertificate": {
  "ACMCertificateArn": "arn:aws:acm:us-east-1:111122223333:certificate/abcd-1234",
  "SSLSupportMethod": "sni-only",
  "MinimumProtocolVersion": "TLSv1.2_2021" }
```

5. The origin is `origin.shop.example.com`, with origin protocol policy **HTTPS only**. The default behaviour uses **Redirect HTTP to HTTPS**.

If someone had set the origin domain to the ALB's raw `*.elb.amazonaws.com` name, it wouldn't match the ALB's certificate and viewers would get 502s. Both certificates now renew on their own as long as their CNAMEs stay in DNS and they stay attached.

## Exam tips & traps

- **Stem keywords.**
  - "Custom domain on CloudFront with ACM": request the certificate in **us-east-1**.
  - "Same domain on ALBs in two Regions": one certificate **per Region**.
  - "Automatic renewal": **ACM-issued plus DNS validation**, not imported.
  - "Clients that don't support SNI": a **dedicated IP**, at extra cost.
- **Classic wrong answers.**
  - "Copy the certificate to us-east-1": you can't. Request a new one there.
  - "Imported certificates renew automatically": they don't.
- **Origin certificate rules.** It must come from a trusted CA and match the origin name; a self-signed certificate means **502**. S3 website endpoints are HTTP only.
- **Viewer redirects and refusals.** Redirect HTTP to HTTPS sends a 301 for GET; HTTPS only sends a 403 for plain HTTP.
- **Numbers:**
  - one certificate per distribution;
  - field-level encryption covers up to 10 fields;
  - public certificates are valid 198 days and renew 45 days before expiry (as of 2026);
  - SNI is supported by clients released after 2010.
