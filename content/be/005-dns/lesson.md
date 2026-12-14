---
id: be-005-dns
domain: be
title: "DNS: from domain name to IP address"
order: 5
section: Internet
roadmap: https://roadmap.sh/backend
sources:
  - https://www.rfc-editor.org/rfc/rfc1034
  - https://www.rfc-editor.org/rfc/rfc1035
  - https://www.rfc-editor.org/rfc/rfc9499
  - https://www.rfc-editor.org/rfc/rfc2308
  - https://www.rfc-editor.org/rfc/rfc3596
  - https://root-servers.org/
preQuestions:
  - "You type `api.shop.vn` for the first time. Does your machine ask `shop.vn`'s server directly, or does it have to go through several other servers first? Guess how many hops."
  - "You change your domain's A record to a new server's IP at 10:00, with a TTL of 3600. At 10:05 some users still reach the old server. Is that the DNS provider's fault, or normal?"
---
# DNS: from domain name to IP address

## The problem: machines know numbers, people remember names

To send packets, a machine needs an **IP address** (e.g. `104.20.23.154`), see [[be-002-how-does-the-internet-work|How the Internet works]]. People remember `example.com`. **DNS** (Domain Name System) is the lookup system that turns names into IPs (and many other kinds of data).

DNS can't be one giant file on one server: hundreds of millions of names, constantly changing, with the whole world asking at once. So DNS is designed as a **hierarchical tree, with delegated management and caching everywhere**.

## The name tree and delegation

Reading a domain name **from right to left** walks down from the root of the tree:

- **Root**: the empty label, i.e. the trailing dot we usually drop: `api.shop.vn.`
- **TLD** (Top-Level Domain): `vn`, `com`, `org`…
- Then `shop.vn`, then `api.shop.vn`.

Each level doesn't hold the data of the level below; it only holds a **delegation**: a record saying "the `shop.vn` part of the tree is managed by name servers X and Y". The part of the tree one party manages is called a **zone**. The server holding a zone's original data is the **authoritative server**: it answers from its own data, not from a cache.

The root knows who manages `vn`; `vn`'s servers know who manages `shop.vn`; only `shop.vn`'s servers know the IP of `api.shop.vn`.

## Four roles in one resolution

- **Stub resolver**: the library in your OS. It does *not walk* the tree itself; it just sends the question to another resolver and waits for the answer.
- **Recursive resolver**: the server that does the asking on your behalf (your ISP's, your company's, or a public one like `8.8.8.8`, `1.1.1.1`). It does all the steps and **caches** the results.
- **Root servers**: there are **13 identities** (named `a.root-servers.net` through `m.root-servers.net`) run by **12 organizations**, but each identity runs in many places: root-servers.org lists **2058 instances** (Dec 2026). So "the world has only 13 root servers" is wrong.
- **TLD servers and the domain's authoritative servers.**

Two answer styles (RFC 1034):

- **Recursive mode**: "let me go ask and bring you the final answer". The stub gets this kind of answer from the recursive resolver.
- **Iterative mode**: "I don't know, but go ask that server" (a **referral**). Root and TLD servers answer this way.

```mermaid
sequenceDiagram
  participant S as Stub resolver in the OS
  participant R as Recursive resolver
  participant Root as Root server
  participant T as TLD server .com
  participant A as Authoritative example.com
  S->>R: example.com A?
  Note over R: cache miss
  R->>Root: example.com A?
  Root-->>R: referral, ask gtld-servers.net
  R->>T: example.com A?
  T-->>R: referral, ask ns.cloudflare.com
  R->>A: example.com A?
  A-->>R: 104.20.23.154, TTL 300, aa flag
  R-->>S: 104.20.23.154
  Note over R: cache for 300 seconds
```

Before asking the resolver, the browser and OS also check their own caches and the `/etc/hosts` file. Some home routers cache too (depends on the device). DNS runs on **port 53**, mostly over UDP; the original RFC 1035 limits UDP messages to 512 bytes, and anything larger sets the **TC** (truncated) flag so the client retries over TCP. Today the EDNS extension allows larger UDP packets.

## Walk the steps yourself with `dig`

`dig` asks a specific server with `@server`; `+norecurse` tells the server not to ask on our behalf, so we walk the tree ourselves like a recursive resolver would. The output below is from a real run on 12 Dec 2026, trimmed and illustrative (IPs and server names may change):

