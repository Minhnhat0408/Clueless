---
id: aws-031-connecting-to-ec2-imds
domain: aws
title: "Connecting to EC2, User Data & Instance Metadata (IMDS)"
order: 31
section: "Elastic Compute Cloud (EC2)"
sources:
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ec2-key-pairs.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/create-key-pairs.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/connect-linux-inst-eic.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ec2-instance-connect-prerequisites.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/connect-using-eice.html
  - https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager-prerequisites.html
  - https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/TroubleshootingInstancesConnecting.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/replacing-key-pair.html
  - https://docs.aws.amazon.com/systems-manager/latest/userguide/setup-create-vpc.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/user-data.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/configuring-instance-metadata-service.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/instancedata-data-retrieval.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/configuring-instance-metadata-options.html
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/configuring-IMDS-new-instances.html
preQuestions:
  - "Instances in a private subnet have no public IP, no bastion host and a security group with zero inbound rules. Can an administrator still get a shell on them? If yes, which direction does the connection start in?"
  - "A web app on EC2 has a bug that lets an attacker make the server fetch any URL they choose. What could the attacker steal by pointing it at http://169.254.169.254, and what single setting blocks the simple version of that attack?"
---
# Connecting to EC2, User Data & Instance Metadata (IMDS)

## The problem

A new instance is a blank machine in a data centre you will never see. Three questions follow:

1. **How do you get a shell on it**, without leaving port 22 open to the world or handing out long-lived keys?
2. **How do you configure it automatically** at launch, so that 50 instances in an Auto Scaling group come up identical?
3. **How does software on the instance learn about itself**: its instance ID, its AZ, its public IP and, above all, its IAM role credentials?

The answers are **four connection methods**, **user data** and the **Instance Metadata Service (IMDS)**.

## Getting a shell: four methods

**1. SSH (or RDP) with a key pair.** A **key pair** is a public key that AWS stores and a private key that you download **once**. AWS keeps no copy of the private key, so if you lose it AWS can't give it back.

- At first boot, the public key is written into the default user's `~/.ssh/authorized_keys`. Your SSH client then proves it holds the private key, and no password crosses the network.
- On Windows, the private key instead **decrypts the generated Administrator password** that you use for RDP.
- Key types are **RSA** and **ED25519**. ED25519 is **not supported on Windows**.
- You can have up to **5,000 key pairs per Region**, and key pairs are Regional.
- This method needs a network path, usually a public IP, plus an inbound rule for **22** (SSH) or **3389** (RDP). Revoking one person means removing their key from every instance.
- **Lost the private key?** Nobody can recover it, but you can **replace the public key** on the instance. The documented route for an **EBS-backed** instance: stop it, detach its root volume, attach that volume to a temporary instance in the same AZ, add a new public key to `~/.ssh/authorized_keys` on it, move the volume back and start the instance. If you can still get a shell another way, such as Session Manager, just edit `authorized_keys` directly. An **instance-store root** instance can't use the volume swap, because it has no detachable root volume.

**2. EC2 Instance Connect.** You call an API, authorised by **IAM**, that **pushes a temporary SSH public key** into the instance metadata. The key stays there for **60 seconds**. sshd on the instance reads it through a helper, so you need no long-lived key on disk.

- The instance must be reachable. Over the internet, that means a **public IPv4 or IPv6 address**.
- It is for **Linux** instances over SSH. For RDP to Windows, use the Instance Connect **Endpoint** below, or Session Manager.
- For browser connections from the console, the security group must allow port 22 from the AWS-managed prefix list `com.amazonaws.<region>.ec2-instance-connect`.

**3. EC2 Instance Connect Endpoint.** You create an endpoint **inside your VPC**, and it opens a **private tunnel** to instances that have **no public IP**. It supports SSH and **RDP**, and IAM controls who may open a tunnel (including an optional maximum tunnel duration). The instance's security group allows SSH or RDP **from the endpoint**. In short, this replaces a bastion host (see [[aws-021-igw-routing-bastion|bastion hosts]]).

