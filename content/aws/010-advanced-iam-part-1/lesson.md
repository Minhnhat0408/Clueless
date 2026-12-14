---
id: aws-010-advanced-iam-part-1
domain: aws
title: "Advanced IAM — Part 1: Directory Service, Cross-Account Access & MFA"
order: 10
section: "IAM, Accounts & Organizations"
sources:
  - https://docs.aws.amazon.com/directoryservice/latest/admin-guide/what_is.html
  - https://docs.aws.amazon.com/directoryservice/latest/admin-guide/directory_simple_ad.html
  - https://docs.aws.amazon.com/directoryservice/latest/admin-guide/directory_ad_connector.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_SQLServerWinAuth.html
  - https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_SQLServer_SelfManagedActiveDirectory.html
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/access_policies-cross-account-resource-access.html
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/confused-deputy.html
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_condition-keys.html
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/id_credentials_mfa.html
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/id_credentials_mfa_configure-api-require.html
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/id_root-user.html
preQuestions:
  - "A script in account B must copy objects from a bucket in account A into a bucket in account B. If the script assumes a role in account A, can it write to its own bucket in B in the same session?"
  - "An IAM user has an MFA device and the CLI uses their access key. Does a policy condition `aws:MultiFactorAuthPresent: true` let their CLI calls through?"
---
# Advanced IAM — Part 1: Directory Service, Cross-Account Access & MFA

This is Part 1 of two. [[aws-011-advanced-iam-part-2|Part 2]] covers the password policy, ABAC, Access Analyzer, RAM and the other Organizations policy types. Role mechanics are in [[aws-006-iam-roles-deep-dive|IAM Roles Deep Dive]].

## 1. AWS Directory Service: which directory, when

A **directory** stores users, groups and computers and authenticates them. In companies this usually means **Microsoft Active Directory (AD)**, run by **domain controllers**. AWS Directory Service offers three shapes:

| | **AWS Managed Microsoft AD** | **AD Connector** | **Simple AD** |
|---|---|---|---|
| What it is | Real Windows Server AD, run by AWS | A **proxy** to your on-prem domain controllers | A Samba 4, AD-*compatible* directory |
| Where identities live | In AWS (can **trust** on-prem AD) | **On-prem only**, nothing cached in AWS | In AWS |
| MFA | Yes | Yes, via your existing **RADIUS** server | No |
| Trusts, schema extensions, LDAPS | Yes | n/a | No |
| RDS for SQL Server Windows Auth | **Yes**, the only Directory Service option RDS supports | No | No |
| Size | Standard: up to 5,000 employees (~30,000 objects). Enterprise: up to 500,000 objects | Small or large | Small: 500 users. Large: 5,000 users |

```mermaid
flowchart TD
    Q{"What do you need?"} -->|"On-prem users sign in to AWS apps, no directory data in AWS"| ADC["AD Connector"]
    Q -->|"Real AD in AWS, trusts, RDS SQL Server"| MAD["AWS Managed Microsoft AD"]
    Q -->|"Small, cheap, basic AD or LDAP"| SAD["Simple AD"]
    Q -->|"Millions of app customers, social login"| COG["Amazon Cognito"]
```

The rule: **AD Connector** when users stay on-prem and only need to reach AWS apps such as WorkSpaces or the console. It is a proxy, so if the on-prem domain controllers are unreachable, sign-in fails. **Managed Microsoft AD** when AWS workloads need real AD features. **Simple AD** for low cost and low scale. **Cognito** for your app's customers. **On the exam**, "RDS for SQL Server with Windows Authentication" means Managed Microsoft AD. **As of 2026**, RDS for SQL Server can also join a **self-managed AD** domain directly (on-premises, on EC2 or in another cloud), with no Managed AD and no trust. As of 2026 there is also a *Hybrid Edition* of Managed Microsoft AD that extends a self-managed AD into AWS. It is too new for exam questions.

## 2. Cross-account: assume a role, or a resource policy?

Account B needs something in account A. There are two designs, and they differ in what happens to the caller's permissions.

- **Assume a role in A.** In AWS's words, the principal gives up its original permissions and takes on the permissions of the role. While using the session, it **cannot touch its own resources in B**. This works for any service.
- **Resource-based policy on A's resource** (bucket policy, queue policy, key policy, Lambda function policy). The principal "still works in the trusted account" and **keeps its own permissions**. It can read from A and write to B with one set of credentials. It works only for services that support resource policies.

This answers the first pre-question. With the assumed role, the script can read A's bucket but cannot write to B's bucket, unless B's bucket policy also trusts that role. The simpler design is a **bucket policy in A** granting B. The script then uses its own identity, reads from A and writes to B.

Delegation rules that exam questions rely on:
- Cross-account access needs an **Allow in both places**: in A's resource policy (or role trust policy) **and** in the identity policy of the principal in B.
- A grant to "account B" does not reach every user in B. B's admin delegates it with identity policies, and **cannot delegate more than A granted**.
- Roles and resource policies work only **within one partition** (for example, not between `aws` and `aws-cn`).

## 3. Resource policies and the condition keys that guard them

A resource policy answers **who may call this resource**. For Lambda, the split matters:
- The **function policy** (resource-based) says who may *invoke* the function. If it is missing, S3 or SNS cannot invoke the function at all.
- The **execution role** says what the function may *do*. If it is missing, the function runs and then gets AccessDenied.

