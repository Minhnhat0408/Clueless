---
id: be-016-rest
domain: be
title: "REST: Fielding's constraints and real-world HTTP"
order: 16
section: APIs
roadmap: https://roadmap.sh/backend
sources:
  - https://ics.uci.edu/~fielding/pubs/dissertation/rest_arch_style.htm
  - https://roy.gbiv.com/untangled/2008/rest-apis-must-be-hypertext-driven
  - https://www.rfc-editor.org/rfc/rfc9110.html#section-9.2
  - https://www.rfc-editor.org/rfc/rfc9110.html#section-15
  - https://www.rfc-editor.org/rfc/rfc5789.html
  - https://www.rfc-editor.org/rfc/rfc6585.html#section-4
preQuestions:
  - "You send `DELETE /orders/7` twice: the first returns 200, the second 404. By the HTTP standard, is `DELETE` still called idempotent?"
  - "An API uses JSON over HTTP with nice URLs like `/users/42`, but clients must read the docs to learn every URL. According to the person who defined REST, is that a REST API?"
---
# REST: Fielding's constraints and real-world HTTP

## The problem: "REST" has been stretched to mean everything

Most developers call any API that returns JSON over HTTP a "REST API". But REST has an original definition: chapter 5 of **Roy Fielding**'s PhD dissertation (2000); Fielding also co-authored the HTTP specifications. He describes REST as an **architectural style**: not a protocol or a library but a **set of constraints**. He builds REST by starting from the "null style" (no constraints at all) and then **adding constraints one at a time**, each bringing a property and costing something. Understand the constraints and you understand why HTTP and the web were designed the way they are.

## The six constraints

```mermaid
flowchart TD
  N["Null style"] --> CS["Client-server"]
  CS --> SL["Stateless"]
  SL --> CA["Cache"]
  CA --> UI["Uniform interface"]
  UI --> LS["Layered system"]
  LS --> COD["Code-on-demand, optional"]
```

1. **Client-server**: separate the user interface from data storage (separation of concerns). Benefit: the two sides evolve independently; one server serves web, mobile and CLI.
2. **Stateless**: per Fielding, each request from client to server must contain **all the information necessary to understand the request**; the server keeps no context. "Session state is therefore kept entirely on the client." Benefits: **visibility** (one look at a request tells you what it is), **reliability** (easier recovery from failures), **scalability** (any request can go to any instance). Cost: data repeated in every request, e.g. a token sent each time. Note: stateless is about *session state between requests*, not "the server has no database".
3. **Cache**: data in a response must be labeled, implicitly or explicitly, as **cacheable or not**. Benefit: some interactions are eliminated entirely, lowering latency. Cost: caching can reduce reliability if stale data differs significantly from reality. HTTP implements it with `Cache-Control` and `ETag` (see [[be-028-http-caching|the HTTP Caching lesson]]).
4. **Uniform interface**: all components talk through **one common interface**. This is the central constraint, made of four sub-constraints:
   - **identification of resources**: each resource has an identifier (a URI);
   - **manipulation of resources through representations**: the client acts on a resource by sending/receiving a *representation* of it;
   - **self-descriptive messages**: a message describes itself well enough to be processed (method, `Content-Type`, cache headers…);
   - **hypermedia as the engine of application state** (HATEOAS): the client moves on by following links in responses.
   Cost: Fielding states plainly that a uniform interface **degrades efficiency**, since information is transferred in a standardized form rather than one tailored to each application.
5. **Layered system**: each component only "sees" the layer immediately next to it. That makes it possible to insert proxies, load balancers, shared caches and CDNs in between without the client knowing. Fielding gives examples himself: intermediaries used for load balancing, shared caches at organizational boundaries.
6. **Code-on-demand**: the server sends code (scripts) for the client to run. Fielding lists this as an **optional** constraint because it reduces visibility.

Worth noting: chapter 5 says REST is **not tied to any particular protocol**, and it discusses the uniform interface using HTTP's `GET` (retrieving a representation of a resource) as its example, without defining the HTTP methods. The semantics of the methods (safe, idempotent) come from the HTTP specification, namely RFC 9110.

## Resources, representations and URIs

Fielding's definition: **"Any information that can be named can be a resource"**: a document, an image, "today's weather in Hanoi", a collection of other resources. A resource is a **mapping from a name to values that changes over time**. His example: "the author's preferred version" of a paper and "the version published in the proceedings of conference X" are **two different resources**, even if at some moment they point to the same content.

A **representation** is what actually crosses the network: "a sequence of bytes, plus representation metadata to describe those bytes". The same resource `/users/42` can have a JSON, HTML or CSV representation; `Content-Type` is that metadata.

