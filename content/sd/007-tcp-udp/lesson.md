---
id: sd-007-tcp-udp
domain: sd
title: "TCP & UDP: the reliable pipe and the fire-and-forget letter"
order: 7
section: Communication
roadmap: https://roadmap.sh/system-design
sources:
  - https://www.rfc-editor.org/rfc/rfc9293.html
  - https://www.rfc-editor.org/rfc/rfc768.html
  - https://www.rfc-editor.org/rfc/rfc5681.html
  - https://www.rfc-editor.org/rfc/rfc6928.html
  - https://www.rfc-editor.org/rfc/rfc9000.html
  - https://www.rfc-editor.org/rfc/rfc9114.html
  - https://man7.org/linux/man-pages/man8/ss.8.html
preQuestions:
  - "Client and server are 100 ms apart each way (RTT 200 ms). You open a new TCP connection and send a request: at minimum, how long must the client wait before the first byte of the request is allowed to go out?"
  - "A packet in the middle of a TCP flow is lost. Are the packets after it (which reached the receiving machine safely) handed to the application right away?"
---
# TCP & UDP: the reliable pipe and the fire-and-forget letter

## The problem: the IP network only promises to "try"

The IP layer (see [[be-002-how-does-the-internet-work|How the Internet works]]) moves individual **packets** from one machine to another on a *best effort* basis: packets can be lost, duplicated, or arrive out of order because they took different paths. IP also only knows about *machines*, not which *program* on that machine.

The **transport** layer sits right above IP to solve two things:

1. **Ports**: a 16-bit number identifying which program receives the data (Postgres listens on 5432, HTTPS on 443…). Both TCP and UDP have ports.
2. **Reliability**: whether data must be guaranteed to arrive complete and in order. This is where TCP and UDP part ways.

- **TCP** (RFC 9293): in the RFC's words, provides "a reliable, in-order, byte-stream service". The application writes bytes in one end, and the other end reads out exactly those bytes, in order, or gets a connection error.
- **UDP** (RFC 768): a header of just **8 bytes** (source port, destination port, length, checksum). The RFC says it plainly: "delivery and duplicate protection are not guaranteed". Each send is an independent **datagram**, like dropping a letter in a mailbox.

## TCP mechanism 1: the three-way handshake

TCP numbers **every byte** with a **sequence number** (32-bit). Each side picks a random starting number called the **ISN** (Initial Sequence Number); the RFC requires it to be unguessable from outside, so others can't inject forged packets into the connection. The handshake lets both sides learn each other's ISN:

```mermaid
sequenceDiagram
  participant C as Client
  participant S as Server port 443
  C->>S: SYN seq=x
  S->>C: SYN-ACK seq=y ack=x+1
  C->>S: ACK ack=y+1
  Note over C,S: ESTABLISHED, after 1 RTT
  C->>S: data seq=x+1, e.g. HTTP request
  S->>C: ACK + data
```

- **SYN** = "here's my ISN". **ACK number** = "the next byte I'm waiting for".
- The client can send data along with the final ACK, so the cost is **1 RTT** (round-trip time: there and back) before the first request byte. With an RTT of 200 ms, every new connection spends 200 ms just saying hello; HTTPS adds a TLS handshake on top. That's why **connection pools** and **keep-alive** exist: reuse connections instead of opening new ones.

A connection is identified by the 4-tuple **(source IP, source port, destination IP, destination port)**. Several connections from the same machine to the same `server:443` differ only in their source port.

Closing uses FIN/ACK in each direction. The side that closes first enters **TIME-WAIT** and must wait **2×MSL** (Maximum Segment Lifetime); RFC 9293 takes MSL = 2 minutes, i.e. 4 minutes (real operating systems usually use a shorter value, depending on the OS). A server that opens and closes thousands of short connections per second will see a great many TIME-WAIT sockets, one more reason to reuse connections.

## TCP mechanism 2: reliability through ACKs and retransmission

- The receiver ACKs with the next byte it needs. If the sender gets no ACK within the **RTO** (retransmission timeout, computed from measured RTT), it **resends**.
- If the receiver sees a gap (it has packet 5 but packet 4 is missing), it keeps sending ACKs saying "still waiting for packet 4". Per RFC 5681, **3 duplicate ACKs** in a row signal a loss, and the sender does a **fast retransmit** immediately without waiting for the RTO.
- The receiver **holds the later packets** in a buffer and does *not hand them to the application* until the gap is filled. This is **head-of-line blocking**: one lost packet makes every byte behind it wait, even though they've already arrived. Answering the opening question: no, they wait.

## TCP mechanism 3: flow control and congestion control

Two "valves" limit how much data can be in flight (sent but not yet ACKed). RFC 5681: the sender must not exceed **min(rwnd, cwnd)**.

