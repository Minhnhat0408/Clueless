---
id: sd-151-chatty-io
domain: sd
title: Chatty I/O
order: 151
section: Performance Antipatterns
planned: true
roadmap: https://roadmap.sh/system-design
sources:
  - https://learn.microsoft.com/en-us/azure/architecture/antipatterns/chatty-io/
roadmapSummary: Chatty I/O refers to a pattern where an application makes many small, frequent calls to a resource, like a database or another service, instead of batching them into fewer, larger calls. Each individual call carries overhead, and this overhead adds up quickly at scale. Batching requests reduces the total number of round trips needed.
---
