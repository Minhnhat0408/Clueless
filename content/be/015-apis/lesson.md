---
id: be-015-apis
domain: be
title: "APIs: the contract between two programs"
order: 15
section: APIs
roadmap: https://roadmap.sh/backend
sources:
  - https://www.rfc-editor.org/rfc/rfc9110.html#section-9.2.2
  - https://www.rfc-editor.org/rfc/rfc9110.html#section-15.3.3
  - https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/
  - https://docs.stripe.com/api/idempotent_requests
  - https://google.aip.dev/180
  - https://google.aip.dev/185
  - https://docs.github.com/en/rest/about-the-rest-api/api-versions
  - https://grpc.io/docs/what-is-grpc/introduction/
  - https://graphql.org/learn/serving-over-http/
preQuestions:
  - "A client sends `POST /payments` to charge 500,000 VND, then the network drops before it receives the response. Should the client resend automatically? Has the server charged the money or not?"
  - "An API response has a field `name`. Renaming it to `full_name` to make it nicer: does that require a `/v2`? What about adding a new field `avatar_url`?"
---
# APIs: the contract between two programs

## The problem: two programs need to talk without knowing each other's internals

A mobile app needs an account balance. It can't (and shouldn't) read the backend's database directly: the schema may change, access can't be controlled, and the balance logic lives in the backend code. It needs an official **door**: "send me a request in this shape, I'll answer in that shape".

An **API** (Application Programming Interface) is that door: a set of operations one program exposes for another to call, **hiding the internal implementation**. APIs aren't only on the web: Node's `fs.readFile`, operating-system system calls and SQL driver libraries are all APIs. This lesson is about **web APIs**, where the two sides call each other over the network.

## The contract: what an API really is

The most important thing about an API is its **contract**: what the caller (the client) is allowed to rely on. A complete contract includes:

1. **Operations**: what to call. E.g. `GET /accounts/42/balance`, or a `GetBalance` method in gRPC.
2. **Input/output shape**: which fields, which types, required or not. `{"balance": 500000, "currency": "VND"}`.
3. **Errors**: the failure cases and how they're reported (status code, error code, body).
4. **Semantics**: is calling it twice a problem (idempotent?), does it change data, can the result be cached.
5. **Non-functional terms**: authentication, rate limits, timeouts, who may call it.

With a good contract the two sides **evolve independently**: the backend can change its database or be rewritten in another language and the client never notices, as long as the contract holds. Contracts are usually written down as machine-readable files, such as OpenAPI for REST (see [[be-019-open-api-specs|the OpenAPI lesson]]) or a `.proto` file for gRPC, to generate client code and run automated tests.

## Sync and async: who waits for whom

**Synchronous**: the client sends a request and **waits** until the final result comes back in the same response. Simple and easy to debug, but only suitable for fast work. Making the client hold a connection for 5 minutes for a 5-minute job (exporting a report, rendering a video) invites timeouts at a proxy, a load balancer or the client itself.

**Asynchronous**: the server **accepts the job**, answers immediately, and does the work later. HTTP has a status code for exactly this: **202 Accepted**. RFC 9110 describes 202 as "accepted for processing, but the processing has not been completed"; it is intentionally **noncommittal** about the outcome, and HTTP has **no way to re-send a status code** when the job finishes. So the client has to ask again or be notified:

- **Polling**: the 202 response includes a status URL (`/jobs/abc`); the client asks periodically until `status: done`.
- **Webhook / callback**: the client registers a URL; the server calls it back when done.
- **Message queue**: the two sides don't call each other directly but exchange messages through a broker (see [[be-068-message-brokers|the Message Broker lesson]]).

```mermaid
sequenceDiagram
  participant C as Client
  participant S as API
  participant W as Worker
  C->>S: POST /reports
  S->>W: push job onto the queue
  S-->>C: 202 Accepted, Location /jobs/abc
  C->>S: GET /jobs/abc
  S-->>C: 200 status running
  W-->>S: job done
  C->>S: GET /jobs/abc
  S-->>C: 200 status done, link to the file
```

## Idempotency: when the network drops halfway

This is the situation from the opening question. The client sends a request, then loses the connection before receiving the response. The client **cannot know** whether the server did the work: the request may have been lost on the way, or it may have been fully processed and only the response was lost.

