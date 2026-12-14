---
id: be-006-browsers-and-how-they-work
domain: be
title: "How browsers work: from URL to pixels"
order: 6
section: Internet
roadmap: https://roadmap.sh/backend
sources:
  - https://developer.mozilla.org/en-US/docs/Web/Performance/Guides/How_browsers_work
  - https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/script
  - https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Cache-Control
  - https://www.rfc-editor.org/rfc/rfc6928.html
  - https://v8.dev/docs
  - https://curl.se/docs/manpage.html
  - https://web.dev/articles/howbrowserswork
preQuestions:
  - "You type an HTTPS URL for the first time (TLS 1.3, no existing connection). Before the browser is allowed to send the request, how many round trips to the server does it take: 0, 2 or 5?"
  - "A `<script src=\"app.js\">` tag (no async/defer) sits in the middle of `<body>`. Does the HTML below it appear before app.js has finished downloading and running?"
---
# How browsers work: from URL to pixels

## Why a backend dev needs to know this

You return a 200 OK in 30 ms, yet the user stares at a blank page for 3 seconds. Where did the time go? Mostly *after* your server: in the network, in the browser parsing HTML, waiting for CSS, running JavaScript. Many backend decisions (cache headers, payload size, number of domains, the order of resources in the HTML) decide whether the page shows up fast or slow.

A **browser** is a program with many parts: the UI (address bar, back button), **networking** (sending HTTP), the **rendering engine** (turning HTML/CSS into pixels: **Blink** in Chrome, **Gecko** in Firefox, **WebKit** in Safari), the **JavaScript engine** (running JS: Chrome's **V8**, which is also Node.js's engine), and storage (cookies, localStorage, cache).

## Phase 1: navigation, getting the first byte of HTML

```mermaid
flowchart TD
  U["Type URL"] --> D["DNS: domain name to IP"]
  D --> T["TCP handshake: 1 RTT"]
  T --> S["TLS handshake: 1 RTT with TLS 1.3"]
  S --> R["Send HTTP GET, server processes"]
  R --> B["First HTML byte arrives: TTFB"]
  B --> P["Parse HTML into the DOM"]
  P --> C["Find CSS, JS, images: fetch more"]
  C --> RT["Style, Layout, Paint, Composite"]
```

1. **DNS**: turn `shop.example.com` into an IP address (details in [[be-005-dns|DNS]]). MDN notes that every **distinct hostname** the page references (image CDN, API, fonts, analytics) needs its own DNS lookup.
2. **TCP handshake**: SYN, SYN-ACK, ACK, costing 1 RTT (mechanism in [[sd-007-tcp-udp|TCP & UDP]]).
3. **TLS handshake** for HTTPS: per MDN, a full TLS 1.3 handshake costs **1 round trip** and TLS 1.2 costs **2**. Added up, a new connection needs **2 RTTs (TLS 1.3) or 3 RTTs (TLS 1.2)** before the browser may send the request. At an RTT of 100 ms, that's 200–300 ms of doing nothing useful.
4. **HTTP request/response** (see [[be-003-what-is-http|HTTP]]): the server processes it and sends the first byte. That moment is called **TTFB** (time to first byte).

### The 14 KB rule

A new TCP connection can't send at full speed right away: **slow start** limits how much data goes out in the first flight. RFC 6928 allows an initial window of up to `min(10*MSS, max(2*MSS, 14600))`, i.e. about **14,600 bytes** (an upper bound, not a requirement). That's why MDN advises putting everything needed to start painting (at least the HTML and the page-skeleton CSS) in the **first 14 KB** (compressed). A 200 KB HTML page stuffed with embedded JSON needs several more RTTs before the browser has enough to paint.

## Phase 2: parsing, from bytes to trees

The browser **doesn't wait for the HTML to finish downloading**; it parses incrementally as chunks arrive.

- **DOM** (Document Object Model): the HTML is tokenized and built into a tree of nodes (`html` → `body` → `div` → …). JS reads and modifies the page through this tree.
- **Preload scanner**: while the main parser is busy, a secondary parser skims ahead through the HTML looking for `<link rel=stylesheet>`, `<script src>`, fonts and images, and **starts fetching them early**.
- **CSSOM**: CSS is parsed into a separate tree of rules. The DOM and CSSOM are two independent structures.

### What blocks what

