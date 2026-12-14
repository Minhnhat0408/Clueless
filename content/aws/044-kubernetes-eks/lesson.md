---
id: aws-044-kubernetes-eks
domain: aws
title: "Kubernetes & Amazon EKS"
order: 44
section: "Containers & ECS"
sources:
  - https://docs.aws.amazon.com/eks/latest/userguide/what-is-eks.html
  - https://docs.aws.amazon.com/eks/latest/best-practices/control-plane.html
  - https://docs.aws.amazon.com/eks/latest/userguide/eks-compute.html
  - https://docs.aws.amazon.com/eks/latest/userguide/fargate.html
  - https://docs.aws.amazon.com/eks/latest/userguide/automode.html
  - https://docs.aws.amazon.com/eks/latest/userguide/pod-identities.html
  - https://docs.aws.amazon.com/eks/latest/userguide/iam-roles-for-service-accounts.html
  - https://docs.aws.amazon.com/eks/latest/userguide/managing-vpc-cni.html
  - https://docs.aws.amazon.com/eks/latest/userguide/network-load-balancing.html
  - https://docs.aws.amazon.com/eks/latest/userguide/alb-ingress.html
  - https://docs.aws.amazon.com/eks/latest/userguide/hybrid-nodes-overview.html
  - https://docs.aws.amazon.com/eks/latest/userguide/eks-deployment-options.html
  - https://aws.amazon.com/about-aws/whats-new/2024/12/amazon-eks-hybrid-nodes/
  - https://docs.aws.amazon.com/eks/latest/userguide/kubernetes-versions.html
  - https://aws.amazon.com/eks/pricing/
  - https://aws.amazon.com/about-aws/whats-new/2024/12/amazon-eks-auto-mode/
preQuestions:
  - "You create an EKS cluster but no nodes. Are there EC2 instances in your account running the Kubernetes API server, and do you pay anything per hour?"
  - "Pods on EKS Fargate need a node-level log agent that runs as a DaemonSet. Will the DaemonSet schedule onto Fargate?"
---

# Kubernetes & Amazon EKS

## The problem: the same orchestrator everywhere

[[aws-041-ecs-concepts|ECS]] is AWS's own orchestrator. Many companies already run **Kubernetes** (K8s), the open-source orchestrator, on premises or in another cloud. They have manifests, Helm charts, operators and people trained on it. They want to move to AWS *without* rewriting all of that for ECS. **Amazon EKS** (Elastic Kubernetes Service) runs upstream Kubernetes for them. AWS describes it as *certified Kubernetes conformant*, so existing Kubernetes applications are compatible.

The catch is that a Kubernetes control plane is hard to run yourself. It needs a replicated, backed-up key-value store, several API servers, version upgrades and security patches. EKS takes that part off your hands.

## The mechanism: Kubernetes in five minutes

A Kubernetes **cluster** has two halves.

The **control plane** is the brain:

- **kube-apiserver**: the front door. `kubectl`, CI pipelines and every controller talk only to it.
- **etcd**: a distributed key-value store holding all cluster state, the *desired* state you declared and the *actual* state.
- **kube-scheduler**: picks a node for each new pod, based on resource requests and constraints.
- **controller manager**: loops that push actual state toward desired state, for example "keep 3 replicas".

