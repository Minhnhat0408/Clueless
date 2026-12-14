---
id: be-004-what-is-hosting
domain: be
title: "Hosting: where \"deploy to a server\" actually puts your code"
order: 4
section: Internet
roadmap: https://roadmap.sh/backend
sources:
  - https://developer.mozilla.org/en-US/docs/Learn_web_development/Howto/Web_mechanics/What_is_a_web_server
  - https://aws.amazon.com/what-is/web-hosting/
  - https://aws.amazon.com/what-is/hypervisor/
  - https://nvlpubs.nist.gov/nistpubs/Legacy/SP/nistspecialpublication800-145.pdf
  - https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/dedicated-hosts-overview.html
  - https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtime-environment.html
  - https://docs.aws.amazon.com/lambda/latest/dg/gettingstarted-limits.html
preQuestions:
  - "You rent a 2-vCPU VPS. That night, another customer of the provider runs a heavy job on the *same physical machine*. Can they read files on your VPS? Can your server get slower?"
  - "Your API gets almost no calls at 2 a.m. and 50 times more at 8 p.m. Is renting one VPS running 24/7 or going serverless cheaper, and what do you trade away?"
---
# Hosting: where "deploy to a server" actually puts your code

## The problem: your laptop is not a good server

Technically, your laptop can run a web server: start a process listening on a **port** and return HTTP responses. But a server for real users needs to be:

- **always on** and always connected;
- reachable at a **stable public IP address** that DNS can point to (see [[be-005-dns|DNS]]);
- backed by power, cooling, redundant network links, and someone to replace failed disks.

**Hosting** means renting those things from someone else. The kinds of hosting differ on one question: **which layers you look after yourself, and which the provider looks after**.

## What a physical "server" is

A **server** (in the hardware sense) is essentially an ordinary computer: CPU, RAM, disks, a network card. It's optimized to run continuously, has no screen, and sits in a **rack** in a **datacenter**: a building with backup power, air conditioning and big network links straight into the ISPs (see the [[be-002-how-does-the-internet-work|Internet lesson]]).

A **web server** in the software sense is a program that speaks HTTP (Nginx, Apache, or your own Node/Go/Java app) running on that machine. See [[be-031-web-servers|Web servers]].

## What "deploy" physically means

Strip away the tooling and a deploy always involves four things:

1. **Get the artifact onto the machine**: HTML files, a `.jar`, a Go binary, or a container image ([[be-067-containerization|containerization]]).
2. **Run a process** from that artifact, listening on a port (e.g. 8080), plus a supervisor (systemd, a container runtime) that restarts it when it dies.
3. **Open a path for traffic**: the firewall allows the port, and usually a reverse proxy or load balancer accepts port 443 and forwards inward.
4. **Point a name at it**: a DNS record pointing at the machine's IP or the load balancer's.

The hosting types below differ in **how many of those steps you do yourself**.

Try a "deploy" on your own machine to see the essence (output is illustrative):

```bash
mkdir site && cd site && echo '<h1>Hello</h1>' > index.html
python3 -m http.server 8000 &     # step 2: a process listening on port 8000
lsof -nP -iTCP:8000 -sTCP:LISTEN  # shows the python process LISTENing on *:8000
curl -i http://localhost:8000/    # HTTP/1.0 200 OK ... <h1>Hello</h1>
```

The only things missing to make this a "website on the Internet" are a machine that's always on, a public IP, and DNS pointing at it. That's what you rent.

## Hosting types, from "shared room" to "no server in sight"

**Shared hosting**: many customers' websites live on **one server and one operating system**, each with its own directory and account. Cheapest, and the provider handles everything. The trade-off: no root access, no installing arbitrary software, and when another site on the same machine gets a traffic spike, yours slows down too (the **noisy neighbor**).

**VPS** (Virtual Private Server): one physical machine is split into many **virtual machines** (VMs) by a **hypervisor**, software that sits between the hardware and the guest operating systems, hands out CPU/RAM to each VM and **isolates** them from each other. You get your own OS, root access, and install whatever you like. Answering the first pre-question: other customers **can't read** your VM's data (isolated by the hypervisor; barring rare side-channel vulnerabilities, treat it as isolated in practice), but you still **share the physical hardware**, so how much their load affects your performance depends on how the provider allocates resources (varies by provider and plan). Root access comes with responsibility: patching the OS, configuring the firewall and backups are your job.