- **rwnd** (receive window), **flow control**: in every ACK, the receiver advertises "my buffer has room for N bytes". If the application reads slowly (e.g. a slow consumer), rwnd shrinks to 0 and the sender stops. It protects the *receiving machine*.
- **cwnd** (congestion window), **congestion control**: the sender's own estimate of how much the *network* can take. It protects *the path in between*.
  - **Slow start**: start small. RFC 6928 allows an initial window of up to `min(10*MSS, max(2*MSS, 14600))`, about 10 segments ≈ 14,600 bytes with an MSS of 1460 (an upper bound, not a requirement). Each ACK grows cwnd, so cwnd roughly **doubles every RTT**.
  - Once cwnd passes **ssthresh**: switch to **congestion avoidance**, growing only about **1 segment per RTT**.
  - On packet loss: cut back hard (fast recovery sets ssthresh = max(FlightSize/2, 2*SMSS)); if it comes to a timeout, cwnd drops to **1 segment** and slow start begins again. (This is the Reno-style behavior in RFC 5681; real algorithms such as CUBIC, the Linux default, back off less, depending on the OS.)

Practical consequence: a new connection *cannot* use the full bandwidth right away. A 14 KB response comes back in 1 RTT; a 1 MB response needs many RTTs for cwnd to grow. Small payloads and reusing "warm" connections (where cwnd is already large) both cut latency.

## UDP: no handshake, no retransmission

UDP only adds ports and a checksum on top of IP. No handshake (the first packet goes out immediately), no ACKs, no ordering, no congestion control. The application handles whatever it needs itself, or accepts the loss. Message boundaries are preserved: send one 500-byte datagram and the other side receives exactly one 500-byte datagram (TCP, by contrast, is a stream with no boundaries, so the application must frame its own messages).

| | TCP | UDP |
|---|---|---|
| Setup | Handshake, costs 1 RTT | None, send immediately |
| Reliability, ordering | Yes (ACKs, retransmission, reordering) | No |
| Unit | Byte stream | Independent datagrams |
| Rate control | rwnd + cwnd | None built in |
| Minimum header | 20 bytes | 8 bytes |

## When to use which

- **TCP**: when losing a single byte means a wrong result. HTTP/1.1 and HTTP/2, database connections, SSH, file transfers, message brokers.
- **UDP**: when *old* data is *useless* data, or when a small request–response isn't worth a 1-RTT handshake. Voice/video calls, real-time games (a position from 100 ms ago doesn't need resending), ordinary DNS queries (see [[be-005-dns|DNS]]), fire-and-forget metrics.

### A note on QUIC and HTTP/3

**QUIC** (RFC 9000) runs on UDP but rebuilds reliability and congestion control itself, and **folds the TLS handshake into the transport handshake**. It has many independent **streams** in one connection; RFC 9000 says QUIC makes no ordering guarantee across streams, so a loss on one stream doesn't block the others, removing head-of-line blocking at the transport layer. A connection is identified by a **connection ID** instead of the 4-tuple, so a phone switching from Wi-Fi to 4G keeps its connection (connection migration). **HTTP/3** (RFC 9114) is simply HTTP running over QUIC.

## Runnable example: open a TCP and a UDP connection yourself

Terminal 1 is the server, terminal 2 the client. On macOS use the built-in `nc`; on Linux the `-l` syntax may differ between `nc` variants (some need `nc -l -p 9000`).

```bash
# TCP
nc -l 9000                 # terminal 1: listen on port 9000
nc 127.0.0.1 9000          # terminal 2: handshake done, type text and press Enter, the other side receives it

# UDP: no connection, typing sends a datagram
nc -u -l 9001              # terminal 1
nc -u 127.0.0.1 9001       # terminal 2
```

Kill the TCP server: the client knows immediately that the connection is closed. Kill the UDP server: the client keeps "sending", and usually nobody tells it anything (depending on the OS and `nc` variant, it may get "connection refused" via ICMP port unreachable).

On Linux, inspect sockets with `ss` (macOS: `netstat -an -p tcp`):

```bash
ss -tln                         # TCP sockets listening, numeric ports
ss -tan state established       # connections that finished the handshake
ss -tan state time-wait | wc -l # count TIME-WAIT sockets
ss -ti                          # internal info: rtt, cwnd...
```

Illustrative output:

```
State   Recv-Q Send-Q  Local Address:Port   Peer Address:Port
ESTAB   0      0       10.0.0.5:5432        10.0.0.7:51834
```

## Summary to explain it back

- TCP = reliable, in-order byte stream; you pay with a 1-RTT handshake, head-of-line blocking and slow start.
- Reliability comes from sequence numbers + ACKs + retransmission (RTO, 3 duplicate ACKs).
- rwnd protects the receiver, cwnd protects the network; send at most min(rwnd, cwnd).
- UDP = datagrams with an 8-byte header and no guarantees; suits real-time data or small queries.
- QUIC = TCP-style reliability built on UDP, independent streams, TLS built in; the foundation of HTTP/3.

## Roadmap.sh

> TCP, or Transmission Control Protocol, is a connection-oriented protocol that guarantees reliable, ordered delivery of data between two systems. It establishes a connection before sending data and manages retransmission of lost packets and flow control. Applications that need guaranteed delivery, like file transfers or web traffic, typically rely on TCP.
>
> — roadmap.sh, System Design: TCP

Node links: [system-design-primer: TCP](https://github.com/donnemartin/system-design-primer#transmission-control-protocol-tcp), [Gaffer on Games: UDP vs TCP](https://gafferongames.com/post/udp_vs_tcp/).