Common URI conventions (community conventions, not Fielding's constraints):

- Nouns, not verbs: `/orders/42`, not `/getOrder?id=42`. The verb is already in the method.
- Collection and element: `/orders` and `/orders/42`; sub-relations: `/orders/42/items`.
- Filtering, sorting, pagination via the query string: `/orders?status=paid&page=2`.

## Methods: safe and idempotent per RFC 9110

- **Safe**: semantics that are *essentially read-only*: the client doesn't request, and doesn't expect, any change of server state. The server may still write access logs; what matters is that the client didn't ask for that side effect.
- **Idempotent**: the *intended* effect of multiple identical requests is the same as that of one. The server may still log each request separately.

| Method | Semantics | Safe | Idempotent |
|---|---|---|---|
| `GET` / `HEAD` | Retrieve a representation / only its headers | Yes | Yes |
| `POST` | The resource processes it per its own semantics: create, submit a form… | No | No |
| `PUT` | **Create or replace the entire** state with the enclosed representation | No | Yes |
| `DELETE` | Remove the association between the URI and the resource | No | Yes |
| `PATCH` (RFC 5789) | Partial modification | No | No |

Answer to the opening question: `DELETE` twice giving 200 then 404 is still **idempotent**, because idempotency is about **server state**, not the response. RFC 9110 also specifies: a `PUT` that creates **must** return 201, one that replaces returns 200 or 204. And `PATCH` *can be written* to be idempotent, but the standard doesn't guarantee it.

## Status codes: say exactly what happened

Five classes: **1xx** informational, **2xx** success, **3xx** redirection, **4xx** client error, **5xx** server error. The commonly used codes and the details people forget:

- **201 Created**: the primary resource created is identified by the `Location` header (or by the target URI itself if there's no `Location`). A `POST` that creates a resource **should** return 201 + `Location`.
- **204 No Content**: success, no body.
- **400**: the request is malformed. **422 Unprocessable Content**: syntax is fine but the content can't be processed (validation).
- **401 Unauthorized**: missing or invalid **authentication**; the server **must** send `WWW-Authenticate`. **403 Forbidden**: the server understood the request but **refuses** it; resending with the same credentials is pointless.
- **404**: not found, **or the server doesn't want to reveal** that the resource exists (useful for hiding other people's resources).
- **405 Method Not Allowed**: must include an `Allow` header listing the supported methods.
- **409 Conflict**: conflicts with the resource's current state (e.g. editing an outdated version).
- **429 Too Many Requests** (RFC 6585, not part of RFC 9110): rate limiting, may include `Retry-After`.

## HATEOAS: theory and practice

In 2008 Fielding wrote that he was frustrated by people calling *any* HTTP-based interface a REST API, and laid down rules: a REST API must be **enterable with no prior knowledge beyond the initial URI**, and **must not define fixed resource names or hierarchies**; if application state isn't driven by hypertext, it **cannot be RESTful**. Like a website: you only need to know the home page, and everything else is reached by following links.

By that definition, the opening question has an answer: an API that makes clients hard-code URLs from documentation is **not** REST in Fielding's sense. In practice, most "REST APIs" are **resource-oriented HTTP APIs**: correct methods, status codes, noun URIs, but clients still hard-code paths from the docs or an OpenAPI spec (see [[be-019-open-api-specs|the OpenAPI lesson]]). Some APIs do part of it: GitHub returns URL templates such as `issues_url`. Knowing this gap helps you use the terms precisely, and understand what GraphQL and gRPC trade away by leaving the uniform interface (see [[be-015-apis|the API lesson]]).

## Try it with curl

Runs as-is against the GitHub API (no token needed, rate-limited):

```bash
# GET: look at the status, cache headers and ETag
curl -sI https://api.github.com/repos/postgres/postgres

# Conditional GET: send the ETag back, the server returns 304 if nothing changed
ETAG=$(curl -sI https://api.github.com/repos/postgres/postgres | grep -i '^etag' | cut -d' ' -f2 | tr -d '\r')
curl -si -H "If-None-Match: $ETAG" https://api.github.com/repos/postgres/postgres | head -1

# A resource that doesn't exist
curl -si https://api.github.com/repos/postgres/no-such-repo | head -1
```

Output (illustrative, run on 2026-12-12, trimmed):

```text
HTTP/2 200
content-type: application/json; charset=utf-8
cache-control: public, max-age=60, s-maxage=60
etag: W/"dbf3108e..."
x-ratelimit-limit: 60

HTTP/2 304
HTTP/2 404
```

`cache-control` + `etag` + `304` is the **cache** constraint in action; `content-type` is a **self-descriptive message**; `x-ratelimit-limit` warns you of the limit before you hit a 429. HTTP background: [[be-003-what-is-http|the HTTP lesson]].

## Roadmap.sh

> REST API is an architectural style using standard HTTP methods (GET, POST, PUT, DELETE) to interact with URI-represented resources. It's stateless, requiring complete request information, uses HTTP status codes, and typically communicates via JSON/XML. Popular for simplicity and scalability.

— roadmap.sh, Backend roadmap.
