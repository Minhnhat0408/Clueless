---
id: be-002-how-does-the-internet-work
domain: be
title: "How the Internet works: packets, IP and routers end to end"
order: 2
section: Internet
roadmap: https://roadmap.sh/backend
sources:
  - https://www.rfc-editor.org/rfc/rfc1122
  - https://www.rfc-editor.org/rfc/rfc791
  - https://www.rfc-editor.org/rfc/rfc1812
  - https://www.rfc-editor.org/rfc/rfc1918
  - https://www.rfc-editor.org/rfc/rfc1930
  - https://www.rfc-editor.org/rfc/rfc4271
  - https://developer.mozilla.org/en-US/docs/Learn_web_development/Howto/Web_mechanics/How_does_the_Internet_work
preQuestions:
  - "Your laptop in Hanoi sends a request to a server in Tokyo. Is there one 'line' connecting the two machines for the whole connection, or is the data chopped into pieces that each find their own way?"
  - "A router along the way is overloaded and drops your packet. Who notices and resends it: that router, the IP protocol, or something else?"
---
# How the Internet works: packets, IP and routers end to end

## The problem: connecting billions of machines with nobody in charge of the whole

In a small network (your home Wi-Fi, called a **LAN**), machines talk to each other through a **switch**: the switch remembers the hardware address (**MAC address**) of each machine plugged into it. This doesn't scale to the whole world: no switch can remember billions of addresses, and a MAC address says nothing about *where* a machine is.

The Internet solves this by **connecting networks to each other** (a "network of networks"): each network runs itself, and networks are joined by **routers**. That takes three ideas: data is cut into **packets**, each packet carries a structured **IP address**, and each router only needs to know the **next step**.

## Packets: cut it up, send it piece by piece

The Internet doesn't hold a dedicated "line" for you for the whole call like old telephones did (that model is called **circuit switching**). It uses **packet switching**: the data (an HTTP request, a file) is cut into **packets**, each with a **header** holding the source address, destination address and some control information, plus the data itself (the **payload**). Routers handle each packet independently; two packets of the same file can take two different paths and arrive out of order.

The benefits: links are shared by millions of people at once, and if one stretch of cable is cut, later packets simply take another path.

## Layers: one job each, nested inside each other

RFC 1122 splits the Internet protocol suite (**TCP/IP**) into four layers:

| Layer | Job | Examples |
|---|---|---|
| **Application** | what the data means | HTTP, DNS, SMTP |
| **Transport** | connects two *programs* (via **ports**), reliable or not | TCP, UDP |
| **Internet** | moves packets from the source *machine* to the destination *machine* across many networks | IP, ICMP |
| **Link** | pushes bits across *one* physical hop (cable, Wi-Fi) | Ethernet, Wi-Fi |

When sending, each layer wraps the data from the layer above in its own header (**encapsulation**): the HTTP request sits inside a TCP segment (adding source/destination ports), the segment sits inside an IP packet (adding source/destination IPs and TTL, a hop counter, see below), and the packet sits inside an Ethernet/Wi-Fi frame (adding the MAC of the next hop). The laptop learns the home router's MAC through **ARP**: it asks the whole LAN "who has IP 192.168.1.1?" and gets the MAC back. The receiver unwraps in reverse.

```mermaid
flowchart LR
  A["HTTP request"] --> B["TCP header + HTTP"]
  B --> C["IP header + TCP + HTTP"]
  C --> D["Frame header + IP + TCP + HTTP"]
```

The key point: **a router only looks as far as the Internet layer**. It reads the destination IP and doesn't care whether there's HTTP or anything else inside.

## IP addresses and routers: only the next step matters

An **IPv4 address** is 32 bits, written as 4 numbers from 0–255 (`104.20.23.154`). Unlike a MAC, an IP is **hierarchical**: machines on the same network share a leading part called the **prefix**. The notation `104.20.0.0/16` means "every address whose first 16 bits match `104.20`". IPv6 uses 128-bit addresses with the same prefix idea.

Each router has a **routing table**: a list of "prefix → hand it to which next router". When a packet arrives, the router:

1. Reads the destination IP.
2. Finds the entries whose prefix matches and picks the **longest match** (the most specific). For example, with both `104.0.0.0/8` and `104.20.0.0/16`, `104.20.23.154` follows the `/16` entry.
3. **Decrements the TTL** by at least 1. If the TTL reaches 0, it drops the packet. TTL (Time To Live) is a counter in the IP header so that a packet stuck in a loop doesn't live forever.
4. Sends the packet on to the next hop.

