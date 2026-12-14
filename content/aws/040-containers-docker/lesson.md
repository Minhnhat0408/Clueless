---
id: aws-040-containers-docker
domain: aws
title: "Containers Fundamentals & Docker"
order: 40
section: "Containers & ECS"
sources:
  - https://docs.aws.amazon.com/AmazonECS/latest/developerguide/container-considerations.html
  - https://docs.aws.amazon.com/AmazonECS/latest/developerguide/task-iam-roles.html
  - https://docs.aws.amazon.com/AmazonECS/latest/developerguide/Welcome.html
  - https://aws.amazon.com/what-is/containerization/
  - https://docs.docker.com/engine/storage/drivers/
preQuestions:
  - "A container writes uploaded files to /app/uploads. ECS replaces the task after a crash. Are the files still there?"
  - "You build an image on your x86 laptop and run it on a Graviton (ARM) EC2 instance. Does it start?"
---

# Containers Fundamentals & Docker

## The problem: a whole OS per app

Before containers, the unit of isolation on a server was the **virtual machine (VM)**. A **hypervisor** carves one physical host into several VMs. Each VM gets virtual CPU, memory and disks, and each runs a full **guest operating system**: its own kernel, init system, drivers and system services.

That isolation is strong, but it is expensive in three ways:

- **Size.** Every VM image carries a whole OS, so images are gigabytes.
- **Start time.** Starting a VM means booting an OS before your app even starts.
- **Waste.** Five small apps in five VMs means five kernels and five copies of OS memory, even if each app needs only a fraction of that.

There is also the "works on my machine" problem. The app depends on a runtime version, system libraries and config files, and those differ between your laptop, the CI runner and production.

A **container** fixes both problems by moving the isolation boundary up, from hardware to the process.

## The mechanism: an isolated process on a shared kernel

A container is an ordinary Linux **process** that the kernel has fenced off. Two kernel features do the fencing:

- **Namespaces** control what the process can *see*. It gets its own process tree (it thinks it is PID 1), its own network stack and IP, its own hostname and its own view of the filesystem.
- **cgroups** (control groups) limit what the process can *use*: CPU shares, memory and I/O.

A **container engine** (runtime) such as Docker Engine or containerd sets these up and starts the process. There is no guest OS. Every container on the host shares the **host kernel**.

```mermaid
flowchart TB
    subgraph VMS["Virtual machines"]
      a1["App A + libs"] --> g1["Guest OS A"]
      a2["App B + libs"] --> g2["Guest OS B"]
      g1 --> hv["Hypervisor"]
      g2 --> hv
      hv --> ph1["Physical host"]
    end
    subgraph CTS["Containers"]
      c1["Container A: app + libs"] --> eng["Container engine"]
      c2["Container B: app + libs"] --> eng
      c3["Container C: app + libs"] --> eng
      eng --> k["Host OS, one shared kernel"]
      k --> ph2["Physical host"]
    end
```

AWS describes this as removing the operating-system layer from the self-contained environment, where a VM copies the hardware layer. Two consequences follow directly from the shared kernel:

1. **Containers are much lighter.** An image holds only the app and its libraries, and starting one means starting a process, not booting an OS. You can pack many more containers than VMs onto one host.
2. **Containers are weaker isolation.** The ECS docs state it plainly: *"Containers are not a security boundary."* A kernel bug or a misconfigured container can affect its neighbours. For strong isolation, AWS points you to Fargate, where each task has its own isolation boundary and does not share a kernel with other tasks (see [[aws-042-ecs-capacity-options|ECS capacity options]]).

### Portability has two limits

"Runs anywhere" really means "runs anywhere with a compatible kernel and CPU":

- **Kernel family.** A Linux container needs a Linux kernel, and a Windows container needs Windows.
- **CPU architecture.** An image contains compiled binaries. An `x86_64` image does not run natively on an `arm64` host such as Graviton. Build an `arm64` image, or a **multi-architecture** image (one tag that points at a per-architecture image), to run on both.

## Images, layers and the writable layer

A **container image** is a read-only template: your code, the language runtime, system libraries and metadata such as the start command. You describe it in a **Dockerfile**:

```dockerfile
FROM public.ecr.aws/docker/library/node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
EXPOSE 8080
CMD ["node", "server.js"]
```

Each instruction that changes the filesystem (`COPY`, `RUN`) produces a **layer**: a read-only diff stacked on the previous one. `EXPOSE` and `CMD` only record metadata. Layers give you three practical benefits:

