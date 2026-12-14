---
id: aws-055-rds-security-custom
domain: aws
title: "RDS Data Security & RDS Custom"
order: 55
section: "Relational Database Service (RDS)"
sources:
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Overview.Encryption.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/UsingWithRDS.SSL.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/UsingWithRDS.IAMDBAuth.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/UsingWithRDS.IAMDBAuth.DBAccounts.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/PostgreSQL.Concepts.General.SSL.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/rds-secrets-manager.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/rds-custom.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/custom-concept.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/custom-sqlserver-multiaz.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/custom-rr.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/APIReference/API_ModifyDBInstance.html
preQuestions:
  - "A production RDS for MySQL instance was created without encryption at rest. An auditor now requires it. Can you tick \"enable encryption\" on the running instance? If not, what do you end up with?"
  - "An app on EC2 connects to RDS for PostgreSQL with an IAM authentication token. The token expires 15 minutes after it was generated. What happens to a session that has been open for an hour?"
---
# RDS Data Security & RDS Custom

## The problem: four different doors into your data

A managed database can leak in four separate ways, and each needs its own control:

1. **Network reach.** Who can open a TCP connection at all? That is the VPC, private subnets and security groups, covered in [[aws-051-rds-architecture|RDS architecture]].
2. **Data on the wire.** Can someone between the app and the database read the traffic? That is **encryption in transit** (TLS).
3. **Data on disk.** If someone got hold of the storage, the backups or a snapshot, could they read it? That is **encryption at rest** (KMS).
4. **Identity.** Who is allowed to log in? That is database passwords, passwords managed by **Secrets Manager**, or **IAM database authentication**.

Then there is a fifth, different question: what if the problem is that RDS locks *you* out, because your app needs root on the database host? That is **RDS Custom**.

## Encryption at rest: decided at birth

When you create an instance with encryption turned on, RDS encrypts the data on the host with **AES-256** using a **KMS key**. That key is either the AWS managed key `aws/rds` (one per account per Region) or a **customer managed key** you control. Everything derived from the instance inherits the protection: the underlying storage, its **logs, automated backups, read replicas and snapshots**. Applications don't change, because the decryption is transparent, and the performance impact is minimal. Encryption is available for all engines and storage types, except on a few very old instance classes.

The rules that matter all come from one fact: **the key is bound to the storage when the instance is created.**

- **You can only encrypt an instance when you create it.** There is no "modify → encrypt".
- **You can't turn encryption off**, and you **can't change the KMS key** of an encrypted instance.
- You **can't create an encrypted snapshot of an unencrypted instance** directly, and you can't restore an unencrypted snapshot to an encrypted instance.
- Read replicas match the source: no encrypted replica of an unencrypted source, and no unencrypted replica of an encrypted one. See [[aws-054-rds-read-replicas|read replicas]].
- **KMS keys are Regional.** A cross-Region replica or snapshot copy must name a key in the destination Region.

So how do you fix an unencrypted production database? You go around the "only at creation" rule by **copying**:

```mermaid
flowchart LR
  A["Unencrypted instance"] -->|"1 snapshot"| B["Unencrypted snapshot"]
  B -->|"2 copy, encryption on, choose key"| C["Encrypted snapshot"]
  C -->|"3 restore"| D["NEW encrypted instance, new endpoint"]
```

The same copy step changes the key of an already-encrypted database. The result is a **new instance with a new endpoint**, so you need a cut-over: stop writes, take the final snapshot, and repoint the app. AWS also lists **blue/green deployments** as a way to create a green environment with encryption, or with a different key, and then switch over. Snapshot mechanics are in [[aws-053-rds-backups-restore|backups and snapshots]].

**What if someone disables the KMS key?** RDS loses access to the data:

- **Instances that can stop**, with backups on, move to `inaccessible-encryption-credentials-recoverable` about **2 hours** after detection. They stay stopped in that state for **7 days**. Re-enable the key and start the instance to recover.
- **After 7 days**, or straight away for instances that can't stop (read replicas, or instances that have replicas), the state becomes the terminal `inaccessible-encryption-credentials`. RDS tries to take a final snapshot, and you can only restore from a snapshot or backup.

**TDE** (Transparent Data Encryption) is a separate, engine-level feature of **Oracle and SQL Server**. It can run on top of RDS encryption, but it uses separate keys and costs a little performance.

## Encryption in transit: TLS with an RDS certificate

Every engine supports TLS. RDS installs a **server certificate** signed by an RDS certificate authority. The default CA is `rds-ca-rsa2048-g1`, and RDS **rotates the server certificate automatically** before it expires. To verify the server's identity, clients trust the RDS **root CA** from the Regional or global certificate bundle. Each engine has its own switch to *require* TLS, such as `rds.force_ssl` on PostgreSQL. Replication traffic between a source and its read replicas is encrypted even for unencrypted instances, including across Regions.

## Identity: three ways to log in

| Method | How it works | Key facts |
|---|---|---|
| **Native DB users** | `CREATE USER ... PASSWORD` inside the engine | You store, distribute and rotate the passwords |
| **Master password managed in Secrets Manager** | RDS **generates** the master password and stores it as a secret | **Rotated every 7 days by default**. Not supported with RDS Custom or Blue/Green Deployments |
| **IAM database authentication** | The client signs a token with its IAM credentials and sends it as the password | **MySQL, MariaDB and PostgreSQL** only. The token lives for **15 minutes** |