**4. Systems Manager Session Manager.** The **SSM Agent** on the instance **dials out** over HTTPS (**443**) to three endpoints: `ssm`, `ssmmessages` and `ec2messages`. Your shell rides that outbound channel. (As of 2026, SSM Agent 3.3.40.0 and later uses `ssmmessages` instead of `ec2messages` when it is available, but the docs still list all three endpoints, and so does the exam answer.)

- **No inbound rule at all.** You need no port 22, no bastion and no keys.
- The instance needs an IAM role with Systems Manager permissions, typically `AmazonSSMManagedInstanceCore`.
- In a subnet with no internet route, create **interface VPC endpoints** for those three services (see [[aws-082-vpc-endpoints|VPC endpoints]]).
- It works on **Windows, Linux and macOS**, and on **non-EC2 managed nodes** such as on-premises servers and VMs in a hybrid setup, once they are registered with Systems Manager.
- **Session activity can be logged**: the session output can go to an **S3 bucket** and/or a **CloudWatch Logs** log group (optionally KMS-encrypted), and the API calls are in CloudTrail. Sessions tunnelled over **port forwarding or SSH** are not logged this way, because SSH encrypts the data inside the tunnel.

```mermaid
flowchart LR
    subgraph VPC["Private subnet, no inbound rules"]
      I["EC2 instance + SSM Agent"]
    end
    I -->|"outbound HTTPS 443"| E["ssm, ssmmessages, ec2messages<br/>via NAT or VPC endpoints"]
    A["Admin with IAM permission"] -->|"start-session"| E
    E -->|"shell over the agent's channel"| A
```

The direction is the key insight. With Session Manager the instance **starts** the connection, so nothing needs to be allowed **in**.

## User data: bootstrapping at launch

**User data** is a script or a set of cloud-init directives passed at launch. By default it runs **once, at first boot, as root**.

```bash
#!/bin/bash
dnf install -y nginx
systemctl enable --now nginx
aws s3 cp s3://cfg-bucket/site.conf /etc/nginx/conf.d/   # needs an instance role
```

Rules from the docs:

- **Size.** It is limited to **16 KB in raw form, before base64 encoding**. The console and the CLI do the encoding for you.
- **Root.** It runs as root, so don't use `sudo` in it. It is not interactive, so pass `-y`.
- **First boot only.** If you stop the instance, edit its user data and start it again, the new script **does not run** unless you configure it to run on every boot. You can **only edit user data while the instance is stopped**.
- **Not part of an AMI.** User data is an instance attribute, so an AMI made from the instance doesn't include it.
- **Not secret.** Anything on the instance can read it back from IMDS at `/latest/user-data`. Never put passwords or access keys in it. Use an **instance role** (see [[aws-006-iam-roles-deep-dive|IAM roles]]) and a secrets store.

**Bootstrapping vs baking.** User data is flexible, but every launch repeats the slow installs. A **custom AMI** with the software already installed boots ready to serve (see [[aws-033-amis|AMIs]]). The usual compromise is to bake the slow, stable parts into the AMI and keep user data for the last few environment-specific steps.

## IMDS: how the instance learns about itself

IMDS is an HTTP endpoint at the **link-local** address **`169.254.169.254`**. It can be reached **only from inside the instance**. Under `/latest/meta-data/` it serves:

- the instance ID, type and AMI ID;
- the AZ, under `placement/`;
- the private and public IPv4 addresses (`public-ipv4`). The OS itself only knows the private IP;
- the network interfaces and the public keys;
- **`iam/security-credentials/<role-name>`**: the **temporary credentials** of the instance's role. The AWS SDKs read them from here automatically.

That last path is why IMDS matters for security. Picture a web app with a **server-side request forgery (SSRF)** bug: the attacker can make the server send any request they choose. With **IMDSv1**, a plain `GET` to that path returns the role's keys.

**IMDSv2** turns IMDS into a session:

```mermaid
sequenceDiagram
    participant App as App on the instance
    participant IMDS as IMDS at 169.254.169.254
    App->>IMDS: PUT /latest/api/token with a TTL header up to 21600 s
    IMDS-->>App: session token
    App->>IMDS: GET meta-data path with X-aws-ec2-metadata-token header
    IMDS-->>App: metadata or role credentials
    Note over App,IMDS: no valid token means the request is refused when v2 is required
```

Why this defeats most SSRF:

- A typical SSRF primitive can only make **GET** requests. It can't send a **PUT** with a custom header.
- **PUT requests that carry `X-Forwarded-For` are rejected**. That header usually means the request came through a proxy.
- The token response has an IP **hop limit**, which defaults to **1**, so it can't travel beyond the instance. Containers on EC2 add a network hop, so for them AWS recommends **hop limit 2**.

The token lives at most **6 hours (21,600 s)**. The hop limit can be set from 1 to 64.

**Who decides v1 or v2?** The setting has an order of precedence:

1. the launch parameters or launch template;
2. the account-level default for the Region;
3. the AMI's setting (`imds-support = v2.0` means IMDSv2 only, with hop limit 2).

You can also turn IMDS off entirely, but anything that relies on it, such as the SDK credential lookup, then breaks.

**On the exam**, the docs' baseline still holds: by default an instance accepts **either IMDSv1 or IMDSv2**, and the fix for SSRF credential theft is to **require IMDSv2** (`HttpTokens=required`). **As of 2026**, you can also set an account-level default with **IMDSv2 enforcement** (`HttpTokensEnforced`), which makes any launch that would allow IMDSv1 **fail**. You can also enforce IMDSv2 with IAM or SCP conditions.

## Worked scenario: locking down a fleet

A company runs web instances in private subnets. Admins currently reach them through a bastion host with a shared key.

1. **Remove the bastion and the shared key.** Attach `AmazonSSMManagedInstanceCore` to the instance role and add VPC endpoints for `ssm`, `ssmmessages` and `ec2messages`. Admins use `aws ssm start-session --target i-0abc…`, and access is controlled and audited through IAM.
2. **Make new instances boot ready.** Bake nginx and the agents into a golden AMI. User data now only pulls environment config from S3, through the role.
3. **Protect the role credentials.** Set the launch template's metadata options to `HttpTokens=required` and `HttpPutResponseHopLimit=1`, and add an SCP that denies `ec2:RunInstances` unless `ec2:MetadataHttpTokens` is `required`.

## Exam tips & traps

- **Stem keywords:**
  - "no inbound ports, no bastion, no SSH keys, audit sessions" → **Session Manager**;
  - "SSH or RDP to an instance with no public IP, without a bastion" → **EC2 Instance Connect Endpoint**;
  - "IAM-controlled, short-lived SSH access" → **EC2 Instance Connect**.
- **"Lost the .pem file"** → AWS can't resend it. **Replace the public key** on the instance, through an existing Session Manager shell or by swapping the root volume to a helper instance. "Contact AWS support to retrieve the key" is the wrong answer.
- **"Audit what administrators typed in their sessions"** → **Session Manager** with logging to S3 or CloudWatch Logs. SSH needs a bastion plus extra tooling for the same trail.
- **Classic wrong answer:** opening port 22 for Session Manager. It needs **no inbound rule**, only outbound 443 (or VPC endpoints), the SSM Agent and an instance role.
- **Classic wrong answer:** storing keys or passwords in user data. User data is readable via IMDS and isn't encrypted. Use an **instance role**.
- **User data:**
  - it runs **once, at first boot, as root**;
  - after an edit (instance stopped), it doesn't re-run by default;
  - it is **not** copied into an AMI.
- **SSRF stealing role credentials** → **require IMDSv2**. Keep hop limit **1**, or **2** for containers.
- **Numbers to memorise:**
  - user data: **16 KB** raw, before base64;
  - Instance Connect key: **60 seconds**;
  - IMDSv2 token: up to **6 hours**;
  - key pairs: **5,000 per Region**;
  - IMDS address: **169.254.169.254**.
