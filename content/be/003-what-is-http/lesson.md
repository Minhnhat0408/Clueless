---
id: be-003-what-is-http
domain: be
title: "HTTP: requests, responses and what actually goes over the wire"
order: 3
section: Internet
roadmap: https://roadmap.sh/backend
sources:
  - https://www.rfc-editor.org/rfc/rfc9110
  - https://www.rfc-editor.org/rfc/rfc9112
  - https://www.rfc-editor.org/rfc/rfc9113
  - https://www.rfc-editor.org/rfc/rfc9114
  - https://www.rfc-editor.org/rfc/rfc9000
  - https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Overview
  - https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status
  - https://curl.se/docs/manpage.html
  - https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Methods/PATCH
preQuestions:
  - "A client sends `POST /orders`, the network flickers and no response arrives. Should the HTTP library retry automatically? What if it were `PUT /orders/42`?"
  - "You call `GET /admin/users` twice: once with no token, once with a valid token belonging to a regular user. Should the server return `401` or `403` each time?"
---
# HTTP: requests, responses and what actually goes over the wire

## The problem: two programs need a common language

Once DNS has produced an IP ([[be-005-dns|DNS lesson]]) and TCP has connected the two machines ([[be-002-how-does-the-internet-work|Internet lesson]]), the two sides only have a pipe that carries bytes. Browsers, mobile apps and other services need to agree on what to ask, how to answer, and how to report errors. **HTTP** (Hypertext Transfer Protocol) is the application-layer protocol that does this with a **request/response** model: the client sends a **request**, the server returns exactly one (final) **response**, possibly preceded by interim `1xx` responses.

HTTP is **stateless**: RFC 9110 defines each request as understandable *on its own*, independent of earlier requests. The server doesn't "remember" that you just logged in; to have a session, the client must send that information with every request (a cookie, a token in a header).

## Anatomy of a request and response

In HTTP/1.1, a message is **text**: a **start-line**, **header** lines (`Name: value`), an **empty line**, then a **body** (which may be absent). Every line ends with CRLF (`\r\n`). See it for yourself with `curl -v`:

```bash
curl -v --http1.1 http://example.com/ -o /dev/null
```

Real output (trimmed, illustrative). `>` lines are what curl **sends**, `<` lines are what it **receives**, `*` lines are curl's own notes:

```text
* Connected to example.com (2606:4700:10::6814:179a) port 80
> GET / HTTP/1.1
> Host: example.com
> User-Agent: curl/8.7.1
> Accept: */*
>
< HTTP/1.1 200 OK
< Content-Type: text/html; charset=utf-8
< Transfer-Encoding: chunked
< Connection: keep-alive
< Last-Modified: Thu, 10 Dec 2026 21:00:20 GMT
< Age: 12653
<
{ [589 bytes data]
```

Reading it piece by piece:

- **Request-line** `GET / HTTP/1.1`: the **method**, the **request-target** (path), the **version**.
- **`Host`**: the site name. Mandatory in HTTP/1.1 (if it's missing the server must return `400`), because one IP can serve many domains.
- **The empty line** after the headers: signals the end of the headers. This GET has no body.
- **Status-line** `HTTP/1.1 200 OK`: the version, a 3-digit **status code**, and a **reason phrase** (for humans only; clients should ignore it).
- Response headers: `Content-Type` says what the body is; `Transfer-Encoding: chunked` means the body is sent in chunks instead of declaring a `Content-Length` up front; `Age` says how long (in seconds) this copy has been sitting in a cache.

A request with a body, e.g. creating an order:

```http
POST /orders HTTP/1.1
Host: api.shop.vn
Content-Type: application/json
Content-Length: 27
Authorization: Bearer eyJhbGciOi...

{"item":"tea","quantity":2}
```

## Methods: safe and idempotent

The method says what the client *wants*. Two properties matter more than the method name itself (RFC 9110):

- **Safe**: semantically read-only; the client isn't asking for any change on the server. Safe methods: **GET, HEAD, OPTIONS, TRACE**.
- **Idempotent**: sending the identical request N times has the **same intended effect** as sending it once. Idempotent methods: **PUT, DELETE** and every safe method.

| Method | Meaning | Safe | Idempotent |
|---|---|---|---|
| GET | fetch a representation of the resource | yes | yes |
| HEAD | like GET but without a body | yes | yes |
| POST | let the resource process the data by its own rules (usually: create) | no | no |
| PUT | create or fully replace the resource at that URI with the sent content | no | yes |
| DELETE | delete the resource | no | yes |
| PATCH | partial update (defined in RFC 5789) | no | no (not guaranteed) |

Why it matters: a connection can drop *after* the server has processed the request but *before* the response arrives. RFC 9110 allows a client to **automatically retry idempotent requests**. Resending `PUT /orders/42` still leaves order 42 in a single state; resending `POST /orders` can create **two orders**. That answers the first pre-question; a POST that must be safely retryable needs extra design (e.g. an idempotency key).

Idempotency is about *server state*, not the response: `DELETE /orders/42` returns `204` the first time and `404` the second, but after either one, order 42 is deleted.

## Status codes: the first digit says it all

| Class | Meaning (RFC 9110) | Common ones |
|---|---|---|
| **1xx** | received, still processing | `101` switching protocols (WebSocket) |
| **2xx** | success | `200 OK`, `201 Created` (usually with a `Location` for the new resource), `204 No Content` |
| **3xx** | one more step needed | `301` moved permanently, `302` temporarily, `304 Not Modified` (use the cached copy) |
| **4xx** | client error | `400`, `401`, `403`, `404`, `429` |
| **5xx** | the server couldn't handle a valid request | `500`, `502`, `503`, `504` |

Commonly confused pairs:

- **`401`** means *not authenticated* ("who are you?"), and the response must include a `WWW-Authenticate` header. **`403`** means *we know who you are, but you're not allowed*.
- **`502 Bad Gateway`**: the proxy/load balancer got an **invalid response, or no response at all,** from the server behind it (app crashed, connection refused). **`504 Gateway Timeout`**: the proxy **waited too long** without an answer. **`503`**: the server is temporarily unavailable (overloaded, maintenance).
- A client that sees an unknown code treats it as the `x00` code of the same class: an unfamiliar 4xx is handled like `400`.

## Headers: the metadata that controls everything

Headers are where HTTP extends without changing the protocol: `Content-Type`/`Accept` (formats), `Authorization` and `Cookie`/`Set-Cookie` (identity, sessions), `Cache-Control`/`ETag` (caching, see [[be-028-http-caching|HTTP caching]]), `Location` (redirects, new resources). Header names are case-insensitive; HTTP/2 and later write them all in lowercase (`content-type`).

## HTTP/1.1 → 2 → 3: same semantics, different transport

Methods, status codes and headers **stay the same** across versions; only the framing and transport change.

```mermaid
flowchart TD
  H1["HTTP/1.1: text, one request at a time per TCP connection"] --> H2["HTTP/2: binary frames, many streams on one TCP connection"]
  H2 --> H3["HTTP/3: streams over QUIC, running on UDP"]
```

- **HTTP/1.1**: connections are **persistent** by default (one TCP connection reused for many requests). But on a single connection, responses must come back in request order; one slow response blocks everything behind it (**head-of-line blocking**). Browsers work around this by opening several connections in parallel.
- **HTTP/2**: messages are split into **binary frames**, and many request/response pairs (**streams**) are interleaved on **one** TCP connection, with headers compressed by **HPACK**. One weakness remains: TCP delivers bytes strictly in order, so a single lost packet makes **every stream** wait (head-of-line blocking at the TCP layer).
- **HTTP/3**: runs on **QUIC**, a protocol whose packets travel in UDP datagrams, which handles reliability **per stream** and has TLS 1.3 built in. Losing a packet for one stream doesn't block the others. Headers are compressed with **QPACK**.

In the output of `curl -v https://example.com` (without forcing a version) you'll see `ALPN: server accepted h2`; curl prints `> GET / HTTP/2` *as text for humans* even though binary frames go over the wire, `Host` is replaced by the `:authority` pseudo-header, and an `alt-svc: h3=":443"` header announces that the server supports HTTP/3. For the TLS encryption part see [[be-041-https|HTTPS]].

## Summary to explain it back

- HTTP: request/response, stateless; HTTP/1.1 is text: start-line, headers, empty line, body.
- Safe = read-only; idempotent = resending doesn't change the effect. Only auto-retry idempotent requests.
- Status codes: 2xx OK, 3xx one more step, 4xx client error, 5xx server error. 401 not authenticated, 403 not allowed, 502 upstream sent a broken response or none at all, 504 upstream too slow.
- HTTP/2 multiplexes many streams over one TCP connection; HTTP/3 uses QUIC over UDP so a lost packet doesn't block every stream.

## Roadmap.sh

> HTTP (Hypertext Transfer Protocol) transmits hypertext over the web using a request-response model. Defines message formatting and server-browser communication. Stateless protocol where each request is independent. Forms the foundation of web communication, often used with HTTPS for encryption.
>
> — roadmap.sh, Backend Developer roadmap
