---
id: aws-093-cloudhsm
domain: aws
title: "AWS CloudHSM"
order: 93
section: "Security, Deployment & Operations"
sources:
  - https://docs.aws.amazon.com/cloudhsm/latest/userguide/introduction.html
  - https://docs.aws.amazon.com/cloudhsm/latest/userguide/clusters.html
  - https://docs.aws.amazon.com/cloudhsm/latest/userguide/cluster-architecture.html
  - https://docs.aws.amazon.com/cloudhsm/latest/userguide/cluster-hsm-types.html
  - https://docs.aws.amazon.com/cloudhsm/latest/userguide/manage-backups.html
  - https://docs.aws.amazon.com/cloudhsm/latest/userguide/manage-hsm-users.html
  - https://docs.aws.amazon.com/cloudhsm/latest/userguide/limits.html
  - https://docs.aws.amazon.com/cloudhsm/latest/userguide/use-cases.html
  - https://docs.aws.amazon.com/cloudhsm/latest/userguide/create-cluster.html
  - https://docs.aws.amazon.com/cloudhsm/latest/userguide/create-hsm.html
  - https://aws.amazon.com/cloudhsm/faqs/
  - https://docs.aws.amazon.com/kms/latest/developerguide/keystore-cloudhsm.html
  - https://docs.aws.amazon.com/kms/latest/developerguide/create-keystore.html
  - https://docs.aws.amazon.com/kms/latest/developerguide/overview.html
preQuestions:
  - "Your security team loses the passwords of every user on your CloudHSM cluster. Can AWS Support reset them so you can get at your keys again?"
  - "You want S3 SSE-KMS encryption to use key material that lives in your own CloudHSM cluster. Does S3 talk to CloudHSM directly, or does something sit in between?"
---
# AWS CloudHSM

## The problem: "only we may hold the keys"

[[aws-014-s3-encryption-kms|AWS KMS]] is the default answer for encryption keys on AWS. It is a **multi-tenant** managed service: AWS runs the hardware and software, many customers' keys are protected by the same fleet, and you control access with key policies and IAM. That is enough for most companies. Some are not satisfied:

- A regulator or internal policy may demand keys in **dedicated hardware that only the company controls**, where the cloud provider has no access at all.
- An existing application may already talk to an HSM through a **standard crypto API**: PKCS#11, Java JCE, or Microsoft CNG/KSP. The KMS API is none of these.

A **hardware security module (HSM)** is a tamper-resistant device that generates, stores and uses cryptographic keys, so the keys never leave it in plaintext. **AWS CloudHSM** rents you **single-tenant** HSMs that sit in your VPC. **FIPS 140** is the US government standard for crypto modules. Level 3 adds physical tamper resistance and identity-based authentication. CloudHSM HSMs in FIPS-mode clusters are validated at **FIPS 140-2 Level 3 or FIPS 140-3 Level 3**.

## The mechanism: clusters, ENIs and HSM users

### Where the HSM actually lives

You create a **cluster** and choose a VPC and subnets for it. AWS recommends one subnet in each AZ. Each time you add an HSM, you pick an AZ:

1. CloudHSM places an **elastic network interface (ENI) in your subnet**. That ENI is the only way to talk to the HSM.
2. The **HSM itself** lives in a separate **VPC owned by AWS CloudHSM**, in the same AZ as its ENI.
3. Your applications run the **CloudHSM client software**, usually on EC2 "client instances" in the same VPC. Any compatible host that can reach the ENIs works. The client keeps an end-to-end encrypted channel to every HSM in the cluster.

