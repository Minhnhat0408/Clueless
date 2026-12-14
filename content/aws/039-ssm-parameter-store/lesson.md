---
id: aws-039-ssm-parameter-store
domain: aws
title: "SSM Parameter Store"
order: 39
section: "Elastic Compute Cloud (EC2)"
sources:
  - https://docs.aws.amazon.com/systems-manager/latest/userguide/systems-manager-parameter-store.html
  - https://docs.aws.amazon.com/systems-manager/latest/userguide/parameter-store-advanced-parameters.html
  - https://docs.aws.amazon.com/systems-manager/latest/userguide/parameter-store-throughput.html
  - https://docs.aws.amazon.com/systems-manager/latest/userguide/secure-string-parameter-kms-encryption.html
  - https://docs.aws.amazon.com/systems-manager/latest/userguide/sysman-paramstore-hierarchies.html
  - https://docs.aws.amazon.com/systems-manager/latest/userguide/sysman-paramstore-versions.html
  - https://docs.aws.amazon.com/systems-manager/latest/userguide/parameter-store-policies.html
  - https://docs.aws.amazon.com/systems-manager/latest/userguide/parameter-store-public-parameters-ami.html
  - https://docs.aws.amazon.com/systems-manager/latest/userguide/integration-ps-secretsmanager.html
  - https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/dynamic-references-ssm.html
  - https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/dynamic-references-ssm-secure-strings.html
  - https://docs.aws.amazon.com/AmazonECS/latest/developerguide/secrets-envvar-ssm-paramstore.html
  - https://aws.amazon.com/systems-manager/pricing/
preQuestions:
  - "An EC2 instance role allows `ssm:GetParameter` on `/app/prod/*`. The app reads the SecureString `/app/prod/db-password` with decryption, and the parameter uses a customer managed KMS key. Does the call succeed?"
  - "Your company must rotate a database password automatically every 30 days. Can Parameter Store do that on its own?"
---
# SSM Parameter Store

## The problem: configuration scattered everywhere

Every application needs values that change between environments: a database endpoint, a feature switch, an AMI ID, an API key. Without a central store they end up in source code, baked into AMIs, pasted into user data or copied into `.env` files. This causes three problems:

- **Changing a value means redeploying** or rebuilding an image.
- **Secrets leak.** User data is readable by anything on the instance through instance metadata, and it is not encrypted.
- **Copies drift.** Dev, staging and prod each keep their own copy, and they slowly stop matching.

**AWS Systems Manager Parameter Store** is a managed, **regional** key-value store for configuration data and secrets. Code fetches values at runtime, access is controlled with IAM, and the standard tier costs nothing extra.

## The mechanism

### Parameters, types and names

A **parameter** is one named value. It has one of three main types:

- **`String`**: plain text, for example `https://db.internal:5432`.
- **`StringList`**: comma-separated plain text, for example `subnet-1a,subnet-1b`.
- **`SecureString`**: a plaintext *name* with an **encrypted value**, encrypted with a **symmetric AWS KMS key**.

Names can form a **hierarchy** with `/`, up to **15 levels**: `/payments/prod/db/endpoint`. Hierarchies matter for two reasons:

1. **IAM by path.** A policy on `arn:aws:ssm:eu-west-1:111122223333:parameter/payments/prod/*` grants prod only, without listing every name.
2. **Bulk reads.** `GetParametersByPath --path /payments/prod --recursive` loads a whole application config in a few paginated calls: each call returns at most **10** parameters (the CLI follows the `NextToken` pages for you, which hides this).

### How a SecureString is read

```mermaid
sequenceDiagram
    participant App as App on EC2
    participant PS as Parameter Store
    participant KMS as AWS KMS
    App->>PS: GetParameter with WithDecryption true
    Note over PS: IAM check, ssm GetParameter on the parameter ARN
    PS->>KMS: Decrypt the stored ciphertext
    Note over KMS: Check that the caller may use the key, via IAM and the key policy
    KMS-->>PS: Plaintext value
    PS-->>App: Decrypted value
```

