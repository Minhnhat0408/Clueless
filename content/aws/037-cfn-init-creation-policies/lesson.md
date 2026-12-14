---
id: aws-037-cfn-init-creation-policies
domain: aws
title: "cfn-init & CloudFormation Creation Policies"
order: 37
section: "Elastic Compute Cloud (EC2)"
sources:
  - https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/cfn-helper-scripts-reference.html
  - https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/cfn-init.html
  - https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-init.html
  - https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/cfn-signal.html
  - https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-attribute-creationpolicy.html
  - https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/cfn-hup.html
  - https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-attribute-updatepolicy.html
  - https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/using-cfn-waitcondition.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/user-data.html
preQuestions:
  - "A CloudFormation stack launches an EC2 instance whose user data installs a web server. The install fails halfway. Does the stack end in CREATE_COMPLETE or roll back?"
  - "You change the package list in a running instance's CloudFormation metadata and update the stack. Does the running instance install the new package?"
---
# cfn-init & CloudFormation Creation Policies

## The problem: CloudFormation cannot see inside the instance

[[aws-103-cloudformation|CloudFormation]] creates resources from a template. For an `AWS::EC2::Instance`, its job ends when EC2 reports that the instance has been created. Whatever happens inside the operating system afterwards is invisible to it.

The usual way to configure an instance at launch is **user data**: a script that cloud-init runs as root at first boot (see [[aws-031-connecting-to-ec2-imds|Connecting to EC2 & IMDS]]). User data has two weaknesses inside CloudFormation:

1. **It is procedural and runs once.** It lists *commands*, not a desired end state. By default it runs only during the first boot cycle, so a later stack update does not re-run it.
2. **Nobody reports the result.** If the script fails halfway, the instance resource is still `CREATE_COMPLETE`, and the stack reports success while the application is broken.

This answers the first pre-question. Without extra work, the stack ends in **CREATE_COMPLETE**. CloudFormation never learned that the install failed.

Two tools fix these weaknesses. **`cfn-init`** replaces the command list with a declared state. **`cfn-signal` plus a `CreationPolicy`** makes CloudFormation wait for a verdict from inside the instance.

## The helper scripts

CloudFormation ships four **helper scripts**, Python tools in the `aws-cfn-bootstrap` package:

| Script | Job |
|---|---|
| `cfn-init` | Reads the resource's metadata and applies it: packages, files, services |
| `cfn-signal` | Sends SUCCESS or FAILURE for a resource to CloudFormation |
| `cfn-get-metadata` | Prints the resource's metadata |
| `cfn-hup` | A daemon that watches the metadata for changes and re-runs actions |

They are preinstalled on Amazon Linux AMIs that include the bootstrap scripts, in `/opt/aws/bin`, but not on optimised AMIs such as the ECS-optimised image. AWS's own examples run `yum install -y aws-cfn-bootstrap` in user data to get the latest version. **Nothing runs them automatically.** You call them from user data.

## The mechanism: desired state, then a signal

### cfn-init reads `AWS::CloudFormation::Init`

You describe the instance's desired state in the resource's `Metadata` section, under the key `AWS::CloudFormation::Init`. It is organised into **config keys**:

- `packages`, `groups`, `users`, `sources`, `files`, `commands`, `services`.

`cfn-init` fetches this metadata from CloudFormation and processes the keys **in that fixed order**: packages, groups, users, sources, files, commands, then services. `commands` run in **alphabetical order by name**. For a different order, split the work into several config keys and list them in a **configSet**, a named, ordered list of config keys. You choose one with `cfn-init -c <name>`.

Because it describes an end state ("httpd is installed and running"), the same metadata can be applied again safely, which is what makes updates possible.

### cfn-signal and the CreationPolicy

A **`CreationPolicy`** is a resource *attribute*, written beside `Properties`. It tells CloudFormation: keep this resource in `CREATE_IN_PROGRESS` until you receive **`Count` success signals** within **`Timeout`**.

- `Count` defaults to **1**.
- `Timeout` is an ISO 8601 duration, such as `PT15M`. The default is **`PT5M`** (5 minutes), and the maximum is **12 hours**. The timer starts after CloudFormation has stabilised the resource.
- For an Auto Scaling group, `MinSuccessfulInstancesPercent` (default 100) sets the share of instances that must report success.
- Only four resource types support it: `AWS::EC2::Instance`, `AWS::AutoScaling::AutoScalingGroup`, `AWS::CloudFormation::WaitCondition` and `AWS::AppStream::Fleet`.

`cfn-signal -e $?` sends the exit code of the previous command. Zero means SUCCESS, anything else means FAILURE.