- **Build cache.** A rebuild reruns only from the first changed layer. Copying `package*.json` and installing dependencies *before* copying the source means a code change does not reinstall every dependency.
- **Sharing.** Ten images built on the same base store those base layers once, on the host and in the registry.
- **Small transfers.** A push or pull moves only the layers the other side lacks.

When a container starts, the engine adds a thin **writable layer** (the "container layer") on top of the read-only image layers. Every file the app creates or changes goes there. Docker's docs say this layer *does not persist after the container is deleted*. That is why containers are called **ephemeral** and should be **stateless**. Persistent data belongs in a volume or an external service; on AWS that means EFS, EBS, S3 or a database.

An image has two kinds of name:

- A **tag** (`web:1.4.2`, `latest`) is a movable label. Someone can push a different image under the same tag.
- A **digest** (`sha256:…`) is the hash of the image's content. It always means exactly one image.

## Build, push, pull, run

```mermaid
flowchart LR
    df["Dockerfile + code"] -->|build| img["Image: layers + manifest"]
    img -->|push| reg["Registry: ECR or Docker Hub"]
    reg -->|pull| host["Container host"]
    host -->|run| ctr["Running container + writable layer"]
```

A **registry** stores and serves images. Inside it, a **repository** holds the versions of one image, distinguished by tag. On AWS the private registry is Amazon ECR ([[aws-043-ecr|ECR]]).

**Port mapping** connects the outside world to the container's private network namespace. The app listens on **container port** 80. `docker run -p 8080:80 web` maps **host port** 8080 to it. ECS expresses the same thing as `portMappings` in a task definition.

## What a single host cannot do: orchestration

`docker run` on one machine leaves the production questions unanswered:

- Which host has the free CPU and memory for this container?
- Who restarts it when it crashes, or when the host dies?
- How do I run ten copies behind a load balancer and roll out v2 without downtime?
- How does it get IAM credentials, secrets and a place to send logs?

An **orchestrator** answers them. On AWS there are two:

- **Amazon ECS**, AWS's own orchestrator, simpler and AWS-native. See [[aws-041-ecs-concepts|ECS concepts]].
- **Amazon EKS**, managed Kubernetes. See [[aws-044-kubernetes-eks|Kubernetes and EKS]].

## When to use containers, and when not

Use containers for:

- microservices and APIs that scale by adding copies;
- consistent environments from laptop to production;
- dense packing of many small services on fewer hosts;
- batch jobs that start quickly and exit.

Think twice when:

- you need a hard security boundary between tenants on the same kernel (use separate VMs or Fargate);
- the app keeps state on local disk and cannot be changed (it needs a volume design first);
- a single legacy app needs a full OS with a GUI or kernel modules.

## Worked scenario: why the uploads vanished

A team containerises a photo app. It saves uploads to `/app/uploads`. In testing, everything works. In production on ECS, a task crashes at 02:00 and ECS starts a replacement. Users report that every photo uploaded before 02:00 is gone.

Walk through what happened:

1. The files were written to the old container's **writable layer**.
2. ECS stopped the old task and started a new container from the same **read-only image**.
3. The new container got a fresh, empty writable layer. The old one was deleted with its container.

The fix is to move state out of the container: upload to **S3**, or mount **EFS** at `/app/uploads` so that every task, in every AZ, sees the same files. ECS's own image guidance points the same way:

- make images complete, with every dependency inside the image;
- run one process per container;
- handle `SIGTERM` so a stopping task can finish its work;
- write logs to `stdout` and `stderr`;
- tag each build uniquely, for example with the git SHA, and keep `latest` for testing.

## Exam tips & traps

- **Stem keywords.** "Package the app with its dependencies so it runs the same everywhere", "start in seconds", "run many small services on fewer hosts" all point to **containers**. "Run containers at scale with health checks, scaling and rolling deploys" points to an orchestrator: **ECS** or **EKS**.
- **Classic wrong answer:** "each container has its own OS kernel". That is the VM model. Containers **share the host kernel**, which is why they are light and why they are not a security boundary.
- **Strict isolation between tenants** → separate VMs or **Fargate** (each task gets its own isolation boundary). Containers on one shared EC2 host are not enough.
- **"Data lost after the container restarted"** → the writable layer is ephemeral. Move state to **EFS, EBS, S3 or a database**.
- **"Image fails to start on Graviton"** → CPU architecture mismatch. Build an **arm64** or **multi-arch** image.
- **Avoid `latest` in production.** Use a unique tag per build (or a digest) so a deployment always runs the image you tested.