![Advanced SecureString encryption: a data key from KMS encrypts the parameter value, and the encrypted data key is stored with it](https://docs.aws.amazon.com/images/systems-manager/latest/userguide/images/service-pstore-advanced.png)
*Figure: Envelope encryption of an advanced SecureString. Source: [Systems Manager User Guide: How AWS KMS is used in Parameter Store](https://docs.aws.amazon.com/systems-manager/latest/userguide/secure-string-parameter-kms-encryption.html)*

Parameter Store does no cryptography itself. When you create a standard SecureString, it calls KMS `Encrypt` on the value, which can be at most 4,096 bytes. Advanced SecureStrings use envelope encryption with a data key from KMS. When you read with `WithDecryption`, Parameter Store calls KMS `Decrypt` **on your behalf, as you**. So reading a SecureString needs **two permissions**:

- `ssm:GetParameter` on the parameter, and
- **`kms:Decrypt`** on the key. For a customer managed key, the key policy must also allow it.

That answers the first pre-question: **no**. With only `ssm:GetParameter`, the call fails on the KMS decrypt. Without `WithDecryption`, you get the ciphertext back.

**Which key?** By default Parameter Store uses the AWS managed key **`aws/ssm`**. AWS states that you **cannot set access-control policies** on that key. If you need to control who can decrypt, for example to separate teams or allow another account, use a **customer managed key**. Asymmetric keys are not supported.

### Versions and labels

Every change creates a new **version** (1, 2, 3, ...). Parameter Store keeps the **last 100**. You can read a specific one with `name:3`, or attach a **label** such as `golden` and read `name:golden`. One safety rule: if the oldest of 100 versions carries a label, creating version 101 **fails** instead of deleting it.

### Tiers

| | **Standard** (default) | **Advanced** |
|---|---|---|
| Parameters per account and Region | 10,000 | 100,000 |
| Maximum value size | 4 KB | 8 KB |
| Parameter policies | No | Yes, up to 10 per parameter |
| Share with other accounts | No | Yes |
| Storage price (illustrative) | No additional charge | $0.05 per parameter per month |

You can upgrade a standard parameter to advanced, but **never downgrade**. You would have to delete it and recreate it.

**Parameter policies** (advanced only):

- `Expiration` **deletes** the parameter at a set time.
- `ExpirationNotification` sends an **EventBridge** event before that time.
- `NoChangeNotification` sends an event if the value has **not** changed for a given period, a reminder to rotate.

None of them changes the value. **Parameter Store has no rotation.** That answers the second pre-question: no. Automatic rotation is the core feature of [[aws-091-secrets-manager|Secrets Manager]], which AWS itself recommends for database credentials, API keys and tokens.

### Throughput

Throughput is separate from tier. By default, `GetParameter`, `GetParameters` and `GetParametersByPath` **share 40 transactions per second**. With **higher throughput** enabled, the limits rise to 10,000 TPS for `GetParameter`, 1,000 for `GetParameters` and 500 for `GetParametersByPath`. You then pay per API interaction (illustratively $0.05 per 10,000), and a call that returns 10 parameters counts as 10 interactions.

## Integrations you will meet

- **EC2**: the app or user data calls `get-parameter` with the **instance role** (see [[aws-006-iam-roles-deep-dive|IAM Roles]]). The CloudWatch agent reads its config this way (see [[aws-038-cloudwatch-agent|CloudWatch Agent]]).
- **Latest AMI**: AWS publishes **public parameters** such as `/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64`. Launch with `--image-id resolve:ssm:<that name>` and you always get the current Amazon Linux AMI.
- **CloudFormation**: dynamic references `{{resolve:ssm:name}}` for plain values, and `{{resolve:ssm-secure:name}}` for SecureStrings. `ssm-secure` works only on properties that support it, and CloudFormation never stores the decrypted value.
- **ECS and Fargate**: a task definition's `secrets` entry with `valueFrom` set to the parameter ARN. The **task execution role** fetches it, and the value is injected **when the container starts**. A changed value needs a new task or a forced deployment.
- **Lambda**: the SDK, or the Parameters and Secrets Lambda Extension, which caches values.
- **Secrets Manager**: `/aws/reference/secretsmanager/<secret-name>` reads a secret *through* Parameter Store.

## When to use it, and when not

| Need | Choose |
|---|---|
| Config values, AMI IDs, endpoints, feature switches, cheaply | Parameter Store, standard |
| An encrypted secret with **no rotation** requirement, lowest cost | Parameter Store SecureString |
| **Automatic rotation**, cross-Region replication of secrets | Secrets Manager |
| Values over 4 KB, more than 10,000 parameters, expiry or "not changed" alerts | Parameter Store, advanced |

## Worked scenario: one app, three environments

An application team stores its prod settings:

```bash
aws ssm put-parameter --name /shop/prod/db/endpoint \
  --type String --value shop-prod.cluster-abc.eu-west-1.rds.amazonaws.com
aws ssm put-parameter --name /shop/prod/db/password \
  --type SecureString --key-id alias/shop-prod --value 'S3cr3t!'
aws ssm get-parameters-by-path --path /shop/prod --recursive --with-decryption
# Output (illustrative): two parameters, the password returned in plaintext
```

The prod instance role allows `ssm:GetParameter*` on `parameter/shop/prod/*` and `kms:Decrypt` on the `shop-prod` key. The key policy lets only that role decrypt. A dev instance with `/shop/dev/*` access cannot read prod values, and could not decrypt them even if someone widened its SSM permissions.

At scale-out, 200 instances read at boot. The team caches the values in the app and uses a single `GetParametersByPath` call per instance (its few parameters fit in one page of up to 10), so they stay below 40 TPS without paying for higher throughput.

## Exam tips & traps

- **Stem keywords**: "store configuration centrally", "per environment", "lowest cost", "AMI ID", "no rotation needed" point to **Parameter Store**. "Rotate automatically", "RDS credentials rotation" point to **Secrets Manager**.
- **Classic wrong answer**: "use Parameter Store parameter policies to rotate the password". Policies only delete or notify. There is no rotation.
- **Reading a SecureString needs `kms:Decrypt` too.** For per-team decrypt control, use a customer managed key, because `aws/ssm` cannot have access policies.
- **Numbers**: standard is 10,000 parameters and 4 KB; advanced is 100,000 parameters and 8 KB. 100 versions are kept. Hierarchies go up to 15 levels. The default throughput is 40 TPS shared.
- **Advanced only**: parameter policies, cross-account sharing, 8 KB values. Advanced **cannot be downgraded**.
- **`ThrottlingException` at scale-out**: cache, batch with `GetParameters` or `GetParametersByPath`, or enable higher throughput.
- **ECS env vars are set at task start.** Updating the parameter does not change running tasks.
