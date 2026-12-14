---
id: aws-103-cloudformation
domain: aws
title: "CloudFormation: Exam Essentials"
order: 103
section: "Infrastructure as Code (CloudFormation)"
sources:
  - https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/Welcome.html
  - https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/template-anatomy.html
  - https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/cloudformation-limits.html
  - https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/stack-failure-options.html
  - https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/using-cfn-updating-stacks-changesets.html
  - https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/using-cfn-stack-drift.html
  - https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-attribute-deletionpolicy.html
  - https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-attribute-updatereplacepolicy.html
  - https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-rds-dbinstance.html
  - https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/protect-stack-resources.html
  - https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/using-cfn-protect-stacks.html
  - https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/using-cfn-stack-exports.html
  - https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/using-cfn-nested-stacks.html
  - https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/dynamic-references.html
  - https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/using-iam-servicerole.html
  - https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/what-is-cfnstacksets.html
  - https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/stacksets-concepts.html
  - https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/stacksets-orgs-manage-auto-deployment.html
  - https://docs.aws.amazon.com/servicecatalog/latest/adminguide/introduction.html
  - https://docs.aws.amazon.com/servicecatalog/latest/adminguide/constraints-launch.html
  - https://aws.amazon.com/cloudformation/pricing/
preQuestions:
  - "A stack holds an S3 bucket with customer uploads and an RDS instance, and neither resource sets any special attribute. Someone deletes the stack. What happens to the bucket and to the database?"
  - "You change one property of a production RDS instance in a template and update the stack. Could that update create a brand-new database and delete the old one? How would you find out before it happens?"
---
# CloudFormation: Exam Essentials

## The problem: infrastructure that has to be identical, repeatedly

Building a VPC, load balancer, Auto Scaling group and database by clicking in the console works once. It fails when you need the **same thing again**: in a second Region for DR, in 40 accounts for a baseline, or in dev, test and prod. Hand-built copies **drift** apart, nobody can review a click, and nobody can tear down exactly what was built.

**AWS CloudFormation** is AWS's **infrastructure as code** service. You describe resources in a **template** (YAML or JSON), and CloudFormation creates, updates and deletes them **as one unit, a stack**. SAA-C03 lists CloudFormation and Service Catalog as in scope, but asks about **what feature solves which operational problem**, not template syntax. This lesson stays at that level. The bootstrapping of EC2 instances (`cfn-init`, `cfn-signal`, creation policies) is covered in [[aws-037-cfn-init-creation-policies|cfn-init & creation policies]].

## The mechanism

### Template → stack → resources

- A **template** has optional sections (Parameters, Mappings, Conditions, Outputs) and one **required** section, **Resources**. A template can declare up to **500 resources**.
- A **stack** is one deployment of a template. Each resource has a **logical ID**, its name in the template (`WebServer`), and a **physical ID**, the real resource (`i-0abc…`).
- CloudFormation works out the **dependency order**, for example the VPC before the subnet before the instance.
- **On failure it rolls back** to the last known good state by default. While debugging, the **preserve successfully provisioned resources** option keeps what worked and leaves the failed resource for the next update.
- **Permissions:** by default CloudFormation acts with **your** credentials. With a **service role**, it uses that role instead, so a user can deploy a stack without holding every underlying permission. Note that the role can't be removed from the stack afterwards.
- **Cost:** there is **no additional charge** for `AWS::*` resource types. You pay for the resources themselves.

```mermaid
flowchart LR
  T["Template in Git or S3"] --> CS["Change set: preview of add, modify, replace, delete"]
  CS -->|"execute"| S["Stack"]
  S --> R1["VPC, subnets"]
  S --> R2["ALB, ASG"]
  S --> R3["RDS with DeletionPolicy Snapshot"]
  M["Manual console edit"] -.->|"drift detection reports it"| R2
  T --> SS["StackSet"] --> A1["Account A, eu-west-1"]
  SS --> A2["Account B, us-east-1"]
```

### Updates: modify or replace

When you change a property, CloudFormation either **updates the resource in place** or **replaces it**: it creates a new physical resource, switches references to it, then deletes the old one. Which one happens depends on the property. For example, changing an RDS instance's identifier means replacement, which is a new, empty database. That answers the second pre-question: yes, it can.

![Four steps of a change set: create, view, optionally create more, then execute to update the stack](https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/images/update-stack-changesets-diagram.png)
*Figure: the change set workflow for updating a stack. Source: [CloudFormation guide: Update CloudFormation stacks using change sets](https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/using-cfn-updating-stacks-changesets.html)*

- **Change sets** are how you find out first. You submit the new template, and CloudFormation lists every resource it would **add, modify, replace or remove**. Nothing changes until you **execute** the change set.
- A **stack policy** is a JSON document that **denies update actions** on chosen resources, such as `Update:Replace` on the production database. Once a stack policy is set, every resource is protected by default unless the policy allows it.
- **Drift detection** compares the live resources with the template and reports `DRIFTED` or `IN_SYNC`. It **only reports**: it fixes nothing.
  - It checks only properties set explicitly in the template.
  - Resource types that don't support it show `NOT_CHECKED`.
  - For continuous, rule-based checks, use AWS Config.

### Deletion: what survives

