---
id: sd-100-queue-based-load-leveling
domain: sd
title: Queue-Based Load Leveling
order: 100
section: Messaging
planned: true
roadmap: https://roadmap.sh/system-design
sources:
  - https://learn.microsoft.com/en-us/azure/architecture/patterns/queue-based-load-leveling
roadmapSummary: Use a queue that acts as a buffer between a task and a service it invokes in order to smooth intermittent heavy loads that can cause the service to fail or the task to time out. This can help to minimize the impact of peaks in demand on availability and responsiveness for both the task and the service.
---
