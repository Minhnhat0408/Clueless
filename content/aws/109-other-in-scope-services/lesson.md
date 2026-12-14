---
id: aws-109-other-in-scope-services
domain: aws
title: "Other In-Scope Services: A Recognition Sweep"
order: 104
section: "Machine Learning"
sources:
  - https://docs.aws.amazon.com/lake-formation/latest/dg/what-is-lake-formation.html
  - https://docs.aws.amazon.com/data-exchange/latest/userguide/what-is.html
  - https://docs.aws.amazon.com/datapipeline/latest/DeveloperGuide/what-is-datapipeline.html
  - https://docs.aws.amazon.com/datapipeline/latest/DeveloperGuide/migration.html
  - https://docs.aws.amazon.com/serverlessrepo/latest/devguide/what-is-serverlessrepo.html
  - https://docs.aws.amazon.com/proton/latest/userguide/Welcome.html
  - https://docs.aws.amazon.com/proton/latest/userguide/proton-end-of-support.html
  - https://docs.aws.amazon.com/devicefarm/latest/developerguide/welcome.html
  - https://docs.aws.amazon.com/health/latest/ug/what-is-aws-health.html
  - https://docs.aws.amazon.com/health/latest/ug/aws-health-concepts-and-terms.html
  - https://docs.aws.amazon.com/grafana/latest/userguide/what-is-Amazon-Managed-Service-Grafana.html
  - https://docs.aws.amazon.com/prometheus/latest/userguide/what-is-Amazon-Managed-Service-Prometheus.html
  - https://docs.aws.amazon.com/wavelength/latest/developerguide/what-is-wavelength.html
  - https://anywhere.eks.amazonaws.com/docs/overview/
  - https://distro.eks.amazonaws.com/
  - https://docs.aws.amazon.com/license-manager/latest/userguide/license-manager.html
  - https://docs.aws.amazon.com/license-manager/latest/userguide/config-overview.html
  - https://docs.aws.amazon.com/license-manager/latest/userguide/license-rules.html
  - https://docs.aws.amazon.com/license-manager/latest/userguide/host-resource-groups.html
  - https://docs.aws.amazon.com/license-manager/latest/userguide/license-conversion.html
  - https://docs.aws.amazon.com/wellarchitected/latest/userguide/lenses.html
  - https://docs.aws.amazon.com/wellarchitected/latest/userguide/workloads.html
  - https://docs.aws.amazon.com/wellarchitected/latest/userguide/workloads-sharing.html
  - https://docs.aws.amazon.com/acm/latest/userguide/acm-overview.html
  - https://docs.aws.amazon.com/acm/latest/userguide/service-options.html
preQuestions:
  - "Your company must keep a per-core database licence compliant on EC2 and must stop anyone from launching more licensed instances than were purchased. Which AWS service can block the launch itself, and where do its limits attach: to the instance, the AMI or the account?"
  - "A stem says: 'a team wants to subscribe to a vendor's market dataset and receive updates in its own S3 bucket.' Which service does the stem point to: Glue, Lake Formation or Data Exchange?"
---
# Other In-Scope Services: A Recognition Sweep

The SAA-C03 exam guide lists a long tail of services that rarely get a full question. The pattern is always the same: a one-line stem describes a need, and you must recognize the service. This lesson gives each one a tight "what it is, which stem picks it" entry. **AWS License Manager** gets the longest treatment, because its mechanism is what exam stems test. Status notes ("As of 2026 …") matter: a closed or retired service can still appear as an answer.

```mermaid
flowchart TD
  q{"What does the stem need?"}
  q -->|"Buy or subscribe to third-party data"| adx["Data Exchange"]
  q -->|"Track and limit software licences"| lm["License Manager"]
  q -->|"Review a workload against best practices"| wat["Well-Architected Tool"]
  q -->|"Alerts about AWS events hitting my account"| hd["AWS Health"]
  q -->|"Test an app on real phones"| df["Device Farm"]
  q -->|"Prometheus metrics or Grafana dashboards"| pg["Managed Prometheus / Grafana"]
  q -->|"Kubernetes on premises"| eks["EKS Anywhere / Distro"]
  q -->|"Compute inside a 5G carrier network"| wl["Wavelength"]
  q -->|"Share or deploy a serverless app"| sar["Serverless Application Repository"]
```

## Data and application services

### AWS Lake Formation
Central, fine-grained governance (column, row and cell level) for data in an S3 data lake and the Glue Data Catalog. It is taught in [[aws-075-glue-appflow|Glue and AppFlow]], so there is no separate card here.

