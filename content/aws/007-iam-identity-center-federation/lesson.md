---
id: aws-007-iam-identity-center-federation
domain: aws
title: "IAM Identity Center & Identity Federation"
order: 7
section: "IAM, Accounts & Organizations"
sources:
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_providers.html
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_providers_saml.html
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_providers_oidc.html
  - https://docs.aws.amazon.com/singlesignon/latest/userguide/what-is.html
  - https://docs.aws.amazon.com/singlesignon/latest/userguide/permissionsetsconcept.html
  - https://docs.aws.amazon.com/singlesignon/latest/userguide/manage-your-identity-source.html
  - https://docs.aws.amazon.com/singlesignon/latest/userguide/limits.html
  - https://docs.aws.amazon.com/rolesanywhere/latest/userguide/introduction.html
preQuestions:
  - "200 employees already sign in to Okta every morning and need access to 15 AWS accounts. How many IAM users should you create in those accounts?"
  - "A GitHub Actions workflow must deploy to AWS. Where do you store the AWS access key so the workflow can use it?"
---
# IAM Identity Center & Identity Federation

## The problem: one more password per person per account

Imagine 200 engineers and 15 AWS accounts. With plain IAM users, that is up to 3,000 identities, each with its own password, MFA device and possibly access keys. When someone leaves the company, HR disables them in the corporate directory, but their IAM users live on until somebody remembers to delete them. Every long-term key is another secret to leak.

**Identity federation** solves this. An **identity provider (IdP)** is a system that authenticates people and vouches for them: Okta, Microsoft Entra ID, Active Directory, Google or GitHub. Federation is a trust relationship in which AWS (the *service provider*) accepts the IdP's statement about who the user is. Then STS hands out **temporary credentials** for an IAM role. No IAM user is created, and no long-term key exists.

So the answer to the first pre-question is **zero IAM users**. The answer to the second is **nowhere**: the workflow federates through OIDC and gets a short-lived session.

## Who needs access decides the tool

AWS's own guidance splits federation by *whose* identity it is:

| Who | Tool | Why |
|---|---|---|
| **Workforce**: your employees, across many accounts | **IAM Identity Center** | One portal, permission sets, multi-account assignments |
| **Workloads**: CI pipelines, on-premises servers, single-account machine users | **IAM roles** via SAML/OIDC providers or **IAM Roles Anywhere** | Machines need credentials without a human |
| **Customers of your app**: millions of end users | **Amazon Cognito** | Sign-up, social login, app-scale directory, see [[aws-074-cognito|Cognito]] |

Mixing these up is the most common wrong answer in this area. Cognito is not employee SSO, and Identity Center is not a customer directory.

## Mechanism 1: SAML 2.0 federation with IAM

**SAML 2.0** (Security Assertion Markup Language) is an XML-based standard that dominates enterprise SSO. A **SAML assertion** is a signed XML document from the IdP. It says who the user is and which role(s) they may use.

Setup in one account: you create a **SAML identity provider** object in IAM by uploading the IdP's metadata, which includes its signing keys. Then you create a role whose trust policy names that provider. AWS is registered in the IdP as a service provider.

```mermaid
sequenceDiagram
    participant U as Employee browser
    participant IdP as Corporate IdP
    participant STS as AWS STS
    participant AWS as AWS service
    U->>IdP: Sign in with corporate password and MFA
    IdP-->>U: Signed SAML assertion listing allowed roles
    U->>STS: AssumeRoleWithSAML with assertion, provider ARN, role ARN
    Note over STS: Verify signature against the IAM SAML provider, then check the role trust policy
    STS-->>U: Temporary credentials
    U->>AWS: API calls with the role permissions
```