**Dedicated server**: you rent a whole **physical machine** just for yourself. No neighbors, maximum control (some software licensed per physical socket/core needs exactly this; AWS calls it a Dedicated Host). Expensive, and you run almost everything yourself.

**Cloud (IaaS)**: under the hood it's still VMs (like AWS EC2), but by NIST's definition cloud adds: **on-demand self-service** (create machines via an API, no phone call needed), **rapid elasticity** (add/remove machines with load, possibly automatically), and **measured service** (usage is metered, the basis for pay-per-use billing). You still manage the OS and application; the provider manages the infrastructure underneath.

**PaaS** (Platform as a Service, e.g. Heroku, Google App Engine): per NIST, you only deploy the **application**, using languages and tools the platform supports; you **don't manage** servers, the OS or storage. Usually a `git push` or pushing a container image is enough; the platform does steps 1–4 above.

**Serverless / FaaS** (e.g. AWS Lambda): you only upload **a function**, and the platform runs it when an event arrives (an HTTP request, a message). There are still servers; you just don't see them. The mechanism (per the Lambda docs):

- On the first invocation, the platform creates an **execution environment**: downloads the code, starts the runtime, runs the initialization code. That's a **cold start**, which adds latency (AWS cites anywhere from under 100 ms to over 1 second).
- After the invocation, the environment is **frozen** and may be reused for the next one (a **warm start**), but it can be destroyed at any moment, so you must not **rely** on in-memory state (caching a DB connection outside the handler for reuse is fine, and AWS even recommends it, but the code must survive it disappearing).
- Each invocation has a maximum run time (Lambda: up to 30 minutes at the time of writing); if nobody calls it, nothing runs and you pay no compute.

Details in [[be-076-serverless|Serverless]].

```mermaid
flowchart LR
  A["Shared"] --> B["VPS / Cloud VM"]
  B --> C["Dedicated"]
  B -.-> D["PaaS"]
  D -.-> E["Serverless"]
```

Reading the diagram: following the solid arrows means **more control** (and more operational responsibility); following the dashed arrows from the VM means **less operational work**, in exchange for fitting the platform's mould.

## Trade-offs

| | You manage | Cost | Good for |
|---|---|---|---|
| Shared | only the website files | very low, fixed | blogs, small static sites |
| VPS / cloud VM | the OS + everything on it | per machine, running 24/7 | apps needing custom setup, steady traffic |
| Dedicated | almost everything | high | heavy steady load, hardware-based licensing, compliance requirements |
| PaaS | code + configuration | usually more than a VM of the same size (varies by provider), in exchange for less ops work | small teams that want to ship fast |
| Serverless | just the function | per invocation and run time | spiky traffic, event-driven jobs |

The second pre-question: a 50× gap between quiet hours and peak is exactly where serverless wins, because quiet hours cost almost nothing, whereas a VPS must be sized for the peak and you pay for it while idle too. The price is cold starts, run-time limits, not being able to rely on in-process state, and platform lock-in. When traffic is high and steady all day, an always-on VM is often cheaper again.

## Summary to explain it back

- A server is an always-on computer with a public IP, sitting in a datacenter.
- Deploy = upload the artifact, run a process listening on a port, open a path for traffic, point DNS at it.
- Shared → VPS → dedicated: increasing control and responsibility. A VPS is isolated by a hypervisor but shares hardware.
- Cloud adds self-service, elasticity and pay-per-use; PaaS takes only your app; serverless takes only a function, at the cost of cold starts and run-time limits.

## Roadmap.sh

> Hosting provides server space and resources for storing and delivering websites over the internet. Types include shared hosting, VPS, dedicated hosting, and cloud hosting with scalable resources. Services include infrastructure, domain registration, security, and technical support for reliable website availability.
>
> — roadmap.sh, Backend Developer roadmap
