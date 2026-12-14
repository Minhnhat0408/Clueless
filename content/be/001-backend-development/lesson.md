---
id: be-001-backend-development
domain: be
title: "What does the backend do? A map for the whole roadmap"
order: 1
section: Internet
roadmap: https://roadmap.sh/backend
sources:
  - https://developer.mozilla.org/en-US/docs/Learn_web_development/Extensions/Server-side/First_steps/Introduction
  - https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status
preQuestions:
  - "You tap \"Place order\" in a shopping app. Guess: how many distinct things have to happen on the server before you see \"Order placed\" — 1, about 5, or dozens?"
  - "Should the order confirmation email be sent *while* the order request is still waiting, or *after* the response has gone back to the user? Why?"
---
# What does the backend do? A map for the whole roadmap

This is the opening lesson. The goal is not to go deep on any one thing but to get a **map**: what pieces a backend is made of, how they connect, and in which order the roadmap ahead walks through them.

## How frontend and backend split the work

**Frontend** code runs in the user's browser or app: it draws the UI, handles clicks, and does basic form checks. It runs on *someone else's* machine, so it cannot be trusted: anyone can open DevTools and change it.

**Backend** code runs on a **server** you control. Its core job, in short: receive requests, decide **what content** goes back to whom, and keep the data correct. Anything that must be exactly right (prices, stock levels, access rights) has to be checked on the backend, even if the frontend already checked it.

## Following one "Place order" tap

The easiest way to see what a backend is made of is to follow a real request:

```mermaid
flowchart LR
  A["App / Browser"] -->|"HTTPS POST /orders"| B["Web server / API"]
  B --> C{"Auth: who is it, allowed?"}
  C -->|"OK"| D["Business logic"]
  D --> E[("Database")]
  D --> F["Queue"]
  F --> G["Background job: send email"]
  D -->|"201 Created + JSON"| A
```

1. **Network and protocols**: the app sends `POST /orders` over HTTPS. Before that, the domain name is turned into an IP (DNS) and a TCP + TLS connection is opened (HTTP/3 uses QUIC over UDP instead). This is the "Internet" part at the start of the roadmap.
2. **Server / API**: a program (written in Go, Java, Node.js, Python…) listens on a port, reads the request and routes it to the right **handler**. The shape of requests and responses (URL, method, JSON) is the **API**, the contract between you and the client.
3. **Authentication and authorization**: the request carries a token or cookie. The backend figures out *who this is* (authentication) and *whether this person may do this* (authorization). Getting this step wrong is a security hole.
4. **Business logic**: check the cart, compute the price, decrement stock. This is the part unique to your product.
5. **Database**: stores the order, and must guarantee that "decrement stock + create order" either both succeed or both fail (a **transaction**). A slow query or a missing index slows the whole system down.
6. **Background jobs**: send the confirmation email, generate the PDF invoice, notify the warehouse. Slow or retryable work is pushed onto a **queue** and processed *after* the response has been returned. The user doesn't wait for the mail server, and if the mail server is down the job retries and the order isn't canceled. That answers the opening question.
7. **Response**: return `201 Created` with the order as JSON. The status code must tell the truth, because the client branches on it.

So, "how many things?": at least the 5–7 steps above, and in practice logging, metrics, caching and rate limiting squeeze in between.

## Cross-cutting concerns

Besides the path of a single request, a backend has to worry about things that belong to no single request:

- **Security**: HTTPS, password hashing, injection prevention, keeping secrets out of code, configuring CORS correctly (CORS *relaxes* the browser's same-origin policy; it is not a layer that protects the server).
- **Performance and scaling**: caching, load balancers, running multiple instances, scaling the database.
- **Reliability**: retries, timeouts, circuit breakers, coping when a dependency goes down.
- **Operations**: deployment (CI/CD, containers), logging, monitoring, and alerts so you find out the system is broken *before* your users do.

## The map of the roadmap ahead

The roadmap goes from the foundations outward, each part building on the one before:

1. **Internet**: how the Internet works, [[be-003-what-is-http|HTTP]], DNS, hosting, browsers, TCP/UDP. If you don't understand how bytes travel, you can't debug a timeout or a CORS error.
2. **Frontend basics**, **picking a backend language**, **version control** (Git).
3. **Databases**: [[be-012-relational-databases|relational databases]], migrations, the N+1 problem, later transactions, ACID, indexes, NoSQL.
4. **APIs**: [[be-015-apis|API design]], REST, gRPC, GraphQL, OpenAPI.
5. **Authentication**: [[be-020-authentication|authentication]], JWT, OAuth, cookies, OpenID.
6. **Caching, web servers, web security**: HTTP caching, HTTPS, OWASP, CORS.
7. **Architecture and distributed systems**: monolith vs microservices, message brokers, [[sd-069-background-jobs|background jobs]], scaling, observability, design patterns.

Each later lesson digs into the mechanism of one piece. When you feel lost, come back to the "Place order" diagram above and ask: which step does this piece belong to?

## Summary

- The frontend runs on the user's machine and can't be trusted; the backend runs on the server, keeps the data correct and decides who sees what.
- A request goes: network → API → auth → logic → database → (queue/job) → response.
- Slow or retryable work moves to background jobs; the user doesn't wait for it.
- Cross-cutting: security, performance, reliability, operations.

## Roadmap.sh

> Backend development focuses on the server-side logic of a web application, handling data storage, processing, and security. It involves building and maintaining the infrastructure that powers the user-facing frontend, ensuring seamless communication between the client and the database. This includes tasks like creating APIs, managing databases, and implementing authentication and authorization mechanisms.
>
> — roadmap.sh, Backend: What is Backend Development?

Node links: [Alokai: What is backend](https://alokai.com/blog/what-is-backend), [Codecademy: What is back-end architecture](https://www.codecademy.com/article/what-is-back-end-architecture).
