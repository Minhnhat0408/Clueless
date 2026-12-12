---
id: sd-154-synchronous-io
domain: sd
title: Synchronous I/O
order: 154
section: Performance Antipatterns
planned: true
roadmap: https://roadmap.sh/system-design
sources:
  - https://learn.microsoft.com/en-us/azure/architecture/antipatterns/synchronous-io/
roadmapSummary: Synchronous I/O blocks the calling thread until an input or output operation, like a network call or disk read, completes. Under high load, this ties up threads waiting on slow operations instead of doing useful work, which limits how many concurrent requests a system can handle. Switching to asynchronous I/O lets a thread continue other work while waiting for the operation to finish.
---