- **CSS is render-blocking**: the browser won't paint without the CSS (to avoid a flash of unstyled content). Per MDN, waiting for CSS doesn't block HTML parsing, but it **does block JavaScript execution**, because a script may ask for an element's styles.
- **A plain `<script>` is parser-blocking**: MDN says a script without `async`, `defer` or `type="module"` is "fetched and executed immediately before the browser continues to parse the page". The parser stops at that tag: it must download (extra RTTs if it's on another domain) and finish running before moving on. Answering the opening question: the HTML below has to wait.
- **`defer`**: downloads in parallel, runs **after parsing finishes**, in **document order**, before the `DOMContentLoaded` event.
- **`async`**: downloads in parallel, runs **as soon as it's downloaded** (possibly interrupting parsing), with **no ordering guarantee**. Good for independent scripts like analytics.
- `type="module"`: behaves like `defer` by default.

```html
<head>
  <link rel="stylesheet" href="/assets/app.3f9a1c.css"> <!-- render-blocking -->
  <script defer src="/assets/app.8b2e44.js"></script>   <!-- doesn't block parsing -->
  <script async src="https://analytics.example/a.js"></script>
</head>
```

## Phase 3: JavaScript and the main thread

The **JS engine** (V8 has the **Ignition** interpreter and several compiler tiers, the top one being **TurboFan**) compiles and runs JS. The key point: most of the page's work (running JS, computing styles, layout, paint) happens on **one main thread**, which finishes one task before starting the next. MDN: for smooth scrolling and animation, each frame has only **16.67 ms** (60 frames per second). A JS function that runs for 1.5 seconds means 1.5 seconds in which the page ignores clicks.

## Phase 4: the rendering pipeline

1. **Style**: combine the DOM and CSSOM into the **render tree**, containing only what is displayed (`<head>` and `display: none` elements are left out; `visibility: hidden` elements stay because they still take up space).
2. **Layout**: compute the size and position of every node. Recomputing later is called **reflow**, and reflow triggers a repaint. Images without declared `width`/`height` cause a reflow when they arrive.
3. **Paint**: draw text, colors, borders and images into pixels, possibly split into several **layers**.
4. **Composite**: stack the layers in the right order, usually with the GPU. Changes that only affect compositing (like `transform`, `opacity`) are cheaper than changes that trigger layout.

After that, JS runs in response to user events, and each `fetch()` to your API goes through the DNS → TCP → TLS → HTTP cycle again (usually reusing an existing connection).

## What this means for a backend dev

- **The right cache headers for each kind of resource** (details in [[be-028-http-caching|HTTP caching]]):
  - Static files with a hash in the name (`app.8b2e44.js`): `Cache-Control: max-age=31536000, immutable`. When the content changes, the URL changes, so it can be cached forever.
  - The HTML entry point: `Cache-Control: no-cache`. Note that `no-cache` **still allows storing** but forces **revalidation with the server before every use**; to forbid storing entirely (sensitive data) use `no-store`.
  - Personal data after login: `private`, so shared caches (CDNs, proxies) don't store it.
- **Small payloads**: enable compression (gzip/brotli), don't embed huge JSON in the HTML, paginate APIs. Going past the first ~14 KB costs at least 1 more RTT; after that the cwnd doubles every RTT (~29 KB, ~58 KB…), so 200 KB needs about 4 RTTs.
- **Few hostnames, reused connections**: every new domain = DNS + TCP + TLS. Keep-alive and HTTP/2 let many requests share one connection.
- **TTFB is your part**: slow queries, N+1, synchronous calls to external services all add directly to the blank-page time.

## Runnable example: measure each phase with curl

```bash
curl -s -o /dev/null -w "dns=%{time_namelookup} tcp=%{time_connect} tls=%{time_appconnect} ttfb=%{time_starttransfer} total=%{time_total} bytes=%{size_download}\n" https://example.com
```

Illustrative output (one real run on 12 Dec 2026 over HTTP/2, rounded; your numbers will differ):

```
dns=0.004 tcp=0.015 tls=0.045 ttfb=0.065 total=0.066 bytes=577
```

Per the curl man page, every timestamp is measured **from the start**, so you have to subtract: TCP took `0.015 − 0.004` ≈ 0.011 s (roughly 1 RTT), TLS took `time_appconnect − time_connect` (≈ 0.030 s here; more than 1 RTT because it also includes crypto work and sending and verifying the certificate), and server think time + the trip back for the first byte took `ttfb − tls`. Try adding `-H 'Accept-Encoding: gzip'` against a large page to watch `bytes` shrink. In Chrome DevTools, the Network tab → select a request → **Timing** shows the same phases.

## Summary to explain it back

- A new HTTPS connection: DNS + 1 RTT for TCP + 1 RTT for TLS 1.3 before the request goes out (HTTP/3 over QUIC combines transport + TLS: 1 RTT).
- The first 14 KB arrive in slow start's first flight: put the HTML + skeleton CSS there.
- HTML → DOM, CSS → CSSOM; CSS blocks rendering, plain scripts block the parser; use `defer`/`async`.
- Style → Layout → Paint → Composite, all competing for one main thread.
- The backend decides: cache headers, payload size, number of hostnames, TTFB.

## Roadmap.sh

> Web browsers interpret HTML, CSS, and JavaScript to render web pages. Modern browsers use rendering engines (Blink, Gecko, WebKit) and JavaScript engines, offering features like tabs, bookmarks, extensions, and security through sandboxing and HTTPS enforcement.
>
> — roadmap.sh, Backend: Browsers and how they work?

Node links: [MDN: How browsers work](https://developer.mozilla.org/en-US/docs/Web/Performance/How_browsers_work), [Ramotion: What is a web browser](https://www.ramotion.com/blog/what-is-web-browser/), [Video](https://www.youtube.com/watch?v=5rLFYtXHo9s).