The default for a resource with no `DeletionPolicy` is **`Delete`**, with one important exception: RDS DB clusters, and RDS DB instances that aren't part of a cluster, default to **`Snapshot`**. That answers the first pre-question:

- the **RDS instance** is deleted, but a **final snapshot** is kept;
- the **S3 bucket deletion fails** if it still contains objects, because CloudFormation can't delete a non-empty bucket;
- set **`Retain`** if the bucket must outlive the stack.

| Attribute or setting | Protects against |
|---|---|
| `DeletionPolicy: Retain` | stack deletion, or removing the resource from the template: the resource is kept |
| `DeletionPolicy: Snapshot` | stack deletion: a snapshot is taken first (EBS volumes, RDS, ElastiCache, Redshift, Neptune, DocumentDB) |
| `UpdateReplacePolicy` | a **replacement** during an update: keep or snapshot the old physical resource. DeletionPolicy doesn't cover this case |
| **Termination protection** | anyone deleting the whole stack |
| **Stack policy** | updates to the protected resources |

### Many stacks working together

- **Nested stacks.** A parent template includes child stacks (`AWS::CloudFormation::Stack`) to reuse a standard component, such as a VPC module.
- **Cross-stack references.** A network stack **exports** an output (a VPC ID), and app stacks read it with `Fn::ImportValue`.
  - This works **within one account and Region**.
  - You can't delete the exporting stack, or change the exported value, while any stack imports it.
  - **As of 2026**, the docs also describe `Fn::GetStackOutput`. It needs no export and works **across accounts and Regions**, but it is a weak reference: nothing stops the referenced stack from being deleted. On the exam, "share outputs between stacks" still means **Export/ImportValue**.
- **StackSets.** One template is deployed as **stack instances** to many **accounts and Regions** in one operation, from an administrator account.
  - With **self-managed** permissions you create the IAM roles yourself.
  - With **service-managed** permissions, linked to AWS Organizations, StackSets creates the roles and can **automatically deploy to accounts added to an OU** later.
- **Dynamic references** pull secrets at deploy time instead of storing them in the template: `{{resolve:ssm:…}}`, `{{resolve:ssm-secure:…}}` and `{{resolve:secretsmanager:…}}` ([[aws-039-ssm-parameter-store|Parameter Store]]).

### AWS Service Catalog

Service Catalog puts a self-service front end on CloudFormation.

- **Products** are templates.
- **Portfolios** group products and are shared with users, groups or accounts.
- A **launch constraint** names an IAM role that Service Catalog assumes when a user launches the product. The end user therefore needs **no permissions on CloudFormation or the underlying services**, only on the catalog.

## When to use which

- **Recreate an environment in another Region or account, quickly and identically:** a template, and StackSets for many targets.
- **Baseline every account in an organization, including future ones:** StackSets with service-managed permissions and automatic deployment. For a fully governed landing zone with account vending, look at [[aws-009-control-tower|Control Tower]] instead.
- **Let developers launch only approved architectures without admin rights:** Service Catalog.
- **Don't** reach for nested stacks to deploy across accounts. Nested stacks are about reuse inside one stack's deployment.

## Worked scenario: a safe database change

A team must change the prod RDS instance class and wants to be sure nothing gets replaced. The template already protects the database:

```yaml
Resources:
  OrdersDb:
    Type: AWS::RDS::DBInstance
    DeletionPolicy: Snapshot
    UpdateReplacePolicy: Snapshot
    Properties:
      DBInstanceClass: db.r6g.large   # was db.r6g.xlarge
      Engine: postgres
```

```bash
aws cloudformation create-change-set --stack-name orders \
  --change-set-name resize-db --template-body file://orders.yaml
aws cloudformation describe-change-set --stack-name orders --change-set-name resize-db \
  --query "Changes[].ResourceChange.[LogicalResourceId,Action,Replacement]"
```

Illustrative output: `[["OrdersDb","Modify","False"]]`. `Replacement` is `False`, so the instance is modified in place, and the team runs `execute-change-set`. If it had said `True`, `UpdateReplacePolicy: Snapshot` would at least keep a snapshot of the old database. A stack policy denying `Update:Replace` on `OrdersDb` would block the update outright.

## Exam tips & traps

- **"Deploy the same infrastructure repeatedly / to another Region for DR / consistently across environments"** → **CloudFormation**. Across **many accounts or Regions in one operation** → **StackSets**. New accounts covered automatically → service-managed permissions with **automatic deployment**.
- **"Keep the bucket or database when the stack is deleted"** → **`DeletionPolicy: Retain`** (or `Snapshot`). RDS defaults to Snapshot. Others default to Delete.
- **"See what an update will replace before applying it"** → **change set**. **"Detect manual changes"** → **drift detection**, which reports but doesn't fix.
- **"Prevent accidental stack deletion"** → **termination protection**. **"Prevent updates to the prod database"** → **stack policy**.
- **"No passwords in templates"** → **dynamic references** to Secrets Manager or SSM SecureString.
- **"Users provision approved stacks without broad IAM permissions"** → **Service Catalog** with a launch constraint.
- Traps: `Fn::ImportValue` is **same account and Region**. Nested stacks don't span accounts. CloudFormation itself costs **nothing** for AWS resource types.
