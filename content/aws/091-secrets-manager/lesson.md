---
id: aws-091-secrets-manager
domain: aws
title: "AWS Secrets Manager"
order: 91
section: "Security, Deployment & Operations"
sources:
  - https://docs.aws.amazon.com/secretsmanager/latest/userguide/intro.html
  - https://docs.aws.amazon.com/secretsmanager/latest/userguide/reference_limits.html
  - https://docs.aws.amazon.com/secretsmanager/latest/userguide/rotate-secrets_schedule.html
  - https://docs.aws.amazon.com/secretsmanager/latest/userguide/rotate-secrets_managed.html
  - https://docs.aws.amazon.com/secretsmanager/latest/userguide/rotate-secrets_lambda.html
  - https://docs.aws.amazon.com/secretsmanager/latest/userguide/rotate-secrets_lambda-functions.html
  - https://docs.aws.amazon.com/secretsmanager/latest/userguide/rotation-strategy.html
  - https://docs.aws.amazon.com/secretsmanager/latest/userguide/troubleshoot_rotation.html
  - https://docs.aws.amazon.com/secretsmanager/latest/userguide/vpc-endpoint-overview.html
  - https://docs.aws.amazon.com/secretsmanager/latest/userguide/replicate-secrets.html
  - https://docs.aws.amazon.com/secretsmanager/latest/userguide/auth-and-access_examples_cross.html
  - https://docs.aws.amazon.com/secretsmanager/latest/userguide/auth-and-access_iam-policies.html
  - https://docs.aws.amazon.com/secretsmanager/latest/userguide/security-encryption.html
  - https://docs.aws.amazon.com/secretsmanager/latest/userguide/manage_delete-secret.html
  - https://docs.aws.amazon.com/secretsmanager/latest/apireference/API_DeleteSecret.html
  - https://aws.amazon.com/secrets-manager/pricing/
preQuestions:
  - "A Lambda rotation function runs in a private subnet with no NAT gateway. Its security group lets it reach the database. Will rotation succeed?"
  - "An application fetches a database password from Secrets Manager halfway through a rotation. Can it get a password that the database no longer accepts?"
---
# AWS Secrets Manager

## The problem: passwords that never change

A database password written into code, an AMI or a config file gets copied everywhere. Changing it means editing the database and every application at the same moment, so in practice nobody changes it. A leaked password then stays valid for years.

**AWS Secrets Manager** fixes both halves of the problem:

1. **Store.** It keeps the secret encrypted with an AWS KMS key. Applications fetch it at runtime with an API call that IAM authorises, so nothing is written into code.
2. **Rotate.** On a schedule, it changes **both** the stored value **and** the credential in the target system, such as the database user's password.

Earlier lessons covered the cheaper store without rotation ([[aws-039-ssm-parameter-store|Parameter Store]]) and RDS-managed master passwords ([[aws-055-rds-security-custom|RDS security]]). This lesson is about how rotation actually works.

## Vocabulary: secrets, versions and staging labels

- A **secret** is a named value, usually a JSON document such as `{"username": "app", "password": "...", "host": "..."}`. The encrypted value can be up to **65,536 bytes**.
- Each time the value changes, a new **version** is created. A secret can hold up to **100 versions**.
- A **staging label** is a movable pointer to a version. Three labels drive rotation:
  - **`AWSCURRENT`**: the value applications receive by default from `GetSecretValue`.
  - **`AWSPENDING`**: the new value while a rotation is in progress.
  - **`AWSPREVIOUS`**: the last known good value, kept after a rotation.

An application normally asks only for the secret's name or ARN, so it always gets whatever `AWSCURRENT` points at. Rotation works by building a new version and then moving that label.

