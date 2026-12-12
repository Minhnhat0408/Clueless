---
id: sd-162-compensating-transaction
domain: sd
title: Compensating Transaction
order: 162
section: Reliability Patterns
planned: true
roadmap: https://roadmap.sh/system-design
sources:
  - https://learn.microsoft.com/en-us/azure/architecture/patterns/compensating-transaction
  - https://en.wikipedia.org/wiki/Compensating_transaction
roadmapSummary: A compensating transaction undoes the effects of a previous operation when a later step in a multi-step process fails, since distributed transactions cannot always be rolled back atomically like a single database transaction. Each step in the process has a corresponding compensating action defined in advance. This keeps the overall system consistent even when a workflow cannot complete as planned.
---
