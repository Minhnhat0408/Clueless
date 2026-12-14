---
id: be-009-pick-a-backend-language
domain: be
title: "Picking a backend language: runtime, concurrency, ecosystem"
order: 9
section: Pick a Backend Language
roadmap: https://roadmap.sh/backend
sources:
  - https://nodejs.org/en/learn/asynchronous-work/dont-block-the-event-loop
  - https://docs.libuv.org/en/v1.x/threadpool.html
  - https://go.dev/doc/effective_go
  - https://go.dev/doc/faq
  - https://docs.python.org/3/glossary.html
  - https://docs.oracle.com/en/java/javase/21/core/virtual-threads.html
  - https://docs.oracle.com/en/java/javase/21/vm/java-virtual-machine-technology-overview.html
preQuestions:
  - "A Node.js API has one endpoint that runs a 2-second compute loop. During those 2 seconds, do other requests to the server (even an endpoint that just returns `ok`) get answered normally, or do they wait?"
  - "A Python server (regular CPython) runs 8 threads on an 8-core machine, all doing pure CPU work. Does it use roughly 8 cores or roughly 1 core?"
---
# Picking a backend language: runtime, concurrency, ecosystem

## The problem: "which language is fastest" is the wrong question

Every mainstream language (JavaScript/Node.js, Python, Go, Java, C#, PHP, Ruby, Rust) runs large production backends today. What differs is not "strong vs weak" but **how they run code** and **how they handle many requests at once**. Understand those two things and you can predict where a service will bottleneck, instead of trusting a benchmark leaderboard.

A typical backend spends most of its time **waiting on I/O**: waiting for the database, for HTTP calls to other services, for the disk. Actual computation is usually small. So the most important question is often: *while one request is waiting, what does the runtime do with the other requests?*

## Axis 1: runtime model, how the code is executed

- **Ahead-of-time compiled to machine code**: Go compiles straight to native code; per the Go FAQ, binaries are statically linked by default and carry the Go **runtime** (garbage collector, goroutine scheduler), but there is no virtual machine. Deploying = copying one file.
- **Bytecode + a VM with a JIT/adaptive compiler**: Java (JVM), C# (.NET). Code is compiled to bytecode and the VM runs it; the HotSpot JVM starts out interpreting (.NET JIT-compiles from the start, in tiers), measures which parts are "hot", then compiles just those parts to machine code. Consequence: slower startup and "warm-up", but fast once it has been running a while.
- **Interpreted**: CPython compiles source to bytecode and then interprets it instruction by instruction; Ruby and PHP are broadly similar. Raw CPU speed is usually lower, in exchange for a fast edit–run loop. (Each of these has a JIT variant or option, such as PyPy, Ruby YJIT, PHP OPcache JIT; depends on version/config.)
- **Memory**: Go, Java, C#, Python, JS, Ruby and PHP all have a **garbage collector** (GC), which means possible pauses or CPU spent on GC. Rust manages memory at compile time through ownership and needs no GC, at the cost of a steeper learning curve.

## Axis 2: concurrency model, many requests at once

```mermaid
flowchart LR
  subgraph EL["Event loop: Node.js"]
    L["1 thread runs JS"] --> P["Worker pool for fs, dns, crypto"]
  end
  subgraph TH["Thread per request: Java, C#"]
    T1["request A: thread 1"]
    T2["request B: thread 2"]
  end
  subgraph GR["Goroutines and virtual threads"]
    G["thousands of light tasks"] --> O["a few OS threads"]
  end
```

**Event loop (Node.js).** All JavaScript runs on **one** event-loop **thread**. When it hits I/O, Node registers a callback and moves on to another request; some APIs (`fs`, `dns.lookup`, parts of `crypto`, `zlib`) are pushed to libuv's **worker pool**, which has **4 threads** by default (`UV_THREADPOOL_SIZE`). Strength: thousands of connections waiting on I/O cost very little. Weakness: one long-running compute callback **blocks every client**, because there is no second JS thread to serve them. That answers pre-question 1: the `ok` request also waits 2 seconds.

**Thread per request (traditional Java, C#).** One **OS thread** per request; code is written synchronously and is easy to read. OS threads cost stack memory and are limited in number, so a server with tens of thousands of concurrent waiting connections runs out of threads. Java 21 adds **virtual threads**: lightweight threads scheduled by the JVM; when one hits blocking I/O it "releases" its OS thread (the carrier) to another virtual thread. Oracle's docs stress that virtual threads **are not faster**: they give **scale** (throughput), not lower latency.

**Goroutines (Go).** Effective Go: a goroutine is a function running concurrently, costing "little more than the allocation of stack space", and goroutines are **multiplexed onto multiple OS threads**; if one blocks waiting on I/O, the others keep running. You write readable synchronous code like thread-per-request, but the cost is close to an event loop, and CPU work can use many cores.

**GIL (CPython).** CPython has a **global interpreter lock**: at any moment only **one thread executes Python bytecode**. The GIL is released during I/O, so threads are still useful for waiting on the network; but 8 threads doing pure CPU work effectively use about one core (pre-question 2). The usual workarounds: multiple **processes** (one GIL each), or async (`asyncio`, an event-loop model). Since Python 3.13 there is a **free-threaded** build (`--disable-gil`), which is a separate configuration, not the default.

## Axis 3: ecosystem and people

The runtime is only part of it. The criteria that usually decide in practice:

- **Libraries for your actual job**: database drivers, cloud SDKs, ML libraries (Python is strong here), mature web frameworks.
- **The team**: what the team is already good at, how easy it is to hire. Code everyone can read matters more than a few percent of speed.
- **Operations**: image size, startup time (important for serverless and autoscaling), RAM per instance.
- **Typing**: static typing (Go, Java, C#, Rust, TypeScript) catches errors at compile time; dynamic typing (Python, Ruby, PHP, JS) is more flexible, usually compensated with type hints and tests.

## How to choose, without a leaderboard

| Situation | What to prioritize |
|---|---|
| Many connections, mostly waiting on I/O (API gateway, chat) | Event loop, goroutines or virtual threads |
| Heavy CPU work inside requests | A runtime that uses many cores (Go, JVM, Rust); never block the event loop |
| Need ML/data libraries | Python, splitting heavy parts into a separate service if needed |
| Small team, ship fast | The language the team already knows, with a full-featured framework |

A runnable example to watch the event loop get blocked (Node.js):

```js
// server.js: run `node server.js`, then hit /slow and /ok at almost the same time
const http = require('http');
http.createServer((req, res) => {
  if (req.url === '/slow') {
    const end = Date.now() + 2000;
    while (Date.now() < end) {}          // hogs the event loop for 2 seconds
  }
  res.end('ok\n');
}).listen(3000);
```

`curl localhost:3000/ok` sent right after `/slow` also waits until `/slow` finishes.

In short, ask three questions. How does the runtime execute code? While waiting on I/O, what does it use to serve other requests? Where are your ecosystem and team strong? The rest of the roadmap (Git in [[be-010-version-control-systems|the next lesson]]) applies to every language.

## Roadmap.sh

> Web development divides into Frontend (HTML, CSS, JavaScript) and Backend Development. Backend uses server-side languages like Python, Java, or Node.js, complemented by databases, frameworks, and web servers for website functionality. Choose a language based on project needs and preferences.
>
> — roadmap.sh/backend, node "Pick a Backend Language"

Links: https://roadmap.sh/golang · https://roadmap.sh/python · https://roadmap.sh/java · https://roadmap.sh/javascript · https://roadmap.sh/rust · https://roadmap.sh/php · https://roadmap.sh/ruby