### AWS Data Exchange
A service for **finding, subscribing to and using third-party data**. A provider publishes a data product in AWS Marketplace, or sends a **data grant** directly to your account. Once you accept, you receive the data set, which can be **files**, an **API**, a **Redshift** data share, an **S3** share, or a Lake Formation data set (preview). Stems: "subscribe to a financial or weather dataset", "vendor supplies data that updates regularly", "no pipeline to build". Anyone, even without an AWS account, can use the publicly available **Open Data on AWS** sets.

### AWS Data Pipeline
A 2012-era web service that defines **data-driven workflows**: a pipeline definition schedules tasks, creates EC2 instances, and runs **Task Runner** to copy and transform data, for example exporting a DynamoDB table to S3. On the exam it is the answer for "schedule data movement and transformation between AWS services". **As of 2026**, it is **in maintenance mode** and **no longer available to new customers**: no new features or Region expansion. AWS suggests **Glue**, **Step Functions** or **Amazon MWAA** instead.

### AWS Serverless Application Repository
A catalog to **publish, discover and deploy serverless applications**, integrated with the Lambda console. You publish by uploading code and a **SAM template**; you share privately within your organization or publicly. Deployment is a few clicks from the console. Stem: "share a Lambda-based app with other accounts", "deploy a prebuilt serverless app from the console".

### AWS Proton
A platform-engineering service: administrators create **versioned service templates** (infrastructure as code plus CI/CD), and developers deploy from them in self-service. On the exam: "standardized templates for platform teams", "self-service deployment of containers and serverless apps". **As of 2026**, AWS Proton has reached end of support: it ended on **7 October 2026**, and the console and Proton resources are no longer accessible. Deployed infrastructure (the CloudFormation stacks) stays intact. AWS lists CloudFormation Git sync, CodePipeline/CodeBuild and others as alternatives.

### AWS Device Farm
**App testing on real, physical Android and iOS phones and tablets** (and web apps), either through a **remote session** in your browser or by running automated tests, including **Appium**, in a managed environment. Docs state it is available only in **us-west-2 (Oregon)**. Stem: "test the mobile app on many device models without buying devices".

## Observability and operations

