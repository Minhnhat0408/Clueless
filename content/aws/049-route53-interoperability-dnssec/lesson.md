---
id: aws-049-route53-interoperability-dnssec
domain: aws
title: "Route 53 Interoperability & DNSSEC"
order: 49
section: "Route 53"
sources:
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/MigratingDNS.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/migrate-dns-domain-in-use.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/domain-name-servers-glue-records.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/domain-transfer-to-route-53.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/domain-register.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/dns-configuring-dnssec.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/dns-configuring-dnssec-cmk-requirements.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/dns-configuring-dnssec-enable-signing.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/dns-configuring-dnssec-ksk.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/dns-configuring-dnssec-disable.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/resolver-dnssec-validation.html
  - https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/DNSLimitations.html
preQuestions:
  - "Your domain is registered at a third-party registrar, and you want Route 53 to answer its DNS queries. Do you have to transfer the domain registration to Route 53 first?"
  - "You enable DNSSEC signing on a Route 53 hosted zone but never add anything at your registrar. Will validating resolvers on the internet now reject forged answers for your domain?"
---

# Route 53 Interoperability & DNSSEC

## The problem: two roles, and two trust questions

For a name like `example.com` to resolve, two parties must cooperate:

- The **registrar** holds your registration. Its only DNS job is to publish, in the parent zone (`.com`), the **NS records** that name your authoritative servers, plus **DS records** if you use DNSSEC.
- The **DNS host** runs those authoritative servers and holds the actual records. In Route 53, that is a hosted zone ([[aws-045-route53-hosted-zones-records|hosted zones]]).

Route 53 can play either role, both, or neither. Questions in this area are about *who must update what* when the roles are split or moved.

The second problem is trust. Plain DNS answers are unsigned UDP packets. An attacker who can inject a forged answer into a resolver's cache (**cache poisoning**) sends your users to their server. **DNSSEC** lets a resolver verify that an answer really came from the zone owner and wasn't altered.

## Mechanism 1: interoperability

```mermaid
flowchart LR
    subgraph REG["Registrar role"]
      R1["Route 53 Domains"]
      R2["Third-party registrar"]
    end
    subgraph HOST["DNS hosting role"]
      H1["Route 53 public hosted zone"]
      H2["Third-party DNS"]
    end
    R1 -->|"automatic at registration"| H1
    R1 -->|"edit name servers in Registered domains"| H2
    R2 -->|"edit NS at that registrar"| H1
    R2 -->|"Route 53 not involved"| H2
```

| Registrar | DNS host | What you do |
|---|---|---|
| Route 53 | Route 53 | Nothing. Registering creates a hosted zone and sets its four name servers on the domain. |
| Route 53 | Other provider | In **Registered domains**, replace the name servers with the other provider's. |
| Other registrar | Route 53 | Create a public hosted zone, recreate the records, then set the zone's **four name servers at the current registrar**. No transfer is needed. |
| Other | Other | Route 53 isn't involved. |

**Moving DNS for a live domain** works because of caching rules.

1. The NS record usually has a TTL of **172,800 seconds (two days)**. Lower it at the old provider, and in the new Route 53 zone, to **60–900 seconds**.
2. Wait for the old two-day TTL to expire, then change the name servers at the registrar.
3. If something breaks, you can switch back within minutes. Once things are stable, raise the NS TTL again.

**Transferring the registration into Route 53** is a separate process:

- **Migrate DNS first** if your current registrar also provides your DNS for free. Some registrars stop serving DNS when the transfer starts.
- Unlock the domain at the current registrar and get the **authorization code**.
- If DNSSEC is on, **remove the DS records and wait at least 24 hours**.
- **ICANN's 60-day rule:** you can't transfer within 60 days of registration, of a previous transfer, or of a registrant contact change.
- For most TLDs, the transfer **adds one year** to the registration. Some geographic TLDs, such as `.uk` and `.jp`, don't get the extra year, so renew those first.
- Generic TLD transfers can take up to seven days to complete.
- A transfer moves the **registration only**. Your records don't move with it.

Two more facts:

- The default quota is **20 domains per account**, and it can be raised.
- AWS warns against using a domain registered in Route 53 as the root-user email domain of the **same** account. If that account is suspended, the domain is suspended too, and you can no longer receive the password-reset email.

## Mechanism 2: how DNSSEC signing works

DNSSEC adds signatures. It does **not encrypt anything**: queries and answers stay readable. It also does nothing against DDoS. It proves **origin and integrity**.

```mermaid
sequenceDiagram
    participant V as Validating resolver
    participant P as Parent zone .com
    participant Z as Route 53 zone example.com
    V->>Z: www.example.com A
    Z-->>V: A record plus RRSIG made with the ZSK
    V->>Z: DNSKEY set
    Z-->>V: ZSK and KSK public keys, signed by the KSK
    V->>P: DS for example.com
    P-->>V: DS equals hash of the KSK, signed by .com
    Note over V: hash matches and every signature verifies, so the answer is accepted
    Note over V: any mismatch means a validation failure, the user gets SERVFAIL
```