```bash
# Step 1: ask the root. It doesn't know example.com, it just refers us to the .com TLD
dig @a.root-servers.net example.com A +norecurse
# com.   172800  IN  NS  l.gtld-servers.net.
# com.   172800  IN  NS  j.gtld-servers.net.   ...

# Step 2: ask the .com TLD. It refers us to example.com's name servers
dig @a.gtld-servers.net example.com A +norecurse
# example.com.  172800  IN  NS  hera.ns.cloudflare.com.
# example.com.  172800  IN  NS  elliott.ns.cloudflare.com.

# Step 3: ask the authoritative server. A real answer
dig @hera.ns.cloudflare.com example.com A +norecurse
# ;; flags: qr aa; ...
# example.com.  300  IN  A  104.20.23.154
# example.com.  300  IN  A  172.66.147.243
```

Reading the output:

- Each line is a **resource record** (RR): `name  TTL  class  type  value`.
- The delegations at the root and TLD have a TTL of **172800 seconds = 2 days**: name server lists rarely change, so they can be cached for a long time.
- The final A records have a TTL of **300 seconds**: the domain owner wants to be able to change IPs quickly.
- The **`aa`** (authoritative answer) flag means the answer came from the authoritative server, not from a cache.

In practice you just type `dig example.com` and the resolver does all three steps.

## Caching and TTL: why a DNS change "hasn't taken effect"

The **TTL** (Time To Live) is a 32-bit integer in **seconds**: the maximum time a record may sit in a cache before it must be asked for again. TTL = 0 means use it for this query only, don't cache.

Consequence for the second pre-question: any resolver that cached the old record at 9:59 with TTL 3600 will keep returning the old IP until around 10:59. That's not a bug, it's the design. There's no way to "clear the world's cache". The standard procedure when moving servers:

1. Some hours before the change (at least the old TTL), lower the TTL, e.g. to 60.
2. Change the A record to the new IP and keep the old server running for a while.
3. Once things are stable, raise the TTL again.

**"Doesn't exist"** answers (**NXDOMAIN**, and also "the name exists but has no record of this type", e.g. no AAAA) are cached too; this is **negative caching** (RFC 2308). The cache time is the smaller of the **SOA** record's TTL and its MINIMUM field. Consequence: if you looked up a subdomain *before* creating it, resolvers may keep saying "doesn't exist" for a while after you create it.

## Common record types

| Type | Value | Used for |
|---|---|---|
| **A** | IPv4 (32 bits) | name → IPv4 |
| **AAAA** | IPv6 (128 bits) | name → IPv6 |
| **CNAME** | another name | alias: "go ask that other name" |
| **MX** | preference + mail server name | receiving email; **the lower number wins** |
| **NS** | name server name | delegating a zone |
| **TXT** | any string | domain verification, SPF… |
| **SOA** | zone information | top of the zone, holds MINIMUM for negative caching |

Two common stumbling blocks:

- **A CNAME can't coexist with other records**: RFC 1034 says that if a name has a CNAME, it must have no other data. That's why you can't put a CNAME at the **zone apex** (bare `shop.vn`), which must have SOA and NS records. Providers have their own features to work around this (ALIAS, CNAME flattening), depending on the provider.
- A CNAME costs an extra lookup. Example: `dig www.github.com` returns `CNAME github.com.` and then the `A` record of `github.com`.

## When to suspect DNS while debugging

- "It works on my machine but not yours": different resolvers or different caches. Compare `dig @8.8.8.8 name` with `dig @1.1.1.1 name`.
- You deployed to a new IP but still see the old version: wait out the TTL, or check `/etc/hosts`.
- DNS is also a traffic distribution tool: one name returning several IPs (like `example.com` above), or a CDN returning an IP close to the user (or using anycast: the same IP everywhere), see [[sd-032-cdn|CDN]].

Only once it has an IP does the browser open a connection and send the request, see [[be-003-what-is-http|HTTP]].

## Summary to explain it back

- DNS is a hierarchical tree: root → TLD → domain, each level only delegating to the one below.
- The stub asks a recursive resolver; the resolver asks the root, TLD and authoritative server (getting referrals at the first two hops), then caches.
- TTL is in seconds and decides how long a DNS change takes to reach everyone; "doesn't exist" answers are cached too.
- A/AAAA return IPs, CNAME is an alias (not at the apex), MX lower number wins, NS is delegation.

## Roadmap.sh

> DNS (Domain Name System) translates human-readable domain names into IP addresses. Uses hierarchical structure with root servers, TLD servers (.com, .org), authoritative servers, and local DNS servers. Essential for internet functionality, enabling memorable names instead of IP addresses.
>
> — roadmap.sh, Backend Developer roadmap