![SAML federation: the client app authenticates at the corporate IdP, receives a SAML assertion, calls AssumeRoleWithSAML at STS, and uses the returned temporary credentials](https://docs.aws.amazon.com/IAM/latest/UserGuide/images/saml-based-federation-diagram.png)
*Figure: the SAML 2.0 federation flow. Source: [IAM User Guide: SAML 2.0 federation](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_providers_saml.html)*

Note the STS call is **`AssumeRoleWithSAML`**, not plain `AssumeRole`. AWS never sees the user's password. It trusts the IdP's signature.

## Mechanism 2: OIDC and web identity federation

**OIDC** (OpenID Connect) is a JSON/JWT-based standard built on OAuth 2.0. The IdP issues a signed **JWT** (JSON Web Token) whose claims describe the caller. The STS call is **`AssumeRoleWithWebIdentity`**.

AWS's docs use GitHub Actions as their own example, and it is the modern exam favourite. You register GitHub's OIDC provider in IAM and create a role whose trust policy checks the token's claims, for example that `sub` matches `repo:my-org/my-app:ref:refs/heads/main`. The workflow requests a token from GitHub and exchanges it for role credentials. **No AWS secret is stored in GitHub.** AWS strongly recommends this over storing long-term keys in apps outside AWS.

**IAM Roles Anywhere** covers servers *outside* AWS that have no IdP token. They prove their identity with an **X.509 certificate** from your certificate authority, which you register as a **trust anchor**. A **profile** says which roles they may assume. They get temporary credentials and need no IAM user.

## Mechanism 3: IAM Identity Center

**IAM Identity Center** is AWS's recommended way to give the workforce access to many accounts. It is the same product as **AWS Single Sign-On**, renamed on **26 July 2022**.

How it is wired:

- **Identity source**: you choose **one** per organization: the built-in Identity Center directory, Active Directory (AWS Managed Microsoft AD or on-premises AD via AD Connector), or an **external IdP** such as Okta or Entra ID over SAML. **SCIM** (System for Cross-domain Identity Management) can sync users and groups from the IdP automatically.
- **Permission set**: a template of IAM policies. When you assign *(user or group) × (account) × (permission set)*, Identity Center **creates an IAM role in each target account** and keeps it updated. When you edit the permission set, every account follows.
- **AWS access portal**: one URL where a user sees every account and role they are assigned, plus SAML applications such as Microsoft 365 or Salesforce.
- **Sessions**: users always get **short-term credentials**. By default, the session in an AWS account lasts **1 hour** and can be set up to **12 hours**. The portal session defaults to **8 hours**.

**Organization instance vs account instance.** An *organization instance* is enabled in the management account of AWS Organizations, and it is the only kind that can manage access to multiple AWS accounts with permission sets. An *account instance* is bound to one account and exists only for isolated deployments of certain AWS managed applications. On the exam, read "Identity Center" as "requires AWS Organizations". That is true for the multi-account use case.

## Trade-offs and when not to use each

- **Identity Center** is the default for humans in a multi-account organization. It is overkill for a single standalone account with a handful of admins, and it cannot vend credentials to your app's customers.
- **Direct IAM SAML/OIDC providers** fit a **single standalone account**, short-term small human deployments, or machine federation such as CI. You manage the provider object and roles per account yourself.
- **Assuming a federated role replaces your permissions.** Whatever the role does not allow, the session cannot do.
- **IAM users for humans** are the wrong answer whenever federation is possible.

## Worked scenario: GitHub Actions without keys

Trust policy on role `gh-deploy` in account `111122223333`:

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Principal": { "Federated": "arn:aws:iam::111122223333:oidc-provider/token.actions.githubusercontent.com" },
    "Action": "sts:AssumeRoleWithWebIdentity",
    "Condition": {
      "StringEquals": {
        "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
        "token.actions.githubusercontent.com:sub": "repo:my-org/my-app:ref:refs/heads/main"
      }
    }
  }]
}
```

The flow at run time (illustrative):

1. The job on `main` asks GitHub for an OIDC token. GitHub signs a JWT with `sub=repo:my-org/my-app:ref:refs/heads/main`.
2. The job calls `AssumeRoleWithWebIdentity` with the token and the role ARN.
3. STS verifies the JWT against the registered provider, then checks `aud` and `sub` against the trust policy.
4. STS returns credentials that expire after the session duration. A pull request from a fork has a different `sub`, so its call is denied.

## Exam tips & traps

- **"Employees" + "multiple AWS accounts" + "SSO"** → **IAM Identity Center** with permission sets. On older questions, "AWS SSO" is the same service.
- **"Existing corporate IdP / Active Directory"** → federation, usually *through Identity Center* on the exam. Automatic user and group sync → **SCIM**.
- **"Mobile or web app users, social login, millions of users"** → **Cognito**, not Identity Center and not IAM users.
- **"CI/CD (GitHub Actions) without stored credentials"** → **OIDC provider + role** (`AssumeRoleWithWebIdentity`).
- **"On-premises servers need AWS credentials, no IAM users"** → **IAM Roles Anywhere** (X.509 certificates).
- STS API pairs: SAML → `AssumeRoleWithSAML`, OIDC → `AssumeRoleWithWebIdentity`.
- **Classic wrong answer**: "create an IAM user per employee in each account". It is always beaten by federation.
- Numbers: account session default **1 h**, max **12 h**. Portal session default **8 h**. **One** identity source per organization.
