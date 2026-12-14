---
id: aws-041-ecs-concepts
domain: aws
title: "ECS Concepts: Clusters, Task Definitions, Tasks & Services"
order: 41
section: "Containers & ECS"
sources:
  - https://docs.aws.amazon.com/AmazonECS/latest/developerguide/Welcome.html
  - https://docs.aws.amazon.com/AmazonECS/latest/developerguide/task-iam-roles.html
  - https://docs.aws.amazon.com/AmazonECS/latest/developerguide/task_execution_IAM_role.html
  - https://docs.aws.amazon.com/AmazonECS/latest/developerguide/task-networking.html
  - https://docs.aws.amazon.com/AmazonECS/latest/developerguide/service_definition_parameters.html
  - https://docs.aws.amazon.com/AmazonECS/latest/developerguide/ecs_services.html
  - https://docs.aws.amazon.com/AmazonECS/latest/developerguide/deployment-type-ecs.html
  - https://docs.aws.amazon.com/AmazonECS/latest/developerguide/deployment-type-blue-green.html
  - https://docs.aws.amazon.com/AmazonECS/latest/developerguide/task-placement-strategies.html
  - https://aws.amazon.com/ecs/pricing/
  - https://aws.amazon.com/about-aws/whats-new/2025/07/amazon-ecs-built-in-blue-green-deployments/
  - https://aws.amazon.com/about-aws/whats-new/2025/10/amazon-ecs-built-in-linear-canary-deployments/
preQuestions:
  - "A Fargate task fails with CannotPullContainerError from a private ECR repository. Do you add the ECR permissions to the task role or to the task execution role?"
  - "A service has 4 tasks, minimumHealthyPercent 50 and maximumPercent 100. During a deployment, does ECS start new tasks first or stop old ones first?"
---

# ECS Concepts: Clusters, Task Definitions, Tasks & Services

## The problem: from one container to a fleet

[[aws-040-containers-docker|Containers]] solve packaging. They do not decide which host runs a container, restart it when it dies, put it behind a load balancer, or give it AWS credentials. **Amazon ECS** (Elastic Container Service) is AWS's managed orchestrator for those jobs. ECS has no control-plane fee: you pay for the capacity your containers run on.

ECS is easiest to learn as five nouns and three IAM roles.

## The five nouns

- **Task definition**: the blueprint. A JSON document listing one or more **container definitions** (image, CPU and memory, port mappings, environment variables, secrets, log configuration, health check) plus task-level settings: network mode, task role, execution role and volumes. Every change creates a new immutable **revision**, named `family:revision`, for example `web:7`.
- **Task**: one running copy of a task definition. A **standalone task** (`RunTask`) runs once, which suits batch jobs.
- **Service**: keeps a **desired count** of tasks running. If a task fails or stops, the service scheduler starts a replacement. It also registers tasks with a load balancer and rolls out new revisions.
- **Cluster**: a logical, Regional grouping of tasks and services, plus the capacity registered to it.
- **Capacity**: where tasks actually run: EC2 instances, Fargate, ECS Managed Instances or on-premises servers. That choice is [[aws-042-ecs-capacity-options|its own lesson]].

On EC2 capacity, each instance runs the **ECS container agent**. The agent reports running tasks and free resources to ECS, and starts or stops tasks when ECS tells it to.

```mermaid
flowchart TB
    td["Task definition web:7"] --> svc
    subgraph CL["ECS cluster, one Region"]
      svc["Service, desired count 3"]
      svc --> t1["Task, AZ a"]
      svc --> t2["Task, AZ b"]
      svc --> t3["Task, AZ c"]
    end
    alb["ALB target group"] --> t1
    alb --> t2
    alb --> t3
    ecr["ECR image"] -.->|pulled by agent| t1
```

A container marked `essential: true` stops the whole task when it exits, which matters for an app plus sidecar.

One detail that surprises people: **editing a task definition does not change running tasks.** You register a new revision, then update the service to point at it, and that triggers a deployment. When a service deploys, ECS also resolves the image **tag** to a **digest**, so every task in that deployment runs the identical image even if someone pushes a new image under the same tag later.

## The three IAM roles

This is the most tested ECS concept. Three different pieces of software call AWS APIs, and each gets its own role.

| Role | Used by | Typical permissions |
|---|---|---|
| **Task role** | Your application code in the container | `s3:GetObject`, `dynamodb:PutItem`, `sqs:SendMessage` |
| **Task execution role** | The ECS container agent or the Fargate agent, acting *for* the task | Pull the image from private ECR, send logs with the `awslogs` driver, read Secrets Manager or Parameter Store values referenced in the task definition |
| **Container instance role** (EC2 capacity only) | The ECS agent on the host | Register the instance with the cluster and receive tasks |

The execution role does the work **before and around** your code: it pulls the image before the container even exists, fetches secrets to inject as environment variables at start, and ships logs. AWS states that its credentials *"aren't directly accessible by the containers in the task."* AWS provides the managed policy `AmazonECSTaskExecutionRolePolicy` for the ECR pull and CloudWatch Logs part. Reading secrets needs extra statements, plus `kms:Decrypt` if a customer managed key encrypts them.

