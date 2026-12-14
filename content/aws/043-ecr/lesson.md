---
id: aws-043-ecr
domain: aws
title: "Amazon ECR: Elastic Container Registry"
order: 43
section: "Containers & ECS"
sources:
  - https://docs.aws.amazon.com/AmazonECR/latest/userguide/what-is-ecr.html
  - https://docs.aws.amazon.com/AmazonECR/latest/userguide/Repositories.html
  - https://docs.aws.amazon.com/AmazonECR/latest/userguide/repository-policies.html
  - https://docs.aws.amazon.com/AmazonECR/latest/userguide/registry_auth.html
  - https://docs.aws.amazon.com/AmazonECR/latest/userguide/vpc-endpoints.html
  - https://docs.aws.amazon.com/AmazonECR/latest/userguide/image-scanning.html
  - https://docs.aws.amazon.com/AmazonECR/latest/userguide/LifecyclePolicies.html
  - https://docs.aws.amazon.com/AmazonECR/latest/userguide/lifecycle_policy_parameters.html
  - https://docs.aws.amazon.com/AmazonECR/latest/userguide/image-tag-mutability.html
  - https://docs.aws.amazon.com/AmazonECR/latest/userguide/encryption-at-rest.html
  - https://docs.aws.amazon.com/AmazonECR/latest/userguide/replication.html
  - https://docs.aws.amazon.com/AmazonECR/latest/userguide/pull-through-cache.html
  - https://docs.aws.amazon.com/AmazonECR/latest/userguide/security-iam-awsmanpol.html
  - https://docs.aws.amazon.com/AmazonECS/latest/developerguide/private-auth.html
  - https://docs.aws.amazon.com/AmazonECR/latest/userguide/migrate-from-third-party.html
  - https://aws.amazon.com/ecr/pricing/
preQuestions:
  - "Fargate tasks in a private subnet with no NAT gateway must pull from ECR. You create interface endpoints for ecr.api and ecr.dkr. Does the pull work?"
  - "You turn on cross-Region replication for a registry that already holds 200 images. How many of them appear in the destination Region?"
---

# Amazon ECR: Elastic Container Registry

## The problem: where do the images live?

A [[aws-040-containers-docker|container image]] has to sit in a registry that every host can pull from. A public registry such as Docker Hub works for public images, but production images need private storage, AWS-style access control, encryption, vulnerability scanning and a way to clean up old builds. **Amazon ECR** (Elastic Container Registry) is AWS's managed registry for Docker and OCI images.

## The mechanism: registry, repository, manifest, layers

- **Registry**: every AWS account has one private registry **per Region**, at `<account-id>.dkr.ecr.<region>.amazonaws.com`. Replication and scanning are configured here, as registry settings.
- **Repository**: a named collection of images, usually one per app, such as `team-a/web`. A prefix like `team-a/` is a **namespace** for grouping. Each repository has its own policy, tag mutability and encryption setting.
- **Image**: a **manifest** (JSON listing the layers and config) plus the **layers**. ECR stores the layers in **Amazon S3** buckets that ECR manages.

That last point explains most networking questions. A pull is three kinds of call:

```mermaid
sequenceDiagram
    participant C as Docker client or ECS agent
    participant API as ECR API endpoint
    participant DKR as ECR Docker registry endpoint
    participant S3 as S3, layer storage
    C->>API: GetAuthorizationToken with IAM credentials
    API-->>C: token, valid 12 hours
    C->>DKR: get manifest for repo and tag
    DKR-->>C: manifest with layer digests
    C->>S3: download each missing layer
    S3-->>C: layer data
```

**Authentication.** Docker cannot sign requests with IAM, so you exchange IAM credentials for a registry password:

```bash
aws ecr get-login-password --region us-east-1 \
  | docker login --username AWS --password-stdin 111122223333.dkr.ecr.us-east-1.amazonaws.com
```

The token lasts **12 hours** and is valid in the Region that issued it. It grants nothing on its own: AWS says its permission scope *matches your IAM permissions*.

**Access control** has two layers, evaluated together:

1. **IAM identity policies** on users and roles, for example the managed `AmazonEC2ContainerRegistryReadOnly`.
2. **Repository policies**, which are resource-based. By default, only the account that created a repository can access it, so a repository policy is how you let **another account** pull. That account's role also needs matching IAM permissions on its side.

ECS pulls images with the **task execution role** ([[aws-041-ecs-concepts|ECS roles]]).

## Pulling from a private subnet with no NAT

Without internet access, every call in the diagram needs a private path. AWS lists these endpoints:

| Endpoint | Type | Why |
|---|---|---|
| `com.amazonaws.<region>.ecr.dkr` | Interface | Docker registry API: push and pull manifests. **Enable private DNS** |
| `com.amazonaws.<region>.ecr.api` | Interface | ECR API calls such as `GetAuthorizationToken` |
| `com.amazonaws.<region>.s3` | **Gateway** | The **layers live in S3**. AWS: the gateway endpoint *is required* |
| `com.amazonaws.<region>.logs` | Interface | Only if tasks send logs with the `awslogs` driver |

AWS states that Fargate tasks on platform version 1.4.0 or later *require both* the ECR endpoints and the S3 gateway endpoint. The endpoints' security group must allow **HTTPS (443)** from the task subnets. The usual alternative is a NAT gateway, which works but adds hourly and per-GB processing charges ([[aws-024-nat-part-1|NAT]]).