Most routers have a **default route** entry `0.0.0.0/0` (matches every address, prefix length 0), used only when nothing more specific matches: your home router sends everything up to the ISP this way.

No router knows the whole path. Each **hop** is just a local decision, and the packet reaches its destination through a chain of such decisions.

**IP is "best effort"**: RFC 791 says plainly that IP has *no* reliability mechanism. Packets can be lost, duplicated, or reordered. Detecting loss and resending is the job of **TCP** at the two ends (sequence numbers, ACKs, retransmission), not of the routers. Details in [[sd-007-tcp-udp|TCP & UDP]].

## Leaving home: private IPs, NAT and the ISP

Your laptop usually has an IP like `192.168.1.15`. This is a **private IP**: RFC 1918 reserves three ranges, `10.0.0.0/8`, `172.16.0.0/12` and `192.168.0.0/16`, for internal networks; they are not routed on the public Internet. Your home router does **NAT**: it replaces the private source IP with its own **public IP** on the way out and remembers the mapping to translate back when the response returns. Because many machines share one public IP, the router also rewrites the **source port** and keeps a table `(private IP, port) ↔ (public IP, new port)`; whichever port a response comes back to tells it which machine to translate back to (this form is called NAPT/PAT).

The home router connects up to an **ISP** (Internet Service Provider): a company that runs a large network of routers and connects to other ISPs' networks.

## Between providers: AS and BGP

The network of an ISP, a cloud or a large company is an **Autonomous System (AS)**: a group of IP prefixes run by one (or a few) operators with **a single clearly defined routing policy** (RFC 1930). Each AS has its own number (ASN).

ASes tell each other "these are the prefixes I can reach" using **BGP** (Border Gateway Protocol). Each announcement carries an **AS path**: the list of ASes that route passes through. Each AS's border routers choose routes based on the AS path *and* business policy (which path is cheaper, which partner), not necessarily the shortest geographic distance. Border routers learn routes to other ASes via BGP; routers inside an AS learn internal routes via other protocols (e.g. OSPF), and the routing table above is built from both.

## One full round trip

```mermaid
flowchart LR
  L["Laptop 192.168.1.15"] --> H["Home router: NAT"]
  H --> I["ISP network"]
  I -->|"BGP picks route"| X["Transit AS"]
  X --> S["Server's network"]
  S --> V["Server 104.20.23.154"]
```

When you open `https://example.com`:

1. **DNS** turns the name into an IP, see the [[be-005-dns|DNS lesson]].
2. The OS opens a **TCP** connection to that IP, port 443.
3. Each packet goes laptop → home router (NAT) → ISP → various ASes → the server's network, with every hop decrementing the TTL.
4. The server unwraps the layers, reads the **HTTP request** and sends the response back the other way, see the [[be-003-what-is-http|HTTP lesson]].

## See the hops yourself: `traceroute`

`traceroute` exploits the TTL: it sends packets with TTL = 1, then 2, 3…; the router that brings the TTL to 0 sends back an ICMP "time exceeded" message, revealing that hop's address. On Windows the command is `tracert`.

```bash
traceroute -n -m 15 -q 1 example.com
```

Sample output (from one real run, trimmed with a few hops removed; IPs depend on your network):

```text
 1  192.168.0.1      4.390 ms   <- home router (private IP)
 2  118.155.198.251  15.806 ms  <- into the ISP network
 3  27.86.46.209     7.031 ms
 5  210.171.225.229  7.384 ms
 6  *                           <- router doesn't answer ICMP
 7  103.22.201.23    7.933 ms
 8  104.20.23.154    7.667 ms   <- destination reached
```

A `*` line does not mean the network is broken: many routers are configured not to send ICMP, and packets still pass through them normally.

## Summary to explain it back

- The Internet is a network of networks, joined by routers.
- Data is cut into packets; each layer (application, transport, internet, link) adds its own header.
- A router reads only the destination IP, looks up the longest matching prefix in its routing table, decrements the TTL and forwards to the next hop.
- IP is best effort; TCP at the two ends handles reliability.
- Private IP + NAT to reach the ISP; between ASes, BGP exchanges prefixes and AS paths.

## Roadmap.sh

> The Internet is a global network of interconnected computers using TCP/IP protocols. Requests travel through ISPs to DNS servers for domain-to-IP translation, then are routed across networks via routers to destination servers. Enables dynamic, decentralized global communication.
>
> — roadmap.sh, Backend Developer roadmap
