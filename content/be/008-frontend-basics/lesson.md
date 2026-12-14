---
id: be-008-frontend-basics
domain: be
title: "Frontend basics: HTML, CSS and JS seen from the backend"
order: 8
section: Frontend Basics
roadmap: https://roadmap.sh/backend
sources:
  - https://developer.mozilla.org/en-US/docs/Learn_web_development/Extensions/Server-side/First_steps/Introduction
  - https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS
  - https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status
  - https://developer.mozilla.org/en-US/docs/Web/API/Window/fetch
preQuestions:
  - "A frontend at `https://app.example.com` calls `fetch('https://api.example.com/orders')`. The server returns 200 with correct JSON and curl works fine, but the JS throws an error and can't read the body. Is the bug in the frontend or the backend?"
  - "An API returns `200 OK` with body `{\"error\": \"not found\"}` when an order doesn't exist. Which branch will frontend code `if (res.ok)` take?"
---
# Frontend basics: HTML, CSS and JS seen from the backend

## The three layers of a web page

Frontend code runs **in the user's browser** and can barely touch the operating system; backend code runs on the server and decides **what content** gets sent. The frontend has three layers:

- **HTML**: the structure and meaning of the content (`<h1>`, `<form>`, `<button>`, `<table>`). The browser parses HTML into the **DOM** tree.
- **CSS**: presentation (colors, fonts, layout, responsiveness). CSS doesn't change data, only how it looks.
- **JavaScript**: behavior. JS reads and modifies the DOM, handles click events, and **calls your API** with `fetch()`.

How these layers are loaded and drawn (DOM, CSSOM, the render pipeline) is covered in the [[be-006-browsers-and-how-they-work|browsers lesson]].

## Two ways to build a page, two kinds of contract

1. **Server-side rendering (SSR)**: the server fetches data from the database, fills a template, and returns complete HTML. The contract between the two sides is *HTML*.
2. **Single Page App (SPA)**: the server returns a nearly empty HTML page + a JS bundle; the JS calls an API to get **JSON** and builds the DOM itself. The contract is a *JSON API*. This is what you'll run into most as a backend developer.

With an SPA, everything the frontend knows about the backend comes through HTTP responses: status codes, headers, JSON bodies. So the three things below are your real "interface" with the frontend.

## Thing 1: stable, predictable JSON

```js
const res = await fetch('/api/orders?page=2', {
  headers: { 'Accept': 'application/json' },
});
if (!res.ok) { /* res.ok = status 200-299 */ }
const body = await res.json();
```

The frontend needs:

- A correct `Content-Type: application/json` and a body that parses.
- **A consistent shape**: the same field names and types (not `"price": 100` one time and `"price": "100"` the next), `null` rather than randomly omitting a field.
- **Stable, structured errors**, e.g. `{"error": {"code": "ORDER_NOT_FOUND", "message": "..."}}`, so the UI can show a message based on the `code`.
- **Pagination** for lists, not 50,000 rows at once.

API design in detail: [[be-015-apis|APIs]] and [[be-016-rest|REST]].

## Thing 2: status codes that tell the truth

`fetch()` only rejects when the browser *can't deliver a response to the JS* (network down, blocked by CORS). If there's a response at all, even a 404 or 500 counts as "success"; frontend code relies on `res.ok` (status 200–299) and `res.status`. Returning `200` with `{"error": ...}` makes `res.ok` `true`, so the frontend takes the success branch and breaks. Answering the opening question: the success branch, which is wrong.

Codes the frontend usually handles specifically (definitions per MDN):

| Status | Meaning | What the frontend usually does |
|---|---|---|
| 400 | Malformed / invalid request | Show a form error |
| 401 | Really means **not authenticated** | Redirect to the login page |
| 403 | We know who you are, but you're **not allowed** | Show "access denied" |
| 404 | Resource doesn't exist | Not-found page |
| 409 | Conflicts with the current state | Tell the user the data has changed |
| 422 | Syntactically correct but semantically invalid | Per-field validation errors |
| 429 | Too many requests | Wait, then retry |
| 500 / 503 | Server error / temporarily unavailable | "Please try again later" |

401 and 403 are the easiest to mix up: get them wrong and the frontend sends a logged-in user back to the login page, or the other way round.

## Thing 3: CORS, the "works in curl but not in the browser" bug

Browsers enforce the **same-origin policy**: JS on one origin (scheme + host + port) that calls `fetch()` on another origin is **not allowed to read the response** unless the response carries CORS headers permitting it. `https://app.example.com` and `https://api.example.com` are **two different origins**. curl isn't a browser, so it doesn't enforce this policy. That answers the opening question: the request still reaches the server, but **the backend is missing a header**, so the browser hides the response from the JS.

The backend must send:

- `Access-Control-Allow-Origin: https://app.example.com` (plus `Vary: Origin` if the value changes per request).
- For non-"simple" requests (e.g. `PUT`, `DELETE`, or `Content-Type: application/json`), the browser first sends an `OPTIONS` **preflight** with `Access-Control-Request-Method` / `-Headers`. The server must answer with matching `Access-Control-Allow-Methods` and `Access-Control-Allow-Headers`, or the real request is never sent.
- If the frontend sends cookies (`credentials: 'include'`): `Access-Control-Allow-Credentials: true` is required, and you **must not use `*`** for Allow-Origin; name the origin explicitly.

MDN: JS **can't see the details of a CORS error**; only the browser console records the reason, so open DevTools instead of guessing. Details in [[be-042-cors|CORS]].

## Runnable example: pretend to be a browser with curl

```bash
# Simulate the preflight a browser would send
curl -i -X OPTIONS https://api.example.com/orders \
  -H 'Origin: https://app.example.com' \
  -H 'Access-Control-Request-Method: POST' \
  -H 'Access-Control-Request-Headers: content-type'
```

If the response lacks an `Access-Control-Allow-Origin` matching the origin and an `Access-Control-Allow-Headers` that includes `content-type`, the browser will block the real request, even though your API works correctly. (`POST` is a "safelisted" method, so it doesn't have to appear in `Allow-Methods`; for `PUT`/`DELETE` it does.)

## Summary

- HTML = structure, CSS = presentation, JS = behavior + API calls.
- With an SPA, your contract is HTTP: consistent JSON, correct status codes, CORS headers.
- `fetch` doesn't reject on 4xx/5xx: wrong status codes mean a broken frontend.
- CORS is the browser protecting the user; the backend must opt in with headers.

## Roadmap.sh

> Frontend basics encompass the core technologies and principles used to build the user interface of a web application. This includes HTML for structuring content, CSS for styling and visual presentation, and JavaScript for adding interactivity and dynamic behavior. Understanding these fundamentals is crucial for backend developers to effectively collaborate with frontend teams, design APIs that cater to frontend needs, and troubleshoot issues that may arise between the client and server sides.
>
> — roadmap.sh, Backend: Frontend Basics

Node links: [roadmap.sh Frontend](https://roadmap.sh/frontend), [javascript.info](https://javascript.info/).