The task role is what your SDK sees. ECS serves its temporary credentials to the containers through a credential endpoint (`169.254.170.2`). When a task role is set, the SDK uses those credentials *exclusively* and does not inherit the EC2 instance's permissions. Why per-task roles beat one instance role is covered in [[aws-006-iam-roles-deep-dive|IAM roles]].

So the rule for troubleshooting:

- **The task never starts** (`CannotPullContainerError`, no logs appear, "unable to retrieve secret") → look at the **execution role**, or at the network path to ECR.
- **The task runs but the app gets AccessDenied** from S3 or DynamoDB → look at the **task role**.

There is one isolation caveat. AWS warns that on EC2, Managed Instances and ECS Anywhere hosts there is *no task isolation*: a container may reach other tasks' credentials, or the instance role through IMDS ([[aws-031-connecting-to-ec2-imds|IMDS]]). AWS's fix is to block IMDS from containers (for `awsvpc` tasks, set `ECS_AWSVPC_BLOCK_IMDS=true`), or to use Fargate for strict isolation.

## Network modes

The task definition's `networkMode` decides how containers get network access. AWS recommends **`awsvpc`** unless you have a specific need.

| Mode | What happens | Consequence |
|---|---|---|
| `awsvpc` | Each task gets **its own ENI** and private IP, *"the same networking properties as Amazon EC2 instances"* | **A security group per task.** Required on Fargate. Load balancer target type must be **`ip`** |
| `bridge` | Docker's virtual network inside the host. The default on Linux EC2 if unset | Supports **dynamic host port mapping**, so many copies of one task can share an instance behind an ALB |
| `host` | Containers use the host's ENI directly | No dynamic port mapping, so only **one task per instance** per fixed host port |
| `none` | No external networking | Isolated batch work |

Why `ip` targets: with `awsvpc`, a task's address belongs to its own ENI, not to the EC2 instance, so the target group must register IPs. Fargate is always `awsvpc`, so a Fargate service behind an ALB always uses `ip` targets.

## Services: scheduling, placement and deployments

**Scheduling strategy**

- **REPLICA** (default): keep the desired count, spread across AZs by default.
- **DAEMON**: exactly one task on each container instance, for log shippers and monitoring agents. *"Fargate tasks do not support the DAEMON scheduling strategy"*: there are no instances to put one on.

**Placement strategies** (EC2 capacity only) choose which instance gets a task. `binpack` fills the instance with the least free CPU or memory, which minimises instances and cost. `spread` balances across AZs or instances for availability. `random` does what it says.

**Rolling update deployments** are controlled by two percentages of the desired count:

- `minimumHealthyPercent`: the lower bound of tasks that must stay running. Default **100%** for REPLICA, **rounded up**.
- `maximumPercent`: the upper bound of tasks in RUNNING, PENDING or STOPPING. Default **200%**, **rounded down**.

**Failure detection.** The **deployment circuit breaker** stops a deployment whose tasks cannot start, and **CloudWatch alarms** can stop one based on application metrics. Both can roll back to the previous revision automatically.

**Blue/green.** On the exam, ECS blue/green means the **`CODE_DEPLOY` deployment controller (AWS CodeDeploy)**. As of 2026, ECS also has **built-in blue/green** (launched July 2025) and **linear and canary** strategies (October 2025). They shift traffic through an ALB, NLB or Service Connect, keep the old revision for a bake time for instant rollback, and run lifecycle hooks. Both revisions run side by side, so blue/green can double resource use during the deployment. If an exam answer says "CodeDeploy blue/green for ECS", it is still valid.

## Worked scenario: deploying with no spare capacity

A service on EC2 capacity runs **4 tasks**, and the cluster has no room for more. You deploy revision `web:8`.

With the defaults (min 100%, max 200%), ECS may run up to 4 × 200% = **8 tasks** and must keep 4 × 100% = **4 healthy**. It tries to start 4 new tasks first, and they cannot be placed because there is no room (they wait in PENDING or PROVISIONING, or the service reports that it was unable to place a task). The deployment stalls.

Set **min 50%, max 100%** instead:

- At most 4 × 100% = 4 tasks may exist.
- At least 4 × 50% = 2 must stay healthy.
- ECS stops 2 old tasks, starts 2 new ones, waits for them to pass health checks, then repeats.

You trade half your capacity during the deployment for needing no extra hosts. The opposite setting (min 100%, max 200%) never drops below 4 tasks but needs room for 8.

## Exam tips & traps

- **"App in the container must read S3 / write DynamoDB"** → **task role**. **"Task can't pull the image, can't send logs, or can't read the secret in its task definition"** → **task execution role** (or the network path to ECR).
- **Classic wrong answer:** adding S3 permissions to the execution role, or ECR pull permissions to the task role. Execution role = agent, task role = app.
- **"Security group per task"** → **`awsvpc`**. **"Many copies of one container on one EC2 instance behind an ALB"** → **`bridge` + dynamic host port mapping**.
- **Fargate behind an ALB** → target type **`ip`**, never `instance`.
- **"Run an agent on every container instance"** → **DAEMON** service, which needs **EC2 capacity**, not Fargate.
- **"Fewest instances"** → `binpack`. **"Highest availability"** → `spread` across AZs.
- **"Automatically roll back a deployment whose tasks keep failing"** → **deployment circuit breaker** with rollback.
- Numbers: REPLICA defaults **min 100% (round up)**, **max 200% (round down)**.