Condition keys you will see in answers:

| Key | Checks |
|---|---|
| `aws:PrincipalOrgID` | The caller belongs to your organization. New accounts are included automatically. |
| `aws:SourceArn` / `aws:SourceAccount` / `aws:SourceOrgID` | The resource, account or organization an **AWS service** is acting for |
| `aws:SourceVpce` / `aws:SourceVpc` | The request came through this VPC endpoint or VPC |
| `aws:SourceIp` | The caller's public IP. **Not available** when the request arrives through a VPC endpoint. |
| `aws:SecureTransport` | The request used TLS |

**Cross-service confused deputy.** The roles lesson fixed the third-party version with an external ID. The second kind involves an AWS **service** principal. A bucket that trusts `cloudtrail.amazonaws.com` with no condition accepts logs that *anyone's* trail is pointed at. The fix is to add `aws:SourceArn`, `aws:SourceAccount` or `aws:SourceOrgID`. AWS recommends this whenever you grant a service principal access to a resource.

## 4. MFA: console vs API

**MFA types** (as of 2026):
- **passkeys and security keys** (FIDO, phishing-resistant, recommended). They can be enabled **only from the console**;
- **virtual authenticator apps** (TOTP);
- **hardware TOTP tokens**.

Root and each IAM user can register **up to eight** MFA devices. AWS **ended support for enabling SMS MFA**. Older exam material may still list SMS.

**MFA on a user protects console sign-in. It does not protect access keys.** Long-term access keys never carry MFA context. The `aws:MultiFactorAuthPresent` key is only present with short-term credentials. So, for the second pre-question: **no**, the plain access-key calls fail the condition.

To protect API calls, the user exchanges the MFA code for temporary credentials:
- **`GetSessionToken`** with the MFA code is for same-account calls. Each later request carries the MFA context.
- **`AssumeRole`** with the MFA code is for role-based or cross-account access. The returned credentials do **not** carry MFA info, so you put the MFA condition in the **role's trust policy**. It is checked once, when the role is assumed.

Limits from the docs:
- MFA-protected API access **does not work with root user credentials**.
- MFA-protected API access does not work with `AssumeRoleWithSAML` or `AssumeRoleWithWebIdentity`, because AWS cannot see whether the IdP required MFA.

## 5. The root user

The **root user** is the account's original email-and-password identity, with unrestricted access. IAM policies cannot restrict it. Use it only for the tasks that require it, for example:
- enabling **S3 MFA Delete**;
- editing or deleting a **bucket or SQS queue policy that denies everyone**;
- closing a standalone account;
- registering as a Reserved Instance Marketplace seller;
- activating IAM access to the billing console.

As of 2026, MFA is **enforced** for the root user of all account types. **Centralized root access** (14 November 2024) lets the Organizations management account or an IAM delegated administrator do several things:
- **delete root credentials** of member accounts;
- perform privileged tasks centrally, such as unlocking a deny-all bucket policy;
- allow password recovery when it is needed.

Once you enable it, new accounts created in Organizations have **no root credentials** by default. On older exam questions, the answer is "secure the root user with MFA and lock away its keys". An SCP is the tool for restricting member-account root users (see [[aws-008-organizations-scps-rcps|SCPs]]).

## Worked scenario: MFA-protected cross-account admin

Trust policy on `ProdAdmin` in account A. It lets account B's users assume the role only with MFA used within the last hour:

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Principal": { "AWS": "arn:aws:iam::222233334444:root" },
    "Action": "sts:AssumeRole",
    "Condition": {
      "Bool": { "aws:MultiFactorAuthPresent": "true" },
      "NumericLessThan": { "aws:MultiFactorAuthAge": "3600" }
    }
  }]
}
```

```bash
aws sts assume-role --role-arn arn:aws:iam::111122223333:role/ProdAdmin \
  --role-session-name alice-change-42 \
  --serial-number arn:aws:iam::222233334444:mfa/alice --token-code 123456
# Without --serial-number/--token-code: AccessDenied (illustrative)
```

## Exam tips & traps

- **"Existing on-prem AD, users sign in to AWS apps, no directory data in AWS"** → **AD Connector**. **"RDS for SQL Server with Windows Authentication"** → **AWS Managed Microsoft AD** (as of 2026, a direct join to a self-managed AD is also possible, but exam answers predate it). **"Cheap, small, basic"** → **Simple AD**, which has no trusts and no MFA.
- **"Copy data between accounts"** → a **resource policy** on the source. A role would drop the caller's own permissions.
- **"Every account in my org, including future ones"** → `aws:PrincipalOrgID`.
- **"Only through our VPC endpoint"** → `aws:SourceVpce`. `aws:SourceIp` is the classic wrong answer.
- **"S3 event cannot trigger Lambda"** → fix the **function's resource policy**, not the execution role.
- **"Require MFA for CLI calls"** → `aws:MultiFactorAuthPresent` + **`GetSessionToken`**. For roles, put the condition in the **trust policy**.
- Numbers: up to **8** MFA devices per user. Managed AD Standard up to **5,000** employees. Simple AD small **500** users, large **5,000**.
