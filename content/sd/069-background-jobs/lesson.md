---
id: sd-069-background-jobs
domain: sd
title: Background Jobs
order: 69
section: Background Jobs
planned: true
roadmap: https://roadmap.sh/system-design
sources:
  - https://learn.microsoft.com/en-us/azure/architecture/best-practices/background-jobs
  - https://learn.microsoft.com/en-us/azure/architecture/best-practices/background-jobs#event-driven-triggers
  - https://learn.microsoft.com/en-us/azure/architecture/best-practices/background-jobs#schedule-driven-triggers
  - https://learn.microsoft.com/en-us/azure/architecture/best-practices/background-jobs#returning-results
roadmapSummary: Background jobs are tasks that run outside the main request-response cycle of an application, so users are not stuck waiting for slow operations like sending emails or processing files. They can be triggered by events as they happen or run on a fixed schedule. Offloading this work keeps the application responsive to user-facing requests.
---
