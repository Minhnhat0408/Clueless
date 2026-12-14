---
id: be-017-grpc
domain: be
title: "RPC & gRPC: protobuf, HTTP/2 streams and the 4 call types"
order: 17
section: APIs
roadmap: https://roadmap.sh/backend
sources:
  - https://grpc.io/docs/what-is-grpc/core-concepts/
  - https://github.com/grpc/grpc/blob/master/doc/PROTOCOL-HTTP2.md
  - https://github.com/grpc/grpc/blob/master/doc/PROTOCOL-WEB.md
  - https://grpc.io/docs/guides/deadlines/
  - https://grpc.io/docs/guides/status-codes/
  - https://protobuf.dev/programming-guides/encoding/
  - https://protobuf.dev/programming-guides/proto3/
  - https://www.rfc-editor.org/rfc/rfc9113.html
  - https://github.com/grpc/grpc-web
preQuestions:
  - "Sending the object `{\"id\":150}` as JSON takes 10 bytes. Roughly how many bytes does the same data take in protobuf: 3, 10 or 20?"
  - "A gRPC client calls a server without setting a deadline, and the server hangs. How long does the client wait: a 30-second default, 60 seconds, or possibly forever?"
---
# RPC & gRPC: protobuf, HTTP/2 streams and the 4 call types

## The problem: calling a function on another machine

Inside one service you call `userRepo.get(150)`: the arguments are in RAM and the result comes back immediately. Once the system is split into several services, that function lives on *another machine*. To call it you have to turn the arguments into bytes (**serialize**), send them over the network, have the other side turn the bytes back into objects (**deserialize**), run the function, and then do the same in reverse for the result.