### AWS Health Dashboard
Shows **AWS Health events**: **account-specific events** (scheduled maintenance or an issue affecting *your* resources) and **public events** (a service issue in a Region, relevant even if you don't use it). The dashboard needs no setup and is free, and all customers can receive Health events through **EventBridge** at no cost. Using the Health API needs a paid Business or higher support plan. Older material calls these views the *Personal Health Dashboard* (account-specific) and the *Service Health Dashboard* (public). Stem: "be notified when AWS retires the underlying host of my instance" → **AWS Health + EventBridge**. It is not CloudTrail (API calls) and not Config (resource state).

### Amazon Managed Service for Prometheus and Amazon Managed Grafana
**Prometheus** stores container metrics and is queried with **PromQL**. **Amazon Managed Service for Prometheus** is the serverless, Prometheus-compatible version for **EKS and self-managed Kubernetes**: it scales ingestion and storage, replicates data across **three AZs**, and keeps metrics **150 days** by default (up to **1,095 days**). **Amazon Managed Grafana** gives you managed **Grafana workspaces** for dashboards over many sources (CloudWatch, OpenSearch, X-Ray, Timestream, Prometheus). It signs users in with **SAML 2.0 or IAM Identity Center** and is priced per active user. Together: "Kubernetes metrics and dashboards with no servers to run".

### AWS Well-Architected Tool
A console tool to **measure a workload against AWS best practices**. You define a **workload**, answer the Framework **lens** questions (a lens is a question set; the Framework lens is applied by default, other AWS or **custom lenses** can be added, five at a time up to 20 per workload), and the tool flags **high risk** and **medium risk issues** with an improvement plan. A **milestone** records the state at a point in time to show progress. Workloads can be shared with other accounts, users, an organization or OUs, but only within the same Region. Stem: "review the architecture against best practices and track improvements".

## Hybrid and edge

### AWS Wavelength
**AWS compute and storage inside telecom carriers' 5G networks**, so mobile devices reach your app over the carrier network with very low latency. You extend a VPC into a **Wavelength Zone**, create a **Wavelength subnet**, and route traffic through a **carrier gateway**. It is tied to a parent Region. Stem: "ultra-low latency to mobile devices over 5G". Not a Local Zone (a metro-area extension, see [[aws-001-shared-responsibility-global-infrastructure|global infrastructure]]).

### Amazon EKS Anywhere and EKS Distro
**EKS Distro** is the Kubernetes distribution Amazon EKS itself runs, available to install and manage yourself anywhere: it is the software, with no cluster tooling of its own. **EKS Anywhere** is open-source, **user-managed** software for creating and operating Kubernetes clusters on **your** infrastructure (vSphere, bare metal, Nutanix, Snow), including **air-gapped** sites, built on EKS Distro and free, with optional paid support. You run the control plane. When you have reliable connectivity to a Region and want AWS to run the control plane, use the EKS Hybrid Nodes or EKS on Outposts options from [[aws-044-kubernetes-eks|the EKS lesson]]. Stem: "run the same Kubernetes distribution on premises, possibly disconnected".

## AWS License Manager

### The problem
A vendor licence is counted by **vCPUs, physical cores, sockets or machines**, and an audit asks how many you used. On AWS anyone with launch rights can start another instance. Counting by hand does not scale across accounts and Regions.

### The mechanism
**License Manager** tracks licence consumption and enforces limits. You create a **self-managed license** (formerly "license configuration") with:

- a **counting type**: vCPUs, cores, sockets or instances, and the number of licences you own;
- optional **rules**, such as **minimum/maximum vCPUs**, **tenancy** (core or socket licences **require Dedicated Hosts**, see [[aws-035-ec2-purchase-options-part-2|EC2 purchase options, part 2]]), **license affinity to host** (1 to 180 days) and **include stopped instances**;
- a **hard limit** or a **soft limit**: at a **hard limit**, License Manager **blocks further instance launches**; at a **soft limit**, it only **notifies** you.

You attach the licence to launches by **associating it with an AMI** (every launch from that AMI is tracked), or by naming it in an **EC2 launch template** or **CloudFormation template**. Tracking runs from launch until termination. By default a **stopped** instance releases its licence, unless you set **include stopped instances** because your contract counts them. If you copy a licensed AMI to another Region, License Manager **blocks all launches** from the copy, because it does not support cross-Region tracking.

For **Dedicated Hosts**, a **host resource group** lets License Manager allocate, release and recover hosts for you, and launch instances onto them. **License type conversion** switches instances between **license included** and **BYOL** without redeploying. With **Systems Manager**, it can inventory **on-premises** servers, and it integrates with **Organizations** for multi-account views and with **RDS for Oracle and Db2** vCPU-based BYOL. It also governs licences bought from Marketplace or Data Exchange.

AWS does **not** take part in vendor audits: you are responsible for putting the correct rules in. Stem: "enforce a licence limit", "prevent over-deployment of licensed software", "track BYOL usage across accounts".

## AWS Certificate Manager in one paragraph
ACM issues and renews **public** TLS certificates (free, whether used with integrated services, exported or issued through ACME) and **private** ones via **AWS Private CA** (a separate service whose CA you must have first). Renewal is automatic for DNS-validated certificates in use by an integrated service (ELB, CloudFront, API Gateway and others). Certificates are **regional**, and certificates for **CloudFront** must be in **us-east-1**. For renewal conditions and the 2025+ exportable certificates, see [[aws-078-acm-cloudfront-tls|ACM and CloudFront TLS]].

## Exam tips & traps

- **Stem keywords**: "third-party dataset" → Data Exchange. "Limit or track licences, BYOL" → **License Manager**. "5G, mobile, ultra-low latency" → **Wavelength**. "Real phones" → **Device Farm**. "Maintenance or events affecting my account" → **AWS Health**. "Prometheus" / "Grafana" → the managed versions.
- **Status as of 2026**: Data Pipeline is in maintenance mode and closed to new customers. **Proton support ended on 7 October 2026**. Both can still be exam answers, but a "new project" stem points to Glue, Step Functions or CloudFormation Git sync.
- **Classic wrong answers**: Config or Budgets to *block* a licensed launch (only License Manager hard limits block it); CloudTrail for "events affecting my account" (that is Health); Local Zones for 5G carrier latency.
- **EKS Anywhere is user-managed**: AWS does not run its control plane. EKS Hybrid Nodes and Outposts are the AWS-managed-control-plane options.
- **Numbers**: Managed Prometheus keeps **150 days** by default, up to 1,095. License affinity is **1 to 180 days**. Well-Architected lenses: **5 at a time, 20 per workload**.