![Three HSMs in separate AZs, each reached through an ENI in the customer VPC](https://docs.aws.amazon.com/images/cloudhsm/latest/userguide/images/cluster-architecture.png)
*Figure: a three-HSM cluster and the customer VPC ENIs. Source: [CloudHSM guide: Cluster architecture](https://docs.aws.amazon.com/cloudhsm/latest/userguide/cluster-architecture.html)*

```mermaid
flowchart LR
  subgraph cust["Your VPC"]
    app["Client instance with CloudHSM SDK"]
    e1["HSM ENI, AZ a"]
    e2["HSM ENI, AZ b"]
  end
  subgraph svc["AWS-owned CloudHSM VPC"]
    h1["HSM 1"]
    h2["HSM 2"]
  end
  app --> e1 --> h1
  app --> e2 --> h2
  h1 <-->|"keys and users kept in sync"| h2
```

CloudHSM **keeps every HSM in a cluster in sync**. A key created on one HSM appears on the others, and the client spreads requests across them and routes around a failed one. A cluster holds **1 to 28 HSMs**. The default quota is **6 HSMs** per account per Region, which you can raise.

### Who controls what

This split is the heart of the service, and of most exam questions:

| AWS does | You do |
|---|---|
| Hardware, provisioning, configuration and maintenance | Create and manage **HSM users** (crypto officers, crypto users) |
| Replaces an HSM that fails | Create, use and delete **keys** |
| Backs up the cluster **at least once every 24 hours** (encrypted) | Decide **how many HSMs in how many AZs** |
| Runs the CloudHSM API | Integrate your applications |

**HSM users are not IAM users.** IAM decides who may call the CloudHSM *API*: create a cluster, add or delete an HSM. Once the HSM exists, every crypto operation is authenticated with **HSM user credentials** that you created inside the HSM. IAM cannot grant or block key usage.

**AWS has no access to your keys or your HSM credentials.** The CloudHSM FAQ is blunt: if you lose your credentials, AWS has no way to recover your keys. That answers the first pre-question: **no**. This is the trade you make for exclusive control.

**High availability is your design choice.** One HSM is a single point of failure. AWS strongly recommends **at least two HSMs in two different AZs** for production, and at least three for mission-critical workloads.

### Cluster modes

A cluster runs in **FIPS mode**, which allows only FIPS-approved keys and algorithms, or **non-FIPS mode**, which allows everything the HSM supports. The mode **cannot be changed after creation**. The documentation notes that every cluster created before June 10, 2024 is in FIPS mode on the `hsm1.medium` type. `hsm1.medium` is reaching end of support, so new clusters are created on `hsm2m.medium`, and non-FIPS mode is available only on that type.

## AWS services can't call CloudHSM, but KMS can

S3, EBS, RDS and the other AWS services encrypt through the **KMS API** only. To use them with your HSMs, you create a **KMS custom key store** backed by CloudHSM, called an *AWS CloudHSM key store*:

- KMS logs in to your cluster as a dedicated crypto user named **`kmsuser`**.
- When you create a KMS key in that key store, KMS generates a **256-bit AES symmetric key inside your cluster**. The key material never leaves your HSMs unencrypted, and the crypto operations run on them.
- The cluster must have **at least two active HSMs in different AZs**. Each cluster can back **only one** key store.
- These keys are **symmetric encryption keys only**. Asymmetric and HMAC KMS keys are not supported in a CloudHSM key store.
- If you **disconnect** the key store, KMS can't use its keys. Anything encrypted under them can't be decrypted until you reconnect.

```mermaid
flowchart LR
  s3["S3, EBS, RDS"] -->|"KMS API"| kms["AWS KMS key in a custom key store"]
  kms -->|"logs in as kmsuser"| cl["Your CloudHSM cluster, 2 or more AZs"]
```

That answers the second pre-question: S3 never talks to CloudHSM. **KMS sits in between**, and you still control access with key policies and IAM on the KMS key.

## CloudHSM vs KMS

| | AWS KMS | AWS CloudHSM |
|---|---|---|
| Tenancy | Multi-tenant managed service | **Single-tenant** HSMs |
| Who can use keys | Principals allowed by key policy and IAM | Only **HSM users** you created |
| AWS service integration | Native | Only through a **KMS custom key store** |
| APIs | KMS API | **PKCS#11, JCE, CNG/KSP** |
| High availability | Built in | You add HSMs in several AZs |
| Effort | Low | High |

**On the exam**, "FIPS 140-2 Level 3" is a strong hint for CloudHSM, because older material describes KMS as validated at a lower level. **As of 2026**, the KMS documentation says KMS keys are protected by **FIPS 140-3 Security Level 3** validated HSMs. So the durable reasons to choose CloudHSM are **single tenancy**, **exclusive customer control of keys and users**, and **standard crypto APIs**, not the FIPS level alone.

## When to use it and when not

Use CloudHSM for:
- **TLS offload**: web servers hand their private-key operations to the HSM. See [[aws-064-ssl-offload-stickiness|SSL offload]] for the load-balancer side.
- **Oracle TDE**: store the database's master key in the HSM.
- **Private certificate authority** signing keys, and document signing.
- **Migrating on-premises HSM applications** that already use PKCS#11, JCE or CNG.

Don't use it when you simply need encryption for AWS services. KMS gives that with no clusters, users or HA design to run.

## Worked scenario: a bank's signing service

A bank moves a Java signing service that uses JCE against an on-premises HSM. Policy requires dedicated hardware and no provider access to keys.

```bash
aws cloudhsmv2 create-cluster --hsm-type hsm2m.medium \
    --backup-retention-policy Type=DAYS,Value=90 \
    --subnet-ids subnet-0a1 subnet-0b2 \
    --mode FIPS

aws cloudhsmv2 create-hsm --cluster-id cluster-abc123 --availability-zone eu-west-1a
aws cloudhsmv2 create-hsm --cluster-id cluster-abc123 --availability-zone eu-west-1b
# Illustrative output: each HSM returns an EniIp such as 10.0.1.12 in your subnet
```

The team initialises the cluster and creates crypto users with CloudHSM CLI, keeping the credentials under the bank's own custody. They install the client and JCE provider on the app servers, with security groups allowing them to reach the HSM ENIs. Two HSMs in two AZs remove the single point of failure. Later, when the bank wants S3 objects encrypted under keys in the same hardware, it adds a CloudHSM key store in KMS rather than changing S3.

## Exam tips & traps

- **Stem keywords**: "dedicated", "single-tenant HSM", "customer has exclusive control", "PKCS#11 / JCE / CNG", "FIPS 140-2 Level 3", "SSL offload", "Oracle TDE" point to **CloudHSM**.
- **Classic wrong answer**: "S3 SSE with CloudHSM directly". AWS services reach CloudHSM only through a **KMS custom key store**.
- **Trap**: IAM policies don't control who can use keys inside the HSM. **HSM users** do.
- **Trap**: AWS cannot recover lost HSM credentials or keys.
- **HA**: one HSM is not highly available. Use **≥ 2 HSMs in different AZs**, which is also required for a KMS custom key store.
- **Numbers**: backups **at least every 24 hours**. Up to **28 HSMs per cluster**.