RFC 9110 defines it: a method is **idempotent** if the *intended* effect on the server of multiple identical requests is **the same as** the effect of a single request. In HTTP, `PUT`, `DELETE` and the safe methods (`GET`, `HEAD`, `OPTIONS`, `TRACE`) are idempotent. The RFC states why they are singled out: requests **can be automatically repeated** if a connection failure occurs before the client can read the response. Conversely, a client **should not automatically retry** a non-idempotent method like `POST`, unless it knows the request is actually idempotent or that the original request was never applied.

`DELETE /orders/7` sent twice: the first deletes, the second finds nothing to delete. The responses may differ (200 then 404), but the **server state** is the same. `POST /payments` sent twice, on the other hand, **charges twice**.

How to make a `POST` safe to retry: an **idempotency key**. The client generates a random string (UUID v4) for each *intent*, sends it in an `Idempotency-Key` header, and reuses **exactly that key** when retrying. The server stores the key with the result; when it sees the key again, it returns the stored result instead of redoing the work.

- The `Idempotency-Key` header is being standardized by the IETF (**draft-09, not yet an RFC**). The draft proposes: reusing a key with a different payload ⇒ **422**; retrying while the original request is still being processed ⇒ **409**.
- Stripe (API v1) is a real-world example: it stores the status code and body of the first attempt, **including 500 errors**; keys are removed after at least **24 hours**; keys can be up to 255 characters; every `POST` accepts a key, while sending one with `GET`/`DELETE` has no effect since those are idempotent by definition.

## Versioning: changing an API without breaking clients

Old clients still running out there (mobile apps that users haven't updated) still rely on the old contract. So the first question for every change is: **is it breaking?**

| Change | Breaking? |
|---|---|
| Adding a new field to a response, adding a new endpoint | No (old clients ignore it) |
| Removing or **renaming** a field (rename = remove + add) | Yes |
| Changing a field's data type | Yes |
| Changing a default value / default behavior | Yes |

The table follows Google AIP-180; GitHub also lists: removing an operation, removing or renaming a parameter, removing an enum value. A breaking change requires a new version, with both versions **running side by side** for a while. Ways to carry the version:

- **In the URI path**: `/v1/...`. Google (AIP-185) puts the major version at the start of the path and does **not** expose minor/patch (`v1`, not `v1.4.2`).
- **In a header**: GitHub uses `X-GitHub-Api-Version: 2022-11-28` (date-based versions); without the header it defaults to `2022-11-28`; old versions are supported for at least 24 months after a new one is released.

## The map: REST, gRPC, GraphQL

Three common styles of web API, all "contracts over the network" but modeled differently:

| | REST | gRPC | GraphQL |
|---|---|---|---|
| Model | **Resources** + standard HTTP methods | **Remote function calls**, like calling a local object | **Queries** against a typed schema |
| Contract | Usually OpenAPI | A `.proto` file (Protocol Buffers) | A GraphQL schema |
| Transport | HTTP | HTTP/2 framing | HTTP, usually **one endpoint** `/graphql` |
| Good fit for | Public APIs, web, HTTP caching | Service-to-service, streaming | Clients that need to pick exactly the fields they need |

Details for each: [[be-016-rest|REST]], [[be-017-grpc|gRPC]], [[be-018-graphql|GraphQL]].

## Example: trying idempotency with curl

An illustrative command against a hypothetical API (`api.example.com` is not a real service). Send it twice with the **same** key, and a correct server creates only one payment and returns the same response:

```bash
KEY=$(uuidgen)
curl -i -X POST https://api.example.com/payments \
  -H "Idempotency-Key: $KEY" \
  -H "Content-Type: application/json" \
  -d '{"amount": 500000, "currency": "VND"}'
# network dropped? resend exactly the same, with the same $KEY
```

And a **runnable** example against a real API: see which version GitHub picks for your request.

```bash
curl -si https://api.github.com/zen | grep -iE "^(HTTP|x-github-api-version-selected)"
curl -si -H "X-GitHub-Api-Version: 2022-11-28" https://api.github.com/zen \
  | grep -iE "^(HTTP|x-github-api-version-selected)"
```

Output (illustrative, run on 2026-12-12): both return `HTTP/2 200` and `x-github-api-version-selected: 2022-11-28`, because without the header GitHub uses the default version.

## Roadmap.sh

> API (Application Programming Interface) defines rules and protocols for software applications to communicate. Provides standardized access to functionalities without understanding internal workings. Includes endpoints, request methods (GET, POST, PUT), and data formats (JSON, XML).

— roadmap.sh, Backend roadmap.
