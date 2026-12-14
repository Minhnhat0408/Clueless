---
id: aws-074-cognito
domain: aws
title: "Amazon Cognito"
order: 74
section: "Serverless & Application Services"
sources:
  - https://docs.aws.amazon.com/cognito/latest/developerguide/what-is-amazon-cognito.html
  - https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools.html
  - https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-user-pools-using-tokens-with-identity-providers.html
  - https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-user-pools-using-the-refresh-token.html
  - https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-working-with-lambda-triggers.html
  - https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-identity.html
  - https://docs.aws.amazon.com/cognito/latest/developerguide/authentication-flow.html
  - https://docs.aws.amazon.com/cognito/latest/developerguide/iam-roles.html
  - https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-scenarios.html
  - https://docs.aws.amazon.com/apigateway/latest/developerguide/apigateway-integrate-with-cognito.html
  - https://docs.aws.amazon.com/elasticloadbalancing/latest/application/listener-authenticate-users.html
preQuestions:
  - "A mobile app signs users in with a Cognito user pool. The app now needs to upload photos straight to S3 with the AWS SDK. Is the user pool's JWT enough to call S3? If not, what is missing?"
  - "Every app user may only read and write objects under their own folder in one S3 bucket. Would you write one IAM policy per user, or is there a way to do it with a single policy?"
---
# Amazon Cognito

## The problem: millions of app users are not IAM users

Your mobile and web app has customers. They need to sign up, sign in with a password or "Sign in with Google", and sometimes reset a password or use MFA. Your API needs to know who is calling. Sometimes the app itself must call AWS services such as S3 or DynamoDB directly.

IAM can't be that user store. IAM users are for people and workloads that administer AWS, there is a hard cap per account, and you would be embedding long-term keys in phones. Employees signing in to AWS accounts are a different problem again, solved by IAM Identity Center ([[aws-007-iam-identity-center-federation|Identity Center]]).

**Amazon Cognito** is AWS's identity platform for **application end users**. It has **two independent components** that answer two different questions:

- **User pool**: *who is this user?* That is authentication, and its output is **JSON Web Tokens (JWTs)**.
- **Identity pool**: *what AWS resources may this user reach?* That is authorization to AWS, and its output is **temporary AWS credentials**.

Neither requires the other. You use both when users sign in *and* the app calls AWS directly.

## The mechanism

### User pools: a directory plus an OIDC server

A **user pool** stores users and their attributes, and enforces password policy and MFA. It acts as an **OpenID Connect (OIDC)** provider:

- users sign in **directly** with a username and password;
- or they sign in through a **federated** provider: social providers such as Google, Apple, Facebook and Amazon, or enterprise **SAML** and **OIDC** identity providers.

Either way, the user pool issues **its own** standard tokens, so your app handles one token format however the user signed in.

On successful sign-in the user pool returns three tokens:

- the **ID token**, a JWT whose claims describe the user (username, email, groups);
- the **access token**, a JWT with **scopes**, meant for calling your APIs;
- the **refresh token**, an encrypted, opaque token used to get new ID and access tokens. It lasts **30 days** by default, configurable from **60 minutes to 10 years**, and can be revoked.

**Managed login**, the newer version of the classic **hosted UI**, gives you ready-made sign-up, sign-in and reset pages. **Lambda triggers** let you hook into the flow, for example to validate sign-ups, migrate users from a legacy store on first login, or add claims before tokens are issued.

Consumers of the JWT:

- an **API Gateway Cognito user pool authorizer** validates the token with no code ([[aws-071-api-gateway|API Gateway]]);
- an **ALB listener rule** with an `authenticate-cognito` action signs users in before forwarding, on HTTPS listeners ([[aws-063-alb-nlb-gwlb|ALB]]);
- your own back end, which verifies the signature.

### Identity pools: tokens in, AWS credentials out

An **identity pool** (federated identities) is a directory of identities that it **exchanges** for **temporary, limited-privilege AWS credentials**. It trusts a list of providers: a user pool, social providers, SAML, OIDC, or your own back end (**developer-authenticated identities**). In the default **enhanced flow**:

1. The app sends the provider's token to `GetId`. Cognito returns a stable **identity ID** for that user, such as `eu-west-1:1a2b...`.
2. The app calls `GetCredentialsForIdentity` with the same token.
3. Cognito picks an **IAM role** and obtains STS credentials for it. The role is either the **authenticated role**, or one chosen by **rules** on token claims or by **role mapping** from the token.
4. The app calls S3 or DynamoDB with the SDK, signing requests with those short-lived keys.

This answers the first pre-question: S3 doesn't accept a user pool JWT. The app must first exchange it at an identity pool for AWS credentials.