**Nodes** do the work. Each runs a container runtime, the **kubelet** (an agent that keeps the node's pods healthy) and **kube-proxy** (network rules that route traffic to pods).

The objects you declare:

- **Pod**: the smallest deployable unit. One or more containers that share **one IP** and storage, usually an app plus optional sidecars.
- **Deployment**: "run N replicas of this pod template", with rolling updates. Roughly an ECS service.
- **Service**: a stable virtual IP and DNS name in front of a changing set of pods.
- **Ingress**: HTTP routing rules (host and path) into Services.
- **DaemonSet**: one pod on every node, for log and monitoring agents. Roughly an ECS DAEMON service.
- **Namespace**: a logical partition of a cluster, per team or environment.
- **PersistentVolume / PersistentVolumeClaim**: storage, provided through CSI drivers (EBS, EFS).

## What EKS manages, and what you still own

```mermaid
flowchart LR
    user["kubectl or CI"] --> ep["Cluster endpoint behind an NLB"]
    subgraph EKSVPC["EKS-managed VPC, run by AWS"]
      api["API servers, 2 or more AZs"]
      etcd["etcd"]
      api --- etcd
    end
    ep --> api
    subgraph YOURVPC["Your VPC, the data plane"]
      n1["Node in AZ a: kubelet, pods"]
      n2["Node in AZ b: kubelet, pods"]
    end
    api -->|"EKS-managed ENIs"| n1
    api --> n2
```

The control plane runs **in an EKS-managed VPC**, not as instances in your account. AWS's best-practices guide says EKS runs *a minimum of two API server nodes in distinct Availability Zones* (plus three etcd nodes across three AZs), replaces unhealthy control-plane nodes automatically, and fronts them with an NLB. The cluster endpoint can be public, private (reachable only from your VPC) or both.

![EKS API servers and etcd in two AZs reach worker nodes through EKS-owned ENIs](https://docs.aws.amazon.com/images/eks/latest/best-practices/images/reliability/eks-data-plane-connectivity.jpeg)
*Figure (simplified): the AWS-run control plane reaches your worker nodes through ENIs that EKS places in your subnets, and AWS runs three etcd nodes across three AZs. Source: [Amazon EKS Best Practices Guide: Control plane](https://docs.aws.amazon.com/eks/latest/best-practices/control-plane.html)*

You pay for this per cluster: **$0.10 per cluster-hour** under standard support. Each Kubernetes minor version gets **14 months** of standard support on EKS, then **12 months** of extended support at **$0.60 per cluster-hour**. Upgrading on time is therefore a cost decision as well as a security one. Prices are illustrative and can change.

You still own the **data plane**, the nodes, unless you hand them to AWS too:

| Option | Who runs the nodes | Notes |
|---|---|---|
| **Managed node groups** | AWS provisions EC2 nodes in an ASG and handles their lifecycle | You trigger AMI and Kubernetes-version updates, one click. GPUs, custom AMIs via launch template, Windows |
| **Self-managed nodes** | You | Supports everything, with *a lot more manual maintenance* |
| **Fargate** | AWS, one pod per isolated VM | Serverless pods. Limits below |
| **EKS Auto Mode** | AWS manages nodes too: instance choice, scaling, patching, load balancer and storage integration | Launched December 2024. No SSH, 21-day maximum node lifetime, a management fee on top of EC2 |
| **Hybrid Nodes** | You, on premises | AWS runs the control plane. Billed per vCPU-hour of attached nodes |

![Standard EKS cluster compared with an EKS Auto Mode cluster, showing which parts AWS manages](https://docs.aws.amazon.com/images/eks/latest/userguide/images/whatis.png)
*Figure: in a standard cluster you run the nodes and add-ons, and in Auto Mode AWS also manages the nodes and core capabilities. Source: [Amazon EKS User Guide: What is Amazon EKS](https://docs.aws.amazon.com/eks/latest/userguide/what-is-eks.html)*

### Kubernetes on premises: Hybrid Nodes, EKS Anywhere, EKS Distro

The deciding question is **who hosts the control plane**.

- **EKS Hybrid Nodes**: the control plane is a normal **AWS-hosted EKS control plane in a Region**, and your on-premises or edge servers join it as nodes. You need a **reliable connection** (Site-to-Site VPN or Direct Connect), so it is not a fit for disconnected or intermittently connected sites.
- **EKS Anywhere**: a **customer-managed** product. The **whole cluster, control plane included, runs in your data center or edge site** (VMware vSphere, bare metal, Nutanix, Apache CloudStack or AWS Snow), and you own cluster lifecycle and upgrades. It can run **air-gapped**. AWS support comes from an optional paid subscription.
- **EKS Distro** is the AWS build of the Kubernetes components that every EKS offering uses. You can self-manage clusters with it, and those deployments are not covered by AWS Support plans.

Older exam material answers "run Kubernetes on premises with AWS tooling" with **EKS Anywhere**. **As of 2026**, Hybrid Nodes (generally available December 2024) is the option when AWS should run the control plane, and EKS Anywhere remains the answer for air-gapped or disconnected sites. Do not confuse either with **ECS Anywhere**, which registers on-premises servers to ECS ([[aws-042-ecs-capacity-options|ECS capacity options]]).

## EKS on Fargate: the limits that get tested

Fargate on EKS isolates each pod in its own VM, which helps contain a container escape. The EKS docs list these limits:

- **DaemonSets aren't supported.** Run the agent as a sidecar container in each pod.
- **Privileged containers** and **GPUs** aren't supported.
- **EBS volumes can't be mounted.** EFS works.
- Pods run **only in private subnets**, with no direct route to an internet gateway. They reach AWS services through a NAT gateway or VPC endpoints.
- **EKS doesn't support Fargate Spot.** ECS does.
- **IMDS isn't available**, so pods get AWS credentials through IRSA.

## IAM for pods

Pods should not borrow the **node's IAM role**, for the same reason ECS tasks get task roles ([[aws-006-iam-roles-deep-dive|IAM roles]]). EKS has two ways to give a Kubernetes **service account** its own IAM role:

- **IRSA (IAM Roles for Service Accounts)**: you create an **IAM OIDC identity provider** for each cluster. The role's trust policy trusts that provider and that service account. It works on EC2 nodes **and Fargate**.
- **EKS Pod Identity**: an agent on each node plus an association between a role and a service account. The trust principal is `pods.eks.amazonaws.com`. AWS calls it *a simpler method* because it needs no OIDC provider, and the same role can be reused across clusters. It supports **Linux EC2 nodes only, not Fargate**.

## Networking and storage

- The **Amazon VPC CNI** plugin gives each pod a private IP **from your VPC**. Pods are first-class VPC citizens, and large clusters can run a subnet out of IPs, so size subnets generously.
- With the **AWS Load Balancer Controller**, an Ingress provisions an **ALB** (host and path routing), and a Service of type `LoadBalancer` can provision an **NLB**.
- Storage uses CSI drivers: **EBS** for single-AZ block storage attached to one node, **EFS** for shared storage across pods and AZs.

## ECS or EKS?

| | ECS | EKS |
|---|---|---|
| Control-plane fee | None | Per cluster-hour |
| Learning curve | Lowest, AWS-native | Kubernetes concepts, add-ons, and regular version upgrades |
| Portability | AWS (plus ECS Anywhere) | Same manifests and tools on any Kubernetes |
| Per-workload IAM | Task role | IRSA or Pod Identity |
| Serverless option | Fargate, including Fargate Spot | Fargate, no Spot, no DaemonSets, no EBS |

Choose **EKS** when the stem says "already using Kubernetes", "migrate Kubernetes workloads with minimal changes", "avoid lock-in" or "use the Kubernetes ecosystem". Choose **ECS** when it says "least operational overhead" or "no Kubernetes experience".

## Worked scenario: lifting a Kubernetes platform onto AWS

A company runs 40 microservices on a self-managed Kubernetes cluster on premises, deployed with Helm. It wants to move to AWS with minimal changes and stop operating etcd.

1. Create an EKS cluster with the API endpoint private only. AWS now runs the API servers and etcd across AZs.
2. Run stateless services on a **managed node group** spread over three AZs, or on Auto Mode if the team wants AWS to manage nodes too.
3. Keep the existing log DaemonSet. This rules out Fargate for those nodes, because Fargate does not run DaemonSets.
4. Give each service its own IAM role with **Pod Identity** on the EC2 nodes.
5. Install the AWS Load Balancer Controller so the existing Ingress objects provision ALBs.
6. Deploy the same Helm charts, changing only image registries and storage classes.

## Exam tips & traps

- **"Already runs Kubernetes, migrate with minimal changes"** → **EKS**. **"Containers, least overhead, no K8s skills"** → **ECS on Fargate**.
- **Classic wrong answer:** "the EKS control plane is free like ECS". It costs **$0.10 per cluster-hour** (**$0.60** on extended support).
- **"Is the control plane highly available?"** → yes, AWS runs **2+ API server nodes in distinct AZs**. Your nodes must still span AZs.
- **EKS Fargate:** no DaemonSets, no GPUs, no privileged containers, no EBS, no Fargate Spot, private subnets only.
- **"On-premises servers as nodes, AWS runs the control plane"** → **EKS Hybrid Nodes**. **"Whole Kubernetes cluster on premises, even air-gapped"** → **EKS Anywhere**. **"Containers on on-premises servers, but with ECS"** → ECS Anywhere.
- **"Pods need their own IAM permissions"** → **IRSA** or **Pod Identity**. On **Fargate**, only **IRSA** works.
- **"Shared storage across pods in several AZs"** → **EFS** CSI driver. EBS is single-AZ and cannot mount on Fargate.
- **"HTTP path-based routing into EKS services"** → **Ingress + AWS Load Balancer Controller → ALB**.