- The **zone-signing key (ZSK)** signs every record set, producing **RRSIG** records.
- The **key-signing key (KSK)** signs the **DNSKEY** set, which holds the public ZSK and KSK.
- The **DS record** sits in the **parent** zone and contains a hash of your KSK. The parent's own keys are vouched for by *its* parent, all the way up to the root. That is the **chain of trust**.
- Negative answers are signed too. Route 53 returns NSEC records, so "this name doesn't exist" can't be forged either.

**Signing without a DS record in the parent proves nothing**, because resolvers have no trusted starting point for your keys.

## Route 53 specifics

- **Signing is for public hosted zones only.** You can't sign a private zone.
- **The KSK is backed by a customer managed KMS key** that you own. It must be in **US East (N. Virginia)**, **asymmetric**, with key spec **ECC_NIST_P256**, and used only for signing and verification ([[aws-014-s3-encryption-kms|KMS basics]]). Route 53 can create the key for you. Each key is billed by KMS.
- **You manage the KSK**, including rotation. **Route 53 manages the ZSK.** A zone can have up to **2 KSKs**, which is enough for rotation. A KSK must be set **Inactive** before you can delete it.
- **Signing caps record TTLs at one week.**
- **Multi-vendor setups aren't supported.** All authoritative servers must come from one provider. The parent's DNS provider must also support DS records, or the child zone becomes unresolvable.
- **Alarm on `DNSSECInternalFailure` and `DNSSECKeySigningKeysNeedingAction`.** A broken DNSSEC setup takes your whole domain offline for every validating resolver.

**Validation is a separate switch.** Signing protects *your* zone for everyone else. **DNSSEC validation**, enabled **per VPC** on the VPC Resolver (formerly the Route 53 Resolver), makes *your* instances verify signed public names. If the VPC Resolver forwards a domain to another resolver, that resolver must do the validating. AWS warns that enabling it can break resolution of badly signed domains.

## Trade-offs and when to use DNSSEC

Use DNSSEC when a requirement says "prevent DNS spoofing" or "cache poisoning", or when a compliance regime demands signed DNS. The costs:

- one KMS key per KSK;
- operational risk, because a key or DS mistake makes the domain fail for validating resolvers;
- larger responses, which some middleboxes truncate to 512 bytes or strip.

AWS recommends watching for these problems for about **two weeks** after enabling signing. If you need privacy, DNSSEC is the wrong tool. It signs, it doesn't hide.

## Worked scenario: move DNS from a third-party host, then sign

`example.com` is registered and hosted at a third-party company.

1. Create a public hosted zone and recreate the records. Lower the NS TTL at the old provider and in the new zone to 300 s. Wait two days.
2. At the registrar, replace the name servers with the zone's four `awsdns` servers.
3. Prepare DNSSEC. Lower the zone's highest TTL to 1 hour (AWS's suggestion) and lower the SOA TTL and minimum. Then confirm propagation with `get-change`.
4. Enable signing:

   ```bash
   aws --region us-east-1 route53 create-key-signing-key \
     --hosted-zone-id Z0EXAMPLE --name ksk_2026 --status ACTIVE \
     --key-management-service-arn arn:aws:kms:us-east-1:111111111111:key/abcd-... \
     --caller-reference ksk-2026-12-14
   aws --region us-east-1 route53 enable-hosted-zone-dnssec --hosted-zone-id Z0EXAMPLE
   ```

5. Wait at least the old maximum TTL, so resolvers drop their unsigned answers.
6. Run `get-dnssec` to read the DS value, then add it at the third-party registrar. If the registrar lets you, set the DS TTL low, around 5 minutes.
7. Check the result with `dig +dnssec www.example.com`. The output (illustrative) should show RRSIG records, and a validating resolver should set the `ad` flag.

**Rollback runs in reverse:** remove the DS at the registrar first, wait for the DS TTL to expire, and only then disable signing. If you disable signing while the DS still exists, resolvers expect signatures that no longer arrive, and the domain fails for every validating resolver.

## Exam tips & traps

- **Stem keywords:**
  - "Domain registered with another provider, want Route 53 DNS" → a public hosted zone, then **update NS at that registrar**. No transfer is needed.
  - "Protect against spoofing or cache poisoning" → **DNSSEC signing** plus a **DS record** in the parent.
  - "EC2 instances must reject tampered public answers" → **DNSSEC validation** on the VPC Resolver.
- **Classic wrong answers:**
  - "Transferring the domain moves my records". It doesn't.
  - "DNSSEC encrypts DNS". It only signs.
  - "Use a symmetric key, or a KMS key in my app's Region". The key must be asymmetric ECC_NIST_P256 in **us-east-1**.
- **Key ownership:** you own the **KSK**, and Route 53 owns the **ZSK**. Disable DNSSEC by removing the **DS first**.
- **"Transfer rejected, domain registered last month"** → the **60-day** ICANN rule.
- **Numbers:** NS TTL is typically 2 days, lowered to 60–900 s before migrating; wait 24 h after removing DS before a transfer; up to 2 KSKs per zone; the signed-zone TTL is capped at 1 week; 20 domains per account by default.