Identity pools also support **guests**. Users who haven't signed in get the **unauthenticated role**, which should be much narrower, for example read-only on public catalogue images.

```mermaid
flowchart LR
  U["App user"] -->|"password, MFA or Google"| UP["User pool"]
  UP -->|"ID, access, refresh JWTs"| U
  U -->|"Bearer access token"| AG["API Gateway authorizer"]
  AG --> L["Lambda"]
  U -->|"ID token"| IP["Identity pool"]
  IP -->|"assume authenticated role via STS"| CR["Temporary AWS credentials"]
  CR -->|"SDK call"| S3["S3 prefix of this user"]
```

![Identity pool flow: the app presents a token from an identity provider and receives temporary role credentials via STS](https://docs.aws.amazon.com/cognito/latest/developerguide/images/identity-pools-overview.png)
*Figure: an identity pool exchanges a provider token for temporary AWS credentials. Source: [Amazon Cognito guide: What is Amazon Cognito](https://docs.aws.amazon.com/cognito/latest/developerguide/what-is-amazon-cognito.html)*

### One policy, every user: policy variables

The authenticated role is shared by all users, yet each user can be confined to their own data. The IAM policy uses the variable **`${cognito-identity.amazonaws.com:sub}`**, which IAM replaces with the caller's **identity ID** at evaluation time:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject"],
      "Resource": "arn:aws:s3:::photo-app-uploads/${cognito-identity.amazonaws.com:sub}/*"
    },
    {
      "Effect": "Allow",
      "Action": "s3:ListBucket",
      "Resource": "arn:aws:s3:::photo-app-uploads",
      "Condition": {"StringLike": {"s3:prefix": ["${cognito-identity.amazonaws.com:sub}/*"]}}
    }
  ]
}
```

That answers the second pre-question: **one** policy, with the per-user scoping done by IAM. The same idea works for DynamoDB using the `dynamodb:LeadingKeys` condition on the partition key.

## Consequences and trade-offs

- **JWTs vs AWS credentials.** A JWT is only as useful as whoever validates it: your API, API Gateway or an ALB. AWS service APIs want **SigV4-signed requests**, which means credentials from an identity pool.
- **Direct-to-AWS access** removes a server hop, which suits uploads, for example. But the client now holds real AWS credentials, so the role's policy is your whole security boundary. Keep it least privilege and scoped with policy variables.
- **Two pools, two configurations.** User pool groups can map to different IAM roles through identity pool role selection, but you have to wire it up.

## When to use it, and when not

**Use Cognito** for:

- customer sign-up and sign-in with MFA and social or enterprise login;
- protecting APIs with JWTs;
- giving app users scoped, temporary access to S3 or DynamoDB;
- guest access to a narrow set of resources.

**Don't use Cognito** for:

- workforce single sign-on to AWS accounts, which is IAM Identity Center;
- service-to-service AWS access, which uses IAM roles;
- an IAM user per customer. That is always wrong.

Older exam questions say **"web identity federation"** for "log in with Google and get AWS credentials". Today that is an **identity pool**.

## Worked scenario: a photo-sharing app

1. Create a **user pool** with email sign-up, optional MFA and Google federation. Create an app client for the mobile app.
2. The `GET /feed` API in API Gateway uses a **Cognito user pool authorizer**, so only signed-in users can call it.
3. Create an **identity pool** that trusts the user pool and has guest access enabled:
   - **authenticated role**: the S3 policy above on `photo-app-uploads`;
   - **unauthenticated role**: `s3:GetObject` on `public-thumbs/*` only.
4. In the app, after sign-in, call `GetId` and then `GetCredentialsForIdentity` with the ID token, and use the credentials to `PutObject` to `<identityId>/img-001.jpg`. A request for another user's prefix is **AccessDenied** by IAM.

The flow is illustrative. No upload server is needed, and no user ever holds long-term keys.

## Exam tips & traps

- Stem keywords: **"sign-up/sign-in, MFA, social login for a mobile or web app"** → **user pool**. **"App users need temporary AWS credentials to access S3/DynamoDB directly"** → **identity pool**.
- **"Guest users with limited access"** → identity pool **unauthenticated role**.
- **"Each user can access only their own folder or items"** → identity pool role with **`${cognito-identity.amazonaws.com:sub}`** in the policy.
- **"Only signed-in users may call the REST API"** → **Cognito user pool authorizer** on API Gateway. For a web app behind an ALB, use the ALB `authenticate-cognito` action.
- Classic wrong answer: "User pools issue AWS credentials." They issue **JWTs**. Identity pools issue credentials.
- Classic wrong answer: Cognito for employees' console SSO. That is **Identity Center**.
- Numbers: the refresh token defaults to **30 days** and is configurable from **60 minutes to 10 years**.