**Reading a secret needs two permissions when you bring your own key.** The caller needs `secretsmanager:GetSecretValue` on the secret and, if the secret is encrypted with a **customer managed KMS key**, also `kms:Decrypt` on that key, granted in the IAM policy or the key policy. Secrets Manager uses envelope encryption, so it asks KMS to decrypt the secret's data key on the caller's behalf. With the default AWS managed key `aws/secretsmanager`, the key's own policy already lets users in the account use it through Secrets Manager, so no extra KMS statement is needed. A same-account `AccessDeniedException` on a secret that uses a customer managed key is therefore usually a missing `kms:Decrypt`.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": "secretsmanager:GetSecretValue",
      "Resource": "arn:aws:secretsmanager:us-east-1:111122223333:secret:prod/app/db-AbCdEf" },
    { "Effect": "Allow", "Action": "kms:Decrypt",
      "Resource": "arn:aws:kms:us-east-1:111122223333:key/1234abcd-12ab-34cd-56ef-1234567890ab" }
  ]
}
```

## The mechanism: rotation

### Two ways to rotate

- **Managed rotation.** The owning service rotates the secret, with no Lambda function for you to run. It covers RDS, Aurora and DocumentDB master user credentials, and Redshift admin passwords. Managed rotation typically completes within one minute.
- **Rotation by Lambda function.** For everything else, such as non-master database users or a third-party API key, Secrets Manager invokes a Lambda function that you supply. AWS provides templates for common databases.

**On the exam**, managed rotation means the database services above. **As of 2026**, the managed-rotation page also lists Amazon Cognito app client secrets, TLS certificates for ECS Service Connect, and secrets held by Secrets Manager partners ("managed external secrets").

### The four Lambda steps

Secrets Manager calls the same function four times, each time with a different `Step` parameter:

```mermaid
sequenceDiagram
  participant SM as Secrets Manager
  participant FN as Rotation Lambda
  participant DB as Database
  SM->>FN: Step create_secret
  FN->>SM: store new value labelled AWSPENDING
  SM->>FN: Step set_secret
  FN->>DB: change the password to the AWSPENDING value
  SM->>FN: Step test_secret
  FN->>DB: log in with the AWSPENDING value
  SM->>FN: Step finish_secret
  FN->>SM: move AWSCURRENT to the new version
  Note over SM: old version now carries AWSPREVIOUS