## Features that show up in questions

**Image scanning**

- **Basic scanning** uses AWS-native technology and the CVE database to find **operating-system package** vulnerabilities, **on push** or manually.
- **Enhanced scanning** integrates with **Amazon Inspector**. It covers **OS and programming-language packages** (npm, pip, Maven and so on), and scans **on push and continuously**, updating findings as new CVEs are published.

**Lifecycle policies** expire images by rules such as `imageCountMoreThan` (keep the newest N) or `sinceImagePushed` (older than N days), and can target untagged images. Expect actions *within 24 hours* of an image meeting the criteria, not instantly. Run the **preview** first to see what a rule would remove.

**Tag immutability** makes a push to an existing tag fail with `ImageTagAlreadyExistsException`, so a tag such as `v1.4.2` always means the same image.

**Encryption at rest** is on by default with **SSE-S3 (AES-256)** at no charge. You can choose **SSE-KMS** with the AWS managed key or your own key, which must be in the **same Region** as the repository. *"Repository Encryption Configuration can't be changed after a repository is created"*: to switch, create a new repository and push the images again.

**Replication** copies images **cross-Region and cross-account**. It is a registry setting per Region. Two details:

- Only content pushed **after** replication is configured is replicated. Existing images are not copied.
- For cross-account replication, only the **destination** account needs a registry permissions policy that allows the source account.

**Pull through cache** caches images from an upstream registry (ECR Public, Docker Hub, GitHub Container Registry and others) in your private registry. On each pull, ECR rechecks the upstream if it has not validated the image within the last **24 hours**. Upstreams that need authentication, such as Docker Hub, need the credentials in a **Secrets Manager** secret. The first pull of a cached image through PrivateLink still needs a NAT path to the internet.

A common reason to set it up is **Docker Hub's pull rate limits**. Docker sets those limits (check Docker's current policy), and the ECR docs warn that high pull frequency raises the risk of hitting them. With a cache rule, only the first pull and pulls that arrive after the 24-hour recheck window go to Docker Hub, and every task start after that is served from your own registry in the same Region.

**Pulling a private image that is not in ECR.** An ECS task can also pull straight from a private registry outside AWS, such as Docker Hub, Quay.io or your own. You store the registry login in a **Secrets Manager** secret and name it in the container definition (this works on Fargate and EC2 capacity):

```json
"containerDefinitions": [{
  "image": "registry.example.com/team/web:1.4.2",
  "repositoryCredentials": {
    "credentialsParameter": "arn:aws:secretsmanager:us-east-1:111122223333:secret:hub-login-AbCdEf"
  }
}]
```

The **task execution role** reads the secret, so it needs `secretsmanager:GetSecretValue` (plus `kms:Decrypt` if a customer managed key encrypts it). Do not mix this up with pull through cache: there, ECR itself reads the upstream credentials from a secret whose name must start with `ecr-pullthroughcache/`, in the same account and Region as the rule.

## Costs in one paragraph

You pay for storage, and for data transferred out. Pulls by ECS, EKS, Lambda or EC2 in the **same Region** carry no transfer charge. Pulls from another Region are charged at internet data-transfer rates, which is one reason to replicate images to each Region you run in. SSE-S3 encryption is free. With SSE-KMS you pay the KMS request charges.

## Worked scenario: a locked-down Fargate service

A payments service runs on Fargate in private subnets of a VPC with no internet gateway. It must pull images from ECR in the same Region, send logs to CloudWatch Logs, and never touch the internet. Security also wants every deployed image to be traceable and scanned for library vulnerabilities.

1. Create the interface endpoints `ecr.api`, `ecr.dkr` (private DNS on) and `logs` in the private subnets, with a security group allowing 443 from the task subnets.
2. Create the **S3 gateway endpoint** and add it to the private subnets' route tables. Without it, the manifest call succeeds and the layer downloads fail, so the task never starts.
3. Turn on **tag immutability** and tag each build with its git SHA.
4. Turn on **enhanced scanning** so Inspector rescans images when new CVEs appear in their libraries.
5. Add a lifecycle rule that expires untagged images after 14 days and keeps the newest 50 tagged ones.

## Exam tips & traps

- **"Private subnet, no internet, pull from ECR"** → **ecr.api + ecr.dkr interface endpoints + S3 gateway endpoint** (+ `logs` for awslogs).
- **Classic wrong answer:** the ECR interface endpoints alone. Layers come from **S3**, so the S3 gateway endpoint is required.
- **"Scan for vulnerabilities in application libraries, continuously"** → **enhanced scanning (Amazon Inspector)**. Basic scanning covers OS packages only.
- **"Old images are raising storage cost"** → **lifecycle policy**. Deletions happen **within 24 hours**, not instantly.
- **"A deployed tag must never be overwritten"** → **tag immutability**.
- **"Another account must pull our images"** → a **repository policy** that allows that account, plus IAM permissions on their side.
- **"Encrypt images with a customer managed key"** → choose SSE-KMS **when creating** the repository. It cannot be changed later, and the key must be in the same Region.
- **"ECS task must pull a private Docker Hub image"** → store the credentials in **Secrets Manager** and reference them with **`repositoryCredentials`** in the container definition, with `secretsmanager:GetSecretValue` on the **task execution role**. Never bake credentials into the image or the task definition's plain environment variables.
- Numbers: auth token **12 hours**. Pull through cache rechecks upstream after **24 hours**.