```mermaid
sequenceDiagram
    participant CFN as CloudFormation
    participant EC2 as EC2 instance
    CFN->>EC2: Launch instance, resource stays CREATE_IN_PROGRESS
    EC2->>EC2: User data runs cfn-init
    EC2->>CFN: cfn-init fetches the Init metadata
    EC2->>EC2: Install packages, write files, start services
    EC2->>CFN: cfn-signal with the exit code of cfn-init
    alt Count success signals before Timeout
        CFN->>CFN: CREATE_COMPLETE, the stack continues
    else Failure signal or timeout
        CFN->>CFN: CREATE_FAILED, the stack rolls back
    end
```

A **failure signal or a timeout** fails the resource and **rolls the stack back**. A timeout that is too short causes a rollback even when the install was fine, just slow.

**Credentials.** By default the helper scripts need no credentials. CloudFormation checks that the instance belongs to the stack and limits the call to that stack. If you do pass a role, `cfn-signal` needs `cloudformation:SignalResource`, and the other scripts need `cloudformation:DescribeStackResource`. Either way, the instance must be able to **reach the CloudFormation endpoint**, through a NAT gateway or an interface VPC endpoint in a private subnet.

## Consequences and related tools

**Updates need `cfn-hup`.** This answers the second pre-question: no. `cfn-init` ran once, at boot. To apply metadata changes to *running* instances, run the **`cfn-hup`** daemon. It checks the metadata every **15 minutes** by default (the `interval` setting) and runs a hook, usually `cfn-init` again, when the metadata changes.

**Creation vs update.** A `CreationPolicy` applies only when the resource is *created*. For a rolling replacement of an Auto Scaling group's instances, use an **`UpdatePolicy`** with `AutoScalingRollingUpdate` and `WaitOnResourceSignals: true`.

**Wait conditions.** The older mechanism is a `WaitCondition` resource plus a `WaitConditionHandle`, which provides a presigned S3 URL to signal. Its timeout is also capped at 43,200 seconds (12 hours). AWS recommends a **CreationPolicy for EC2 and Auto Scaling**. Wait conditions remain useful for signals from outside the stack.

## When to use it, and when not

- **Use it** when a stack must not continue, for example creating DNS records or a load balancer target, until the software on an instance actually works.
- **Consider a baked AMI** (see [[aws-033-amis|AMIs]]) when bootstrapping takes too long. You can still signal from user data after a short start-up check.
- **Not for fleet operations.** Patching, or running commands across hundreds of existing instances, belongs to Systems Manager, not helper scripts.

## Worked scenario: a web server that must really be up

```yaml
WebServer:
  Type: AWS::EC2::Instance
  Metadata:
    AWS::CloudFormation::Init:
      config:
        packages: { yum: { httpd: [] } }
        files:
          /var/www/html/index.html: { content: "hello" }
        services:
          sysvinit: { httpd: { enabled: "true", ensureRunning: "true" } }
  Properties:
    ImageId: !Ref LatestAmiId
    InstanceType: t3.micro
    UserData:
      Fn::Base64: !Sub |
        #!/bin/bash -x
        yum install -y aws-cfn-bootstrap
        /opt/aws/bin/cfn-init -v --stack ${AWS::StackName} --resource WebServer --region ${AWS::Region}
        /opt/aws/bin/cfn-signal -e $? --stack ${AWS::StackName} --resource WebServer --region ${AWS::Region}
  CreationPolicy:
    ResourceSignal:
      Count: 1
      Timeout: PT15M
```

What happens (illustrative):

- **httpd installs and starts.** `cfn-init` exits 0, `cfn-signal` sends SUCCESS, and `WebServer` becomes `CREATE_COMPLETE`.
- **The package repository is unreachable.** `cfn-init` exits non-zero, `cfn-signal` sends FAILURE, and the stack rolls back with a clear event.
- **The instance has no route to CloudFormation.** No signal arrives, and after 15 minutes the timeout fails the resource.

Always pass `--region`. Without it, `cfn-signal` uses its default endpoint, `us-east-1`.

## Exam tips & traps

- **Stem keywords**: "the stack reports complete before the application is installed", "roll back if the software installation fails" point to a **CreationPolicy plus `cfn-signal`**. "Declaratively install packages and configure services from the template" points to **`AWS::CloudFormation::Init` plus `cfn-init`**. "Apply metadata changes to running instances" points to **`cfn-hup`**.
- **Classic wrong answer**: "a WaitCondition for an EC2 instance". AWS recommends a CreationPolicy for EC2 and Auto Scaling.
- **Numbers**: the Timeout defaults to **5 minutes**, with a maximum of **12 hours**. Count defaults to **1**. `cfn-hup` polls every **15 minutes**.
- The helper scripts are preinstalled on Amazon Linux but **never run automatically**. Call them from user data.
- **A CreationPolicy works at creation only.** For ASG rolling updates, use an UpdatePolicy with `WaitOnResourceSignals`.
- For broad configuration management across a fleet, the answer is usually **Systems Manager**, not helper scripts.
