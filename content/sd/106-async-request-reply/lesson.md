---
id: sd-106-async-request-reply
domain: sd
title: Async Request Reply
order: 106
section: Messaging
planned: true
roadmap: https://roadmap.sh/system-design
sources:
  - https://learn.microsoft.com/en-us/azure/architecture/patterns/async-request-reply
roadmapSummary: The async request-reply pattern decouples a client's request from the actual processing time of a backend operation, useful when that operation takes longer than a typical HTTP request should wait for. The client gets an immediate acknowledgment along with a way to check status later, such as a polling endpoint or callback. This avoids holding a connection open for long-running operations.
---