**RPC** (Remote Procedure Call) is the idea of hiding all those steps behind an ordinary function call. You call `client.GetUser(req)` on a **stub** (a generated object with the same signature as the server's function), and the stub handles the networking.

**gRPC** is an RPC framework built on two things: **Protocol Buffers** (protobuf) to describe and encode data, and **HTTP/2** for transport. Compared with REST + JSON ([[be-016-rest|the REST lesson]]), it differs at both of these layers.

## Protobuf: contract first, compact bytes after

Protobuf is an **IDL** (Interface Definition Language): you describe your data and services in a `.proto` file, and the `protoc` tool generates both client and server code for many languages.

```protobuf
syntax = "proto3";

service UserService {
  rpc GetUser (GetUserRequest) returns (User);
}

message GetUserRequest {
  int32 id = 1;      // "1" is the field number, not a value
}

message User {
  int32 id = 1;
  string name = 2;
}
```

The `= 1`, `= 2` are **field numbers**: on the wire a field is identified by this number, *not* by its name. That is why the protobuf docs say a field number **must not change** once the message is in use.

### Encoding a message, byte by byte

For `GetUserRequest { id: 150 }`, protobuf writes exactly **3 bytes**: `08 96 01`.

1. **Tag** = `(field_number << 3) | wire_type`. Field 1 of type `int32` uses wire type 0 (**VARINT**) ⇒ `(1 << 3) | 0 = 8` ⇒ byte `08`.
2. **The value 150** is written as a **varint**: each byte uses 7 bits for data, and the most significant bit (MSB) is a **continuation bit**; 1 means "more bytes follow".
   - 150 = `1001 0110` (8 bits), which doesn't fit in 7 bits, so it is split into the low 7-bit group `001 0110` and the remainder `1`.
   - The low group goes first (little-endian), with MSB = 1: `1001 0110` = `0x96`.
   - The next group has MSB = 0 because it is the last byte: `0000 0001` = `0x01`.
   - Decoding: drop the MSBs and join the groups in reverse: `1` + `0010110` = `10010110` = 128 + 16 + 4 + 2 = 150.

JSON `{"id":150}` needs 10 bytes of text, including the word `"id"`; protobuf needs only 3 bytes because it doesn't send field names and small numbers make short varints. Field numbers 1–15 take a 1-byte tag and 16–2047 take 2 bytes, so frequently used fields should get small numbers.

You can run this yourself (plain Python, no libraries):

```python
def varint(n):
    out = []
    while True:
        b, n = n & 0x7F, n >> 7
        out.append(b | 0x80 if n else b)
        if not n:
            return " ".join(f"{x:02x}" for x in out)

print(varint(150))   # 96 01
print(varint(300))   # ac 02
print(hex((1 << 3) | 0))  # 0x8 -> tag of field 1, wire type VARINT
```

**Version compatibility**: when the server adds field 3 and an old client doesn't know about it, the old client treats it as an *unknown field* and skips it while parsing. A missing field reads as its default value (0, empty string, false). This lets the two sides upgrade at different times, as long as nobody changes or reuses a field number.

## HTTP/2: every call is a stream

HTTP/2 (RFC 9113) lets many requests run in parallel over **one** TCP connection. Its unit is the **stream**: "an independent, bidirectional sequence of frames" exchanged between client and server within one connection. Every frame has a fixed 9-byte header that includes the stream id; streams opened by the client use odd numbers (1, 3, 5…). Thanks to the stream id, frames from many calls can interleave without getting mixed up.

gRPC maps **one call = one stream**:

- Request headers: `:method POST`, `:path /UserService/GetUser`, `content-type: application/grpc`, `te: trailers`, and optionally `grpc-timeout` (e.g. `500m` = 500 milliseconds).
- Body: each protobuf message is wrapped in a **Length-Prefixed-Message**: a 1-byte compressed flag + a 4-byte length (big-endian) + the message. For the message above: `00 | 00 00 00 03 | 08 96 01`.
- The final result goes in the **trailers** (headers sent *after* the body): `grpc-status` and `grpc-message`. The spec requires the status to always be in the trailers, even on success (`grpc-status: 0`).

```mermaid
sequenceDiagram
  participant C as Client stub
  participant S as Server
  C->>S: HEADERS stream 1 - POST /UserService/GetUser, grpc-timeout 500m
  C->>S: DATA stream 1 - 00 00000003 089601
  S->>C: HEADERS stream 1 - status 200, content-type application/grpc
  S->>C: DATA stream 1 - User message
  S->>C: TRAILERS stream 1 - grpc-status 0
```

Note: HTTP/2 removes head-of-line blocking at the HTTP layer, but RFC 9113 states plainly that **TCP** head-of-line blocking remains: lose one TCP packet and every stream on the connection waits.

## The four call types

Because a stream is bidirectional and can carry many messages, gRPC has 4 kinds of method:

| Type | Declaration | Example use |
|---|---|---|
| Unary | `rpc Get(Req) returns (Res)` | fetch one user |
| Server streaming | `rpc List(Req) returns (stream Res)` | return a large result piece by piece |
| Client streaming | `rpc Upload(stream Req) returns (Res)` | send many chunks, get one summary |
| Bidirectional | `rpc Chat(stream Req) returns (stream Res)` | both sides read/write independently |

In bidirectional streaming the two directions are independent flows; message order *within* each direction is preserved.

## Deadlines and cancellation

According to the gRPC docs, **gRPC sets no deadline by default**: a client may wait "almost forever". Always set a realistic deadline on the client. When it expires, the client gets `DEADLINE_EXCEEDED` (code 4) and the server cancels the call on its side (`CANCELLED`), but the server code itself must stop the work it is doing, e.g. by periodically checking whether the call has been canceled. Cancellation does not roll back what has already been done.

The deadline is sent as the *remaining timeout* (`grpc-timeout`) rather than an absolute time, to avoid clock skew between machines. Some languages (Java, Go) **propagate** the deadline from an incoming request to outgoing requests automatically; others need it turned on by hand. That way a chain A → B → C doesn't keep doing useless work after A has given up.

## Why the browser can't call gRPC directly

JavaScript in the browser can't control HTTP/2 frames, and the gRPC docs say HTTP/2 framing is "not, and will never be" exposed directly by browsers. The workaround is **gRPC-Web**: a slightly different protocol that puts the trailers in the *body* (marked by the top bit of the flag byte) and needs a **proxy** (Envoy by default) to translate to real gRPC. gRPC-Web currently supports unary and server streaming (the latter only in `grpcwebtext` mode); client streaming and bidirectional are **not yet** supported.

## When to use it, when not

- **Good fit**: internal service-to-service calls, a strict contract, many languages, small payloads and many calls, streaming needs.
- **Poor fit**: public APIs for browsers or third parties (you need a proxy, it's hard to try with `curl`, binary bytes aren't human-readable), or places where URL-based HTTP caching matters (every gRPC call is a POST).
- REST + JSON is easy to debug, easy to cache and anyone can call it; gRPC trades that for speed and a contract enforced by dedicated tooling.

A quick test when the server has reflection enabled (illustrative output):

```bash
grpcurl -plaintext -d '{"id": 150}' localhost:50051 UserService/GetUser
# { "id": 150, "name": "An" }
```

## Summary to explain it back

- RPC hides serialization + networking behind a function call on a stub.
- Protobuf sends field number + varint instead of field name + text: `id=150` is only 3 bytes, `08 96 01`.
- One gRPC call = one HTTP/2 stream, a POST to `/Service/Method`, with the status in the trailers.
- 4 types: unary, server streaming, client streaming, bidirectional.
- No default deadline: always set one yourself. Browsers need gRPC-Web + a proxy.

## Roadmap.sh

> gRPC is a high-performance, open-source RPC (Remote Procedure Call) framework. Allows programs to execute procedures on remote computers like local functions. Developers don't need to handle remote interaction details, and client/server can use different programming languages.

— roadmap.sh, Backend Developer Roadmap. Links: [grpc.io](https://grpc.io/), [system-design-primer: RPC](https://github.com/donnemartin/system-design-primer#remote-procedure-call-rpc)