```

1. **create_secret** generates a new password and stores it as a new version labelled `AWSPENDING`.
2. **set_secret** changes the credential in the database to match `AWSPENDING`.
3. **test_secret** logs in with the pending value to prove it works.
4. **finish_secret** moves `AWSCURRENT` to the new version. Secrets Manager adds `AWSPREVIOUS` to the old one.

If any step fails, Secrets Manager retries the whole rotation several times while the rotation window is open.

**The network path matters.** The function must reach **two** things: the database, and the Secrets Manager API endpoint. A function in a VPC with no internet access cannot reach the public endpoint. It needs an **interface VPC endpoint** for Secrets Manager (see [[aws-082-vpc-endpoints|VPC endpoints]]), or a NAT gateway. That answers the first pre-question: **no**. With no endpoint and no NAT, the function typically hangs trying to reach the Secrets Manager endpoint until Lambda times it out.

### Schedules

You set the schedule with a `rate()` or `cron()` expression, in UTC. A secret can rotate **as often as every four hours** and **at most every 999 days**. Rotation happens at some point inside a **rotation window**. The window always starts on the hour and lasts at least one hour. If you update the value by hand, Secrets Manager counts that as a rotation when it works out the next date.

## Rotation strategies: single user vs alternating users

These are the two strategies for Lambda rotation of database credentials.

- **Single user.** The function changes the password of one database user in place. It is the simplest strategy and AWS recommends it for most cases. Open connections are not dropped. There is a short gap between "password changed in the database" (step 2) and "`AWSCURRENT` moved" (step 4). During that gap, a client that reads the secret still gets the old password, which the database now rejects. Use retries with backoff.
- **Alternating users.** The secret alternates between two users, `user` and `user_clone`. Each rotation changes the password of the user that is *not* current. Whatever `AWSCURRENT` returns during the rotation keeps working, so the risk of a denied login is near zero and it suits applications that need high availability. Because most users cannot create a clone of themselves, the function needs a **superuser's credentials in a separate secret**.

![Alternating users after one rotation: MyUser_clone with passwordB is AWSCURRENT, MyUser with passwordA is AWSPREVIOUS](https://docs.aws.amazon.com/images/secretsmanager/latest/userguide/images/AlternatingUsers2.png)
*Figure: the secret's two versions after the first rotation. Source: [Secrets Manager guide: Rotation strategies](https://docs.aws.amazon.com/secretsmanager/latest/userguide/rotation-strategy.html)*

That answers the second pre-question: **yes, with single-user rotation**, for a brief moment. **No** with alternating users.

## Replication, sharing and deletion

- **Multi-Region replicas.** Secrets Manager copies the encrypted value and metadata to the Regions you choose. A replica's ARN is the same as the primary's except for the Region. Rotation runs in the **primary** and the new value propagates to every replica. In a regional outage you can **promote** a replica to a standalone secret.
- **Cross-account access.** Attach a **resource-based policy** to the secret. Also encrypt the secret with a **customer managed KMS key** whose key policy lets the other account decrypt. The AWS managed key `aws/secretsmanager` **cannot be used for cross-account access**.
- **Deletion.** `DeleteSecret` makes the secret inaccessible straight away but schedules the real deletion after a **recovery window of 7 to 30 days (default 30)**. You can restore it until then. `ForceDeleteWithoutRecovery` skips the window, and the secret cannot be recovered. Secrets marked for deletion are not charged.

## When to use it and when not

Use Secrets Manager when a credential must **rotate automatically**, be **replicated to another Region**, or be **shared with another account**. For plain configuration values, or secrets that never rotate, Parameter Store's standard tier is cheaper. Secrets Manager charges per secret per month plus per API call. Illustratively, AWS's pricing examples use **$0.40 per secret per month** and **$0.05 per 10,000 API calls**. Prices vary, so check the pricing page. `GetSecretValue` allows up to **10,000 requests per second** per Region, but caching the value in the application still saves money.

## Worked scenario: rotating a reporting user

A reporting service connects to Aurora PostgreSQL as `report_ro`, a non-master user, so managed rotation does not apply. The team:

1. Creates the secret and attaches AWS's PostgreSQL rotation template. It uses the **alternating users** strategy because dashboards run around the clock, and stores the superuser in a separate secret.
2. Puts the function in the database's private subnets, with an **interface endpoint** for Secrets Manager.
3. Sets the schedule:

```bash
aws secretsmanager rotate-secret \
    --secret-id prod/reporting/db \
    --rotation-rules \
        "{\"ScheduleExpression\": \"cron(0 16 1,15 * ? *)\", \"Duration\": \"2h\"}"
```

This rotates between 16:00 and 18:00 UTC on the 1st and 15th of each month.

4. Later, the reporting service is retired:

```bash
aws secretsmanager delete-secret \
    --secret-id prod/reporting/db \
    --recovery-window-in-days 7
# Illustrative: the response includes a DeletionDate 7 days from now
```

Any forgotten consumer that calls the secret in the next week fails, and the secret can still be restored.

## Exam tips & traps

- **Stem keywords**: "rotate automatically", "every 30 days", "remove hard-coded credentials", "third-party API key rotation" point to **Secrets Manager**. "RDS master password, least overhead" points to **managed rotation**.
- **Classic wrong answer**: a rotation Lambda in private subnets "just works". It needs a Secrets Manager **interface endpoint** or a NAT gateway.
- **Trap**: "AccessDenied" reading a secret in the same account when its policy already allows `GetSecretValue`. Check `kms:Decrypt` on the **customer managed key**.
- **Trap**: sharing a secret encrypted with `aws/secretsmanager` with another account. You must switch to a **customer managed key**.
- **Trap**: "every application must always get a working credential during rotation". That is **alternating users**, not single user.
- **DR**: credentials needed in a second Region means **replicate the secret**. Rotation propagates from the primary.
- **Numbers**: rotation every **4 hours** at most often, **999 days** at most rarely. Recovery window **7–30 days**, default **30**. **65,536 bytes** per secret value, **100 versions**.