The IAM flow, step by step:

1. The app, for example on EC2 with an instance role, calls `generate-db-auth-token` locally. The SDK signs a string with **SigV4**. No network call is needed.
2. The app connects over **TLS** to the **RDS endpoint** (not a custom Route 53 name), as a database user created for IAM, using the token as the password.
3. RDS validates the signature and checks that the role's policy allows `rds-db:connect` for that DB user.

The **15 minutes** applies **only to logging in**. Once the session exists, the token is irrelevant, so the hour-old session in the pre-question keeps working. Only *new* connections need a fresh token.

Two consequences worth knowing:

- IAM **authenticates only**. What the user may do inside the database is still decided by `GRANT`s.
- It costs the instance **300–1,000 MiB of extra memory**, and CloudTrail does **not** log the token generation. That is why it suits moderate connection rates. For connection storms from Lambda, put [[aws-058-rds-proxy|RDS Proxy]] in front.

## RDS Custom: managed, but with the keys to the host

Standard RDS never gives you the operating system. Some packaged and legacy applications need exactly that: custom OS packages and patches, third-party agents, database settings RDS blocks, or file systems shared with the app. Before RDS Custom, the only answer was self-managing the database on EC2 and losing all the automation.

**RDS Custom** supports **only Oracle and Microsoft SQL Server**. You get **privileged access to the database and the OS**, and RDS still does:

- **automated backups and point-in-time recovery**;
- monitoring and lifecycle management;
- host recovery, by rebooting or replacing the EC2 host. The only visible change is a new IP address.

![RDS Custom instance in a customer VPC, showing the OS, EBS volume and file system](https://docs.aws.amazon.com/images/AmazonRDS/latest/UserGuide/images/RDS_Custom_gen_architecture.png)
*Figure: RDS Custom architecture: the instance runs in your VPC and you can reach the OS. Source: [Amazon RDS User Guide: RDS Custom architecture](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/custom-concept.html)*

The price is **shared responsibility**:

- **Oracle:** you bring your own media and licenses (a **custom engine version**, CEV), and you decide which patches to apply and when.
- **SQL Server:** choose **License Included** or **Bring Your Own Media**.
- **Support perimeter:** an automation layer outside the instance watches your changes. If you break the supported configuration, the instance shows **`unsupported-configuration`** until you fix it.
- **Pausing automation:** before invasive work, set `AutomationMode` to `all-paused`. `ResumeFullAutomationModeMinutes` defaults to **60** and can be **60–1,440**. Full automation resumes on its own afterwards.

| | RDS | RDS Custom | Database on EC2 |
|---|---|---|---|
| OS access | No | **Yes** | Yes |
| Engines | All RDS engines | **Oracle, SQL Server** | Anything |
| Backups and PITR | AWS | AWS (automated backups, PITR); no snapshots while `unsupported-configuration` | You |
| High availability | AWS (Multi-AZ) | SQL Server: Multi-AZ after prerequisites. Oracle: replicas you promote, no automatic failover | You |

**As of 2026**, AWS has announced end of support for RDS Custom for Oracle on 31 March 2027.

## Worked scenario: removing passwords from an EC2 fleet

A team runs an API on EC2 against RDS for PostgreSQL, with a password in a config file. The goal is no stored database password.

1. Turn on IAM authentication on the instance (`--enable-iam-database-authentication`).
2. In the database: `CREATE USER api_user; GRANT rds_iam TO api_user;` plus the usual table `GRANT`s.
3. Attach a policy to the instance role:

```json
{
  "Effect": "Allow",
  "Action": "rds-db:connect",
  "Resource": "arn:aws:rds-db:eu-west-1:111122223333:dbuser:db-ABCDEFGHIJKL/api_user"
}
```

4. In the app, generate a token per new connection and connect with `sslmode=verify-full`:

```bash
TOKEN=$(aws rds generate-db-auth-token --hostname mydb.abc123.eu-west-1.rds.amazonaws.com \
  --port 5432 --username api_user --region eu-west-1)
psql "host=mydb.abc123.eu-west-1.rds.amazonaws.com user=api_user sslmode=verify-full password=$TOKEN"
```

The output is illustrative. On PostgreSQL, once `rds_iam` is granted to a user, that user **must** log in with IAM. Its password stops working.

## Exam tips & traps

- **"Encrypt an existing unencrypted RDS database"** → snapshot → **copy with encryption** → restore to a new instance, or a blue/green deployment. "Modify the instance to enable encryption" is the classic wrong answer.
- **"Connect without storing a database password"** on MySQL, MariaDB or PostgreSQL → **IAM database authentication** with an IAM role. If the stem says Oracle or SQL Server, IAM auth is out.
- **"Rotate the master password automatically, little effort"** → **Secrets Manager**-managed master password, rotated every **7 days** by default.
- **"Control the key policy, or share snapshots with another account"** → a **customer managed key**. Snapshots encrypted with `aws/rds` can't be shared.
- **"Oracle or SQL Server app needs OS access or custom patches, but keep managed backups"** → **RDS Custom**. If it needs OS access on **MySQL or PostgreSQL**, the answer is **EC2**.
- Numbers: token **15 min**; IAM auth needs **300–1,000 MiB** extra memory; automation pause **60–1,440 min**; disabled key gives a **7-day** recoverable window.
- IAM DB auth is not authorization. Table permissions still come from `GRANT`.
